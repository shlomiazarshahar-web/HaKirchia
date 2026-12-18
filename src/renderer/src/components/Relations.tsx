// Feature 73: who is related to whom. A map of the characters (free, the writer moves them) and a
// family tree (by generations, drawn by itself), plus the "קשרים" section of a character's page.
// The relations themselves are in the manifest (book.relations); places on the map in book.relPos.

import { tx, uiDir } from '@shared/i18n'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type PointerEvent as RPointerEvent } from 'react'
import { materialsOf, RELATION_TYPES, type Material, type Relation, type RelationType } from '@shared/background'
import { familyTree, placeOnMap, relationFrom, relationInfo, relationsOf, treeFamilies, TREE_W, type Point } from '@shared/relations'
import { api } from '../api'
import { useImageUrl } from '../background'
import { useBg } from './bgctx'
import { TextInput } from './Background'
import { Icon } from './Icons'
import { useStored } from './Overview'

/** Saves the relations (and/or the map places), showing the change at once */
function useSaveRelations() {
  const bg = useBg()
  return async (list?: Relation[], pos?: Record<string, Point>) => {
    bg.onBook({ ...bg.book, ...(list ? { relations: list } : {}), ...(pos ? { relPos: pos } : {}) })
    const r = await api.setRelations(bg.book.path, list, pos)
    if (!r.ok || !r.value) return bg.show(r.error ?? tx('השמירה נכשלה'), true)
    bg.onBook(r.value.book)
  }
}

/** One choice in "add a relation": a kind, from this character's side */
type SideChoice = `${RelationType}:${'a' | 'b'}`
function sideChoices(): { v: SideChoice; label: string }[] {
  const out: { v: SideChoice; label: string }[] = []
  for (const t of RELATION_TYPES) {
    const info = relationInfo(t)
    out.push({ v: `${t}:a`, label: t === 'other' ? tx('קשר אחר') : info.fromA })
    if (info.directed) out.push({ v: `${t}:b`, label: info.fromB })
  }
  return out
}

// ---------------------------------------------------------------------------
// The "קשרים" section of a character's page
// ---------------------------------------------------------------------------

export function CharacterRelations({ id, inMap }: { id: string; inMap?: boolean }) {
  const bg = useBg()
  const { book } = bg
  const save = useSaveRelations()
  const mine = relationsOf(book.relations, id)
  const byId = new Map(book.materials.map((m) => [m.id, m]))
  const others = materialsOf(book.materials, 'character').filter((m) => m.id !== id)
  const [side, setSide] = useState<SideChoice>('friend:a')
  const [who, setWho] = useState('')
  const add = () => {
    if (!who) return
    const [type, s] = side.split(':') as [RelationType, 'a' | 'b']
    const rel: Relation = { id: crypto.randomUUID(), a: s === 'a' ? id : who, b: s === 'a' ? who : id, type, label: '', note: '' }
    setWho('')
    void save([...book.relations, rel])
  }
  const patch = (rid: string, p: Partial<Relation>) => void save(book.relations.map((r) => (r.id === rid ? { ...r, ...p } : r)))
  return (
    <section className="msec">
      <h4>
        {tx('קשרים')}
        {!inMap && (
          <button className="ib" title={tx('הדמות במפת הקשרים')} onClick={() => bg.openRelations(id)}>
            <Icon name="relations" /> {tx('במפה')}
          </button>
        )}
      </h4>
      {mine.length === 0 && <div className="bempty">{tx('עוד אין קשרים. הם יופיעו במפת הקשרים ובעץ המשפחה.')}</div>}
      {mine.length > 0 && (
        <ul className="rel-list">
          {mine.map(({ rel, other }) => (
            <li key={rel.id}>
              <i className="rel-dot" style={{ background: relationInfo(rel.type).color }} />
              <span className="rel-what">{relationFrom(rel, id)}</span>
              <button className="alink" title={tx('פתיחת הדף')} onClick={() => bg.openMaterial(other)}>
                {byId.get(other)?.name}
              </button>
              <TextInput className="rel-note" value={rel.note} placeholder={tx('הערה (לא חובה)')} aria-label={tx('הערה על הקשר')} onDone={(note) => patch(rel.id, { note })} />
              <button className="ib icon" title={tx('מחיקת הקשר')} aria-label={tx('מחיקת הקשר')} onClick={() => void save(book.relations.filter((r) => r.id !== rel.id))}>
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 ? (
        <div className="rel-add">
          <select aria-label={tx('סוג הקשר')} value={side} onChange={(e) => setSide(e.target.value as SideChoice)}>
            {sideChoices().map((c) => (
              <option key={c.v} value={c.v}>
                {c.label}
              </option>
            ))}
          </select>
          <select aria-label={tx('עם מי')} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">{tx('בחירת דמות…')}</option>
            {others.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <button className="btn" disabled={!who} onClick={add}>
            <Icon name="plus" size={15} /> {tx('הוספה')}
          </button>
        </div>
      ) : (
        <div className="bempty">{tx('כדי לקשר, צריך עוד דמות בחומרי הרקע.')}</div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// The map and the family tree
// ---------------------------------------------------------------------------

const LAYOUTS = ['map', 'tree'] as const
type Layout = (typeof LAYOUTS)[number]
const R = 30
type View = { x: number; y: number; z: number }
type Drag =
  | { kind: 'pan'; sx: number; sy: number; v: View }
  | { kind: 'node'; id: string; sx: number; sy: number; ox: number; oy: number; moved: boolean }
  | { kind: 'link'; from: string; x: number; y: number }

export function RelationsView({ bar, focus }: { bar: ReactNode; focus: { id: string; n: number } | null }) {
  const bg = useBg()
  const { book } = bg
  const save = useSaveRelations()
  const [layout, setLayout] = useStored<Layout>('hakirchia.rel.layout', 'map', LAYOUTS)
  const [all, setAll] = useStored<'all' | 'linked'>('hakirchia.rel.who', 'linked', ['all', 'linked'] as const)
  const [hidden, setHidden] = useState<Set<RelationType>>(new Set())
  const [sel, setSel] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ id: string; x: number; y: number } | null>(null)
  const [adding, setAdding] = useState(false)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [moved, setMoved] = useState<Record<string, Point>>({})
  const [view, setView] = useState<View>({ x: 0, y: 0, z: 1 })
  const box = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)

  const chars = useMemo(() => materialsOf(book.materials, 'character'), [book.materials])
  const charIds = useMemo(() => new Set(chars.map((c) => c.id)), [chars])
  const rels = useMemo(() => book.relations.filter((r) => charIds.has(r.a) && charIds.has(r.b)), [book.relations, charIds])
  const linked = useMemo(() => new Set(rels.flatMap((r) => [r.a, r.b])), [rels])
  const shown = useMemo(() => chars.filter((c) => all === 'all' || !rels.length || linked.has(c.id) || c.id === sel || c.id === focus?.id), [chars, all, rels.length, linked, sel, focus])
  const ids = useMemo(() => shown.map((c) => c.id), [shown])

  const mapPos = useMemo(() => placeOnMap(ids, rels, book.relPos), [ids, rels, book.relPos])
  const tree = useMemo(() => familyTree(ids, rels), [ids, rels])
  const pos = useMemo((): Record<string, Point> => {
    if (layout === 'map') return { ...mapPos, ...moved }
    const out: Record<string, Point> = {}
    for (const [id, p] of Object.entries(tree.pos)) out[id] = { x: p.x + TREE_W / 2, y: p.y }
    // people without family ties stand in a row under the tree
    tree.loose.forEach((id, i) => (out[id] = { x: TREE_W / 2 + i * (TREE_W * 0.8), y: tree.height + 40 }))
    return out
  }, [layout, mapPos, moved, tree])

  /** Shows everything (or one character) in the middle of the screen */
  const fit = (only?: string) => {
    const el = box.current
    if (!el) return
    const pts = only && pos[only] ? [pos[only]] : Object.values(pos)
    if (!pts.length) return
    const minX = Math.min(...pts.map((p) => p.x)) - 90
    const maxX = Math.max(...pts.map((p) => p.x)) + 90
    const minY = Math.min(...pts.map((p) => p.y)) - 70
    const maxY = Math.max(...pts.map((p) => p.y)) + 90
    const W = el.clientWidth
    const H = el.clientHeight
    const z = only ? Math.max(view.z, 0.8) : Math.max(0.3, Math.min(1.3, W / (maxX - minX), H / (maxY - minY)))
    setView({ z, x: W / 2 - ((minX + maxX) / 2) * z, y: H / 2 - ((minY + maxY) / 2) * z })
  }
  const fitRef = useRef(fit)
  fitRef.current = fit
  // fit when the screen opens and when the layout changes
  useLayoutEffect(() => fitRef.current(), [layout, ids.length])
  useEffect(() => {
    if (!focus) return
    setSel(focus.id)
    requestAnimationFrame(() => fitRef.current(focus.id))
  }, [focus])
  useEffect(() => setMoved({}), [book.relPos])

  const toWorld = (cx: number, cy: number): Point => {
    const r = svg.current!.getBoundingClientRect()
    return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z }
  }

  const onWheel = (e: React.WheelEvent) => {
    const r = svg.current!.getBoundingClientRect()
    const mx = e.clientX - r.left
    const my = e.clientY - r.top
    const z = Math.max(0.25, Math.min(2.5, view.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12)))
    setView({ z, x: mx - ((mx - view.x) / view.z) * z, y: my - ((my - view.y) / view.z) * z })
  }

  const down = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    const t = e.target as Element
    const handle = t.closest('[data-handle]')
    const node = t.closest('[data-node]')
    setEdit(null)
    if (handle) {
      const w = toWorld(e.clientX, e.clientY)
      setDrag({ kind: 'link', from: handle.getAttribute('data-handle')!, x: w.x, y: w.y })
    } else if (node) {
      const id = node.getAttribute('data-node')!
      setSel(id)
      if (layout === 'map') setDrag({ kind: 'node', id, sx: e.clientX, sy: e.clientY, ox: pos[id].x, oy: pos[id].y, moved: false })
    } else if (!t.closest('[data-edge]')) {
      setSel(null)
      setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, v: view })
    }
    if (handle || node || !t.closest('[data-edge]')) svg.current!.setPointerCapture(e.pointerId)
  }
  const move = (e: RPointerEvent<SVGSVGElement>) => {
    if (!drag) return
    if (drag.kind === 'pan') setView({ ...drag.v, x: drag.v.x + e.clientX - drag.sx, y: drag.v.y + e.clientY - drag.sy })
    else if (drag.kind === 'node') {
      const dx = (e.clientX - drag.sx) / view.z
      const dy = (e.clientY - drag.sy) / view.z
      if (!drag.moved && Math.hypot(dx, dy) < 3) return
      if (!drag.moved) setDrag({ ...drag, moved: true })
      setMoved((m) => ({ ...m, [drag.id]: { x: Math.round(drag.ox + dx), y: Math.round(drag.oy + dy) } }))
    } else {
      const w = toWorld(e.clientX, e.clientY)
      setDrag({ ...drag, x: w.x, y: w.y })
    }
  }
  const up = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag
    setDrag(null)
    if (!d) return
    if (d.kind === 'node' && d.moved) {
      // everyone's place is kept, so adding a character later does not move the others
      const next: Record<string, Point> = {}
      for (const id of Object.keys(mapPos)) next[id] = moved[id] ?? mapPos[id]
      void save(undefined, { ...book.relPos, ...next })
    }
    if (d.kind === 'link') {
      const t = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-node]')
      const to = t?.getAttribute('data-node')
      if (!to || to === d.from) return
      const rel: Relation = { id: crypto.randomUUID(), a: d.from, b: to, type: 'friend', label: '', note: '' }
      void save([...book.relations, rel])
      const r = box.current!.getBoundingClientRect()
      setEdit({ id: rel.id, x: e.clientX - r.left, y: e.clientY - r.top })
    }
  }

  const visibleRels = rels.filter((r) => !hidden.has(r.type) && pos[r.a] && pos[r.b])
  const editing = edit ? book.relations.find((r) => r.id === edit.id) : undefined
  const patch = (rid: string, p: Partial<Relation>) => void save(book.relations.map((r) => (r.id === rid ? { ...r, ...p } : r)))
  const selRels = sel ? new Set(rels.filter((r) => r.a === sel || r.b === sel).flatMap((r) => [r.a, r.b])) : null
  const typesUsed = new Set(rels.map((r) => r.type))

  if (!chars.length)
    return (
      <section className="board plan" aria-label={tx('מפת קשרים')}>
        <div className="bbar">{bar}</div>
        <div className="plan-empty">
          <Icon name="relations" size={32} />
          <p>{tx('מפת הקשרים נבנית מדפי הדמויות שבחומרי הרקע.')}</p>
          <p>{tx('אחרי שיש כמה דמויות, מחברים ביניהן: הורה, בן זוג, אח, חבר, אויב… ומקבלים מפה ועץ משפחה.')}</p>
          <button className="btn" onClick={() => bg.newMaterial('character')}>
            <Icon name="plus" size={16} /> {tx('דמות חדשה')}
          </button>
        </div>
      </section>
    )

  return (
    <section className="board plan rel-board" aria-label={tx('מפת קשרים')}>
      <div className="bbar">
        {bar}
        <div className="seg small" role="tablist" aria-label={tx('תצוגה')}>
          <button role="tab" aria-selected={layout === 'map'} onClick={() => setLayout('map')} title={tx('כל הקשרים. גוררים דמויות למקום שנוח לכם')}>
            <Icon name="relations" size={14} />
            {tx('מפה')}
          </button>
          <button role="tab" aria-selected={layout === 'tree'} onClick={() => setLayout('tree')} title={tx('רק קשרי משפחה, לפי דורות. מסתדר לבד')}>
            <Icon name="tree" size={14} />
            {tx('עץ משפחה')}
          </button>
        </div>
        <span className="grow" />
        <label className="chk" title={tx('גם דמויות שעוד אין להן קשרים')}>
          <input type="checkbox" checked={all === 'all'} onChange={(e) => setAll(e.target.checked ? 'all' : 'linked')} />
          {tx('כל הדמויות')}
        </label>
        <button className="ib" onClick={() => fit()} title={tx('הכול במסך')}>
          <Icon name="focus" size={15} /> {tx('התאמה')}
        </button>
        {layout === 'map' && Object.keys(book.relPos).length > 0 && (
          <button className="ib" title={tx('סידור אוטומטי מחדש של כל הדמויות במפה')} onClick={() => void save(undefined, {})}>
            <Icon name="reload" size={15} /> {tx('סידור מחדש')}
          </button>
        )}
        <span style={{ position: 'relative' }}>
          <button className="btn" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
            <Icon name="plus" size={16} /> {tx('קשר')}
          </button>
          {adding && <NewRelation chars={chars} onClose={() => setAdding(false)} onAdd={(rel) => (setAdding(false), void save([...book.relations, rel]))} />}
        </span>
      </div>
      <div className="rel-legend" role="group" aria-label={tx('סוגי קשרים')}>
        {RELATION_TYPES.filter((t) => typesUsed.has(t) && (layout === 'map' || relationInfo(t).family)).map((t) => {
          const info = relationInfo(t)
          return (
            <button key={t} className="fchip" aria-pressed={!hidden.has(t)} title={tx('הצגה או הסתרה')} onClick={() => setHidden((h) => (h.has(t) ? new Set([...h].filter((x) => x !== t)) : new Set([...h, t])))}>
              <svg width="22" height="8" aria-hidden="true">
                <line x1="1" y1="4" x2="21" y2="4" stroke={info.color} strokeWidth="2.5" strokeDasharray={info.dash} />
              </svg>
              {info.name}
              <span className="cnt">{rels.filter((r) => r.type === t).length}</span>
            </button>
          )
        })}
        {!rels.length && <span className="bhint">{tx('גוררים מהעיגול הקטן שליד דמות אל דמות אחרת כדי לקשר ביניהן, או לוחצים "+ קשר".')}</span>}
        {layout === 'tree' && rels.length > 0 && !rels.some((r) => relationInfo(r.type).family) && <span className="bhint">{tx('עוד אין קשרי משפחה (הורה, בן זוג, אחים). העץ נבנה מהם.')}</span>}
      </div>
      <div className="rel-canvas" ref={box} onWheel={onWheel}>
        <svg ref={svg} className={drag?.kind === 'pan' ? 'panning' : ''} onPointerDown={down} onPointerMove={move} onPointerUp={up}
          onPointerCancel={() => setDrag(null)}
          onDoubleClick={(e) => {
            // the svg holds the pointer while a node is pressed, so the double click arrives here
            const id = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-node]')?.getAttribute('data-node')
            if (id) bg.openMaterial(id)
          }}
        >
          <defs>
            {RELATION_TYPES.map((t) => (
              <marker key={t} id={`rel-arrow-${t}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0L10 5L0 10z" fill={relationInfo(t).color} />
              </marker>
            ))}
          </defs>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.z})`}>
            {layout === 'map' ? (
              <MapEdges rels={visibleRels} pos={pos} sel={sel} onEdit={(id, x, y) => setEdit({ id, x, y })} box={box} />
            ) : (
              <TreeEdges ids={ids} rels={rels.filter((r) => !hidden.has(r.type))} pos={pos} />
            )}
            {layout === 'tree' && tree.loose.length > 0 && (
              <text className="rel-loose" x={0} y={tree.height + 40 - 52} textAnchor={uiDir() === 'rtl' ? 'end' : 'start'}>
                {tx('בלי קשרי משפחה:')}
              </text>
            )}
            {drag?.kind === 'link' && pos[drag.from] && <line className="rel-temp" x1={pos[drag.from].x} y1={pos[drag.from].y} x2={drag.x} y2={drag.y} />}
            {shown.map((c) =>
              pos[c.id] ? <Node key={c.id} m={c} p={pos[c.id]} selected={sel === c.id} dim={!!selRels && !selRels.has(c.id) && sel !== c.id} /> : null
            )}
          </g>
        </svg>
        {editing && edit && <EdgeEditor rel={editing} at={edit} chars={chars} onPatch={(p) => patch(editing.id, p)} onDelete={() => (setEdit(null), void save(book.relations.filter((r) => r.id !== editing.id)))} onClose={() => setEdit(null)} />}
        {sel && charIds.has(sel) && (
          <aside className="rel-side">
            <div className="rel-side-head">
              <b dir="auto">{book.materials.find((m) => m.id === sel)?.name}</b>
              <span className="grow" />
              <button className="ib" onClick={() => bg.openMaterial(sel)} title={tx('פתיחת דף הדמות')}>
                <Icon name="person" size={14} /> {tx('לדף')}
              </button>
              <button className="ib icon" aria-label={tx('סגירה')} onClick={() => setSel(null)}>
                <Icon name="close" size={14} />
              </button>
            </div>
            <CharacterRelations id={sel} inMap />
          </aside>
        )}
      </div>
    </section>
  )
}

function Node({ m, p, selected, dim }: { m: Material; p: Point; selected: boolean; dim: boolean }) {
  const bg = useBg()
  const img = bg.book.images.find((im) => im.materialId === m.id)
  const initials = m.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
  const clip = `rel-clip-${m.id}`
  return (
    <g className={`rel-node${selected ? ' sel' : ''}${dim ? ' dim' : ''}`} data-node={m.id} transform={`translate(${p.x} ${p.y})`}>
      <title>{tx('{0} · לחיצה כפולה פותחת את הדף', m.name)}</title>
      <circle className="ring" r={R + 4} />
      <clipPath id={clip}>
        <circle r={R} />
      </clipPath>
      <circle className="face" r={R} />
      <text className="ini" dy="0.35em">
        {initials}
      </text>
      {img && <Face bookPath={bg.book.path} file={img.file} clip={clip} />}
      <text className="nm" y={R + 18}>
        {m.name}
      </text>
      <g className="handle" data-handle={m.id} transform={`translate(${R - 2} ${-R + 2})`}>
        <title>{tx('גוררים מכאן אל דמות אחרת כדי לקשר')}</title>
        <circle r={9} />
        <path d="M-4 0h8M0 -4v8" />
      </g>
    </g>
  )
}

/** The character's first image, in the circle (over the initials) */
function Face({ bookPath, file, clip }: { bookPath: string; file: string; clip: string }) {
  const url = useImageUrl(bookPath, file)
  return url ? <image href={url} x={-R} y={-R} width={R * 2} height={R * 2} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} /> : null
}

/** Lines of the free map: two relations between the same people curve apart */
function MapEdges({ rels, pos, sel, onEdit, box }: { rels: Relation[]; pos: Record<string, Point>; sel: string | null; onEdit: (id: string, x: number, y: number) => void; box: React.RefObject<HTMLDivElement | null> }) {
  const pairCount = new Map<string, number>()
  const key = (r: Relation) => [r.a, r.b].sort().join('|')
  for (const r of rels) pairCount.set(key(r), (pairCount.get(key(r)) ?? 0) + 1)
  const seen = new Map<string, number>()
  return (
    <>
      {rels.map((r) => {
        const info = relationInfo(r.type)
        const k = key(r)
        const n = pairCount.get(k)!
        const i = seen.get(k) ?? 0
        seen.set(k, i + 1)
        const p = pos[r.a]
        const q = pos[r.b]
        const dx = q.x - p.x
        const dy = q.y - p.y
        const d = Math.max(1, Math.hypot(dx, dy))
        // stop at the circles, so arrows show
        const ax = p.x + (dx / d) * (R + 6)
        const ay = p.y + (dy / d) * (R + 6)
        const bx = q.x - (dx / d) * (R + 8)
        const by = q.y - (dy / d) * (R + 8)
        // the same direction for a pair whichever way round it was drawn, so parallel lines do not cross
        const flip = r.a < r.b ? 1 : -1
        const bend = n > 1 ? (i - (n - 1) / 2) * 34 * flip : 0
        const mx = (ax + bx) / 2 - (dy / d) * bend
        const my = (ay + by) / 2 + (dx / d) * bend
        const path = `M${ax} ${ay}Q${mx} ${my} ${bx} ${by}`
        const lx = (ax + 2 * mx + bx) / 4
        const ly = (ay + 2 * my + by) / 4
        const dim = sel && r.a !== sel && r.b !== sel
        const label = r.label.trim()
        return (
          <g
            key={r.id}
            className={`rel-edge${dim ? ' dim' : ''}`}
            data-edge={r.id}
            onClick={(e) => {
              const b = box.current!.getBoundingClientRect()
              onEdit(r.id, e.clientX - b.left, e.clientY - b.top)
            }}
          >
            <title>{tx('{0} · לחיצה לעריכה', relationInfo(r.type).name)}</title>
            <path className="hit" d={path} />
            <path d={path} stroke={info.color} strokeDasharray={info.dash} markerEnd={info.directed ? `url(#rel-arrow-${r.type})` : undefined} />
            {label && (
              <text className="rel-lbl" x={lx} y={ly} dy="-0.4em" fill={info.color}>
                {label}
              </text>
            )}
          </g>
        )
      })}
    </>
  )
}

/** Lines of the family tree: couples joined side by side, one line down from them to their children */
function TreeEdges({ ids, rels, pos }: { ids: string[]; rels: Relation[]; pos: Record<string, Point> }) {
  const out: ReactNode[] = []
  const spouse = relationInfo('spouse')
  const parent = relationInfo('parent')
  const sibling = relationInfo('sibling')
  const couples = new Set<string>()
  for (const r of rels)
    if (r.type === 'spouse' && pos[r.a] && pos[r.b]) {
      couples.add([r.a, r.b].sort().join('|'))
      const [p, q] = [pos[r.a], pos[r.b]].sort((u, v) => u.x - v.x)
      out.push(<line key={r.id} x1={p.x + R} y1={p.y} x2={q.x - R} y2={q.y} stroke={spouse.color} strokeWidth={3} />)
    }
  if (rels.some((r) => r.type === 'parent'))
    for (const f of treeFamilies(ids, rels)) {
      const ps = f.parents.filter((id) => pos[id])
      const kids = f.kids.filter((id) => pos[id])
      if (!ps.length || !kids.length) continue
      const isCouple = ps.length === 2 && couples.has([...ps].sort().join('|')) && Math.abs(pos[ps[0]].y - pos[ps[1]].y) < 1
      const starts = isCouple ? [{ x: (pos[ps[0]].x + pos[ps[1]].x) / 2, y: pos[ps[0]].y }] : ps.map((id) => ({ x: pos[id].x, y: pos[id].y + R + 22 }))
      const kidY = Math.min(...kids.map((id) => pos[id].y)) - R - 8
      const midY = kidY - 22
      const xs = [...kids.map((id) => pos[id].x), ...starts.map((s) => s.x)]
      const d = [
        ...starts.map((s) => `M${s.x} ${s.y}V${midY}`),
        `M${Math.min(...xs)} ${midY}H${Math.max(...xs)}`,
        ...kids.map((id) => `M${pos[id].x} ${midY}V${pos[id].y - R - 4}`)
      ].join('')
      out.push(<path key={`f-${f.parents.join('|')}`} d={d} fill="none" stroke={parent.color} strokeWidth={2.2} />)
    }
  // siblings with no parents in the map: a bracket above them
  for (const r of rels)
    if (r.type === 'sibling' && pos[r.a] && pos[r.b]) {
      const shareParent = rels.some((x) => x.type === 'parent' && x.b === r.a && rels.some((y) => y.type === 'parent' && y.b === r.b && y.a === x.a))
      if (shareParent) continue
      const [p, q] = [pos[r.a], pos[r.b]].sort((u, v) => u.x - v.x)
      const y = p.y - R - 16
      out.push(<path key={r.id} d={`M${p.x} ${p.y - R - 4}V${y}H${q.x}V${q.y - R - 4}`} fill="none" stroke={sibling.color} strokeWidth={2} />)
    }
  return <>{out}</>
}

function EdgeEditor({ rel, at, chars, onPatch, onDelete, onClose }: { rel: Relation; at: Point; chars: Material[]; onPatch: (p: Partial<Relation>) => void; onDelete: () => void; onClose: () => void }) {
  const name = (id: string) => chars.find((c) => c.id === id)?.name ?? ''
  const info = relationInfo(rel.type)
  // stays inside the map: opens above the click when there is no room below
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState({ left: Math.max(8, at.x - 150), top: at.y + 12 })
  useLayoutEffect(() => {
    const el = ref.current
    const box = el?.parentElement
    if (!el || !box) return
    const h = el.offsetHeight
    const top = at.y + 12 + h > box.clientHeight - 8 ? Math.max(8, at.y - 12 - h) : at.y + 12
    setPlace({ top, left: Math.max(8, Math.min(at.x - 150, box.clientWidth - el.offsetWidth - 8)) })
  }, [at.x, at.y, rel.type])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  return (
    <div ref={ref} className="rel-pop" style={place} onPointerDown={(e) => e.stopPropagation()}>
      <div className="rel-pop-title">
        <b dir="auto">{name(rel.a)}</b>
        <span>·</span>
        <b dir="auto">{name(rel.b)}</b>
        <span className="grow" />
        <button className="ib icon" aria-label={tx('סגירה')} onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <label>
        <span>{tx('סוג הקשר')}</span>
        <select value={rel.type} onChange={(e) => onPatch({ type: e.target.value as RelationType })}>
          {RELATION_TYPES.map((t) => (
            <option key={t} value={t}>
              {relationInfo(t).name}
            </option>
          ))}
        </select>
      </label>
      {info.directed && (
        <div className="rel-dir">
          <span>
            <b dir="auto">{name(rel.a)}</b> {info.fromA} <b dir="auto">{name(rel.b)}</b>
          </span>
          <button className="ib" title={tx('החלפת הכיוון')} onClick={() => onPatch({ a: rel.b, b: rel.a })}>
            <Icon name="swap" size={14} /> {tx('הפוך')}
          </button>
        </div>
      )}
      <label>
        <span>{tx('במילים שלכם (על הקו)')}</span>
        <TextInput value={rel.label} placeholder={tx('למשל "דודה", "שותפים לפשע"')} onDone={(label) => onPatch({ label: label.trim() })} />
      </label>
      <label>
        <span>{tx('הערה')}</span>
        <TextInput value={rel.note} multiline placeholder={tx('מה ביניהם, מה השתנה…')} onDone={(note) => onPatch({ note })} />
      </label>
      <div className="rel-pop-foot">
        <button className="ib danger" onClick={onDelete}>
          <Icon name="trash" size={14} /> {tx('מחיקת הקשר')}
        </button>
      </div>
    </div>
  )
}

function NewRelation({ chars, onAdd, onClose }: { chars: Material[]; onAdd: (r: Relation) => void; onClose: () => void }) {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [side, setSide] = useState<SideChoice>('friend:a')
  const ok = a && b && a !== b
  return (
    <div className="rel-pop rel-new" onPointerDown={(e) => e.stopPropagation()}>
      <div className="rel-pop-title">
        <b>{tx('קשר חדש')}</b>
        <span className="grow" />
        <button className="ib icon" aria-label={tx('סגירה')} onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <select aria-label={tx('דמות')} value={a} onChange={(e) => setA(e.target.value)}>
        <option value="">{tx('בחירת דמות…')}</option>
        {chars.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      <select aria-label={tx('סוג הקשר')} value={side} onChange={(e) => setSide(e.target.value as SideChoice)}>
        {sideChoices().map((c) => (
          <option key={c.v} value={c.v}>
            {c.label}
          </option>
        ))}
      </select>
      <select aria-label={tx('עם מי')} value={b} onChange={(e) => setB(e.target.value)}>
        <option value="">{tx('בחירת דמות…')}</option>
        {chars
          .filter((m) => m.id !== a)
          .map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
      </select>
      <button
        className="btn"
        disabled={!ok}
        onClick={() => {
          const [type, s] = side.split(':') as [RelationType, 'a' | 'b']
          onAdd({ id: crypto.randomUUID(), a: s === 'a' ? a : b, b: s === 'a' ? b : a, type, label: '', note: '' })
        }}
      >
        <Icon name="plus" size={15} /> {tx('הוספה')}
      </button>
    </div>
  )
}
