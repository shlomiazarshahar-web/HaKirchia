// Feature 23 (round 19): the "מפות" tab. A map of the book's world: land made by the app (or a blank
// page, or a scanned drawing underneath), hand tools in four families (land shape, stamps, lines,
// text), places that are the book's place pages, three styles and layers. Saved in the book's
// "מפות" folder. Next round: the map by chapter, journeys, Claude's check and the export.

import { tx } from '@shared/i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  bump,
  bytesToHeights,
  emptyMap,
  eraseLines,
  generateHeights,
  generateRivers,
  generateStamps,
  heightAt,
  heightsToBytes,
  LAYER_IDS,
  lineDistance,
  MAP_H,
  MAP_W,
  newId,
  newWorld,
  pinName,
  roughen,
  simplify,
  smooth,
  snapToPins,
  blankHeights,
  type LabelKind,
  type LayerId,
  type LineKind,
  type MapDoc,
  type MapInfo,
  type MapLabel,
  type MapPin,
  type MapStyle,
  type PinSym,
  type Rect,
  type StampKind
} from '@shared/maps'
import { materialsOf, namesOf } from '@shared/background'
import { api, registerFlusher } from '../api'
import { useBg } from './bgctx'
import { Icon } from './Icons'
import { OccurrenceList } from './Background'
import { LABEL_FONT, MapPainter, PALETTES, drawPinSymbol, drawStamp, hitLabel, hitPin, symbolPreview, type MapSel } from '../mapdraw'
import { EDITOR_FONTS } from '../fonts'
import { usePrefs } from '../prefs'

type Family = 'move' | 'shape' | 'stamps' | 'places' | 'lines' | 'text'
type ShapeTool = 'land' | 'sea' | 'raise' | 'lower' | 'smooth' | 'rough' | 'erase'
type StampTool = 'mountain' | StampKind

const FAMILIES: [Family, string, string][] = [
  ['move', tx('הזזה'), tx('גרירה מזיזה את המפה, מקום או שם. לחיצה בוחרת. גלגלת: זום')],
  ['shape', tx('צורת היבשה'), tx('מברשות שמשנות את הגובה: יבשה, ים, הגבהה, הנמכה, החלקה, חוף משונן, מחיקת סמלים')],
  ['stamps', tx('חותמות'), tx('הרים, גבעות, יערות, ביצה ודיונות. גרירה מפזרת')],
  ['places', tx('מקומות'), tx('עיר, כפר, מבצר, נמל… כל מקום יכול להיות דף מקום של הספר')],
  ['lines', tx('קווים'), tx('נהר, דרך, שביל וגבול. מציירים בגרירה')],
  ['text', tx('כתב'), tx('שם אזור על קשת, שם ים, והערה פרטית')]
]
const SHAPE_TOOLS: [ShapeTool, string, string][] = [
  ['land', tx('יבשה'), tx('מוסיפה יבשה מתחת למברשת. גרירה ארוכה יוצרת חצי אי')],
  ['sea', tx('ים'), tx('מוחקת יבשה: מפרצים, ימות ונהרות רחבים')],
  ['raise', tx('הגבהה'), tx('מרימה רמה. גבוה מספיק נהיה הרים בעצמו')],
  ['lower', tx('הנמכה'), tx('מורידה את הקרקע: בקעות ועמקים')],
  ['smooth', tx('החלקה'), tx('מעגלת קו חוף משונן מדי או מיישרת שטח')],
  ['rough', tx('חוף משונן'), tx('מוסיפה פרטים קטנים לקו החוף: לשונות, מפרצונים, איים')],
  ['erase', tx('מחיקת סמלים'), tx('מוחקת עצים, גבעות וקווים, בלי לגעת ביבשה')]
]
const STAMP_TOOLS: [StampTool, string, string][] = [
  ['mountain', tx('הרים'), tx('גרירה לאורך קו יוצרת רכס: גבוה באמצע, נמוך בקצוות')],
  ['hill', tx('גבעות'), tx('גבעות נמוכות ליד הרים או בשפלה')],
  ['tree', tx('יער נשיר'), tx('פיזור עצים בצפיפות שבוחרים')],
  ['pine', tx('יער מחטני'), tx('לצפון קר ולהרים')],
  ['swamp', tx('ביצה'), tx('ביצה')],
  ['dune', tx('דיונות'), tx('מדבר ודיונות')]
]
export const SYM_LABEL: Record<PinSym, string> = {
  dot: tx('נקודה'),
  city: tx('עיר'),
  village: tx('כפר'),
  fort: tx('מבצר'),
  tower: tx('מגדל'),
  port: tx('נמל'),
  ruin: tx('חורבה'),
  cave: tx('מערה'),
  bridge: tx('גשר')
}
const LINE_TOOLS: [LineKind, string, string][] = [
  ['river', tx('נהר'), tx('מתחילים במקור וגוררים לים. הקו מתעבה לכיוון הים')],
  ['road', tx('דרך'), tx('בין שני מקומות. הקצוות נצמדים למקום קרוב')],
  ['path', tx('שביל'), tx('דרך קטנה, מנוקדת')],
  ['border', tx('גבול'), tx('גבול בין ממלכות')]
]
const LINE_LABEL: Record<LineKind, string> = { river: tx('נהר'), road: tx('דרך'), path: tx('שביל'), border: tx('גבול') }
const TEXT_TOOLS: [LabelKind, string, string][] = [
  ['region', tx('שם אזור'), tx('לממלכות ולרכסים: האותיות נפרשות על קשת')],
  ['sea', tx('שם ים'), tx('אותיות מרווחות, נטויות')],
  ['note', tx('הערה'), tx('פתק פרטי על המפה, שלא נכנס לספר המיוצא')]
]
const STYLE_LABEL: Record<MapStyle, string> = { parchment: tx('קלף'), color: tx('צבעוני'), ink: tx('דיו') }
const LAYER_LABEL: Record<LayerId, string> = {
  relief: tx('תבליט וקווי חוף'),
  image: tx('תמונת רקע'),
  features: tx('הרים, יערות וסמלים'),
  rivers: tx('נהרות'),
  roads: tx('דרכים ושבילים'),
  borders: tx('גבולות'),
  labels: tx('שמות והערות'),
  pins: tx('מקומות')
}

interface View {
  z: number
  cx: number
  cy: number
}
const FIT: View = { z: 1, cx: MAP_W / 2, cy: MAP_H / 2 }

interface Snapshot {
  heights: Float32Array
  sea: number
  seed: number
  stamps: MapDoc['stamps']
  lines: MapDoc['lines']
  pins: MapDoc['pins']
  labels: MapDoc['labels']
}

type Op =
  | { k: 'pan'; sx: number; sy: number; v: View }
  | { k: 'brush'; last: { x: number; y: number } | null }
  | { k: 'ridge'; last: { x: number; y: number }; n: number }
  | { k: 'line'; kind: LineKind; pts: number[] }
  | { k: 'pin'; id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean }
  | { k: 'label'; id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean }
  | { k: 'vertex'; id: string; i: number }

const LAST_KEY = (bookPath: string) => `hakirchia.map.${bookPath}`

export function MapView() {
  const bg = useBg()
  const { book } = bg
  const { customFonts } = usePrefs()
  const [maps, setMaps] = useState<MapInfo[] | null>(null)
  const [mapId, setMapId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [, setTick] = useState(0)
  const rerender = () => setTick((t) => t + 1)
  const doc = useRef<MapDoc | null>(null)
  const [family, setFamily] = useState<Family>('move')
  const [shapeTool, setShapeTool] = useState<ShapeTool>('land')
  const [stampTool, setStampTool] = useState<StampTool>('mountain')
  const [pinSym, setPinSym] = useState<PinSym>('city')
  const [lineTool, setLineTool] = useState<LineKind>('river')
  const [textTool, setTextTool] = useState<LabelKind>('region')
  const [size, setSize] = useState(18)
  const [strength, setStrength] = useState(0.5)
  const [density, setDensity] = useState(0.5)
  const [variation, setVariation] = useState(0.5)
  const [onlyLand, setOnlyLand] = useState(true)
  const [sel, setSel] = useState<MapSel>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  /** A place page waiting to be put on the map with the next click */
  const [pending, setPending] = useState<string | null>(null)
  const [view, setView] = useState<View>(FIT)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [askDelete, setAskDelete] = useState(false)
  const cursorEl = useRef<HTMLDivElement>(null)
  const [canUndo, setCanUndo] = useState({ undo: false, redo: false })

  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const painter = useRef<MapPainter | null>(null)
  const op = useRef<Op | null>(null)
  const undo = useRef<Snapshot[]>([])
  const redo = useRef<Snapshot[]>([])
  const snapped = useRef(false)
  const bgImage = useRef<HTMLImageElement | null>(null)
  const dirty = useRef(false)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const raf = useRef(0)
  const size2 = useRef({ w: 0, h: 0, dpr: 1 })
  const space = useRef(false)
  const state = useRef({ view, sel, size })
  state.current = { view, sel, size }

  // ---------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------

  const transform = useCallback((v: View = state.current.view) => {
    const { w, h } = size2.current
    const fit = Math.min((w - 40) / MAP_W, (h - 40) / MAP_H)
    const s = Math.max(0.05, fit * v.z)
    return { s, ox: w / 2 - v.cx * s, oy: h / 2 - v.cy * s }
  }, [])

  const draw = useCallback(() => {
    raf.current = 0
    const cv = canvas.current
    const d = doc.current
    if (!cv || !d) return
    if (!painter.current) painter.current = new MapPainter()
    const { w, h, dpr } = size2.current
    const ctx = cv.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, cv.width, cv.height)
    const t = transform()
    // the sheet's shadow
    ctx.save()
    ctx.scale(dpr, dpr)
    ctx.shadowColor = 'rgba(20,40,35,0.22)'
    ctx.shadowBlur = 24
    ctx.shadowOffsetY = 6
    ctx.fillStyle = `rgb(${PALETTES[d.style].paper.join(',')})`
    ctx.fillRect(t.ox, t.oy, MAP_W * t.s, MAP_H * t.s)
    ctx.restore()
    painter.current.draw(ctx, d, { transform: new DOMMatrix([t.s * dpr, 0, 0, t.s * dpr, t.ox * dpr, t.oy * dpr]), sel: state.current.sel, materials: book.materials, bgImage: bgImage.current })
    // the line being drawn
    const o = op.current
    if (o?.k === 'line' && o.pts.length >= 4) {
      ctx.save()
      ctx.setTransform(t.s * dpr, 0, 0, t.s * dpr, t.ox * dpr, t.oy * dpr)
      ctx.strokeStyle = 'rgba(15,59,51,0.8)'
      ctx.lineWidth = 1.5
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(o.pts[0], o.pts[1])
      for (let i = 2; i < o.pts.length; i += 2) ctx.lineTo(o.pts[i], o.pts[i + 1])
      ctx.stroke()
      ctx.restore()
    }
    void w
    void h
  }, [book.materials, transform])

  const queueDraw = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(draw)
  }, [draw])

  useEffect(() => queueDraw(), [view, sel, book.materials, queueDraw])

  // the canvas follows the size of its box
  useEffect(() => {
    const el = wrap.current
    const cv = canvas.current
    if (!el || !cv) return
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      size2.current = { w: r.width, h: r.height, dpr }
      cv.width = Math.max(1, Math.round(r.width * dpr))
      cv.height = Math.max(1, Math.round(r.height * dpr))
      cv.style.width = `${r.width}px`
      cv.style.height = `${r.height}px`
      draw()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [draw, mapId])

  // names are drawn in the book's fonts: draw again once they are loaded
  const fontKey = [LABEL_FONT, ...((doc.current?.labels.map((l) => l.font).filter(Boolean) ?? []) as string[])].join('|')
  useEffect(() => {
    const fams = new Set(fontKey.split('|'))
    void Promise.all([...fams].flatMap((f) => [document.fonts.load(`500 20px "${f}"`, 'אב'), document.fonts.load(`700 13px "${f}"`, 'אב'), document.fonts.load(`italic 500 20px "${f}"`, 'אב')]))
      .catch(() => undefined)
      .then(() => queueDraw())
  }, [fontKey, mapId, queueDraw])

  // ---------------------------------------------------------------------------
  // Loading and saving
  // ---------------------------------------------------------------------------

  const refreshList = useCallback(async () => {
    const r = await api.listMaps(book.path)
    if (!r.ok) {
      bg.show(r.error ?? tx('לא הצלחתי לקרוא את המפות'), true)
      setMaps([])
      return [] as MapInfo[]
    }
    setMaps(r.value!)
    return r.value!
  }, [book.path, bg])

  const save = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    const d = doc.current
    if (!d || !dirty.current) return
    dirty.current = false
    const { heights, ...data } = d
    const r = await api.saveMap(book.path, data, heightsToBytes(heights))
    if (!r.ok) {
      dirty.current = true
      bg.show(r.error ?? tx('שמירת המפה נכשלה'), true)
    }
  }, [book.path, bg])

  useEffect(() => registerFlusher(save), [save])
  useEffect(
    () => () => {
      void save()
    },
    [save]
  )

  const changed = useCallback(
    (panels = true) => {
      dirty.current = true
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => void save(), 1500)
      queueDraw()
      if (panels) rerender()
    },
    [save, queueDraw]
  )

  const loadImage = useCallback(
    async (d: MapDoc) => {
      bgImage.current = null
      if (!d.bg) return
      const r = await api.readMapFile(book.path, d.bg.file)
      if (!r.ok || !r.value) return bg.show(tx('תמונת הרקע לא נמצאה בתיקיית המפות'), true)
      const url = URL.createObjectURL(new Blob([r.value as BlobPart]))
      const img = new Image()
      img.onload = () => {
        if (doc.current === d) {
          bgImage.current = img
          queueDraw()
        }
      }
      img.src = url
    },
    [book.path, bg, queueDraw]
  )

  const open = useCallback(
    async (id: string) => {
      await save()
      setLoading(true)
      const r = await api.loadMap(book.path, id)
      setLoading(false)
      if (!r.ok || !r.value) return bg.show(r.error ?? tx('לא הצלחתי לפתוח את המפה'), true)
      const { data, heights } = r.value
      const d: MapDoc = { ...data, heights: heights ? bytesToHeights(heights) : generateHeights(data.seed) }
      doc.current = d
      painter.current = new MapPainter()
      undo.current = []
      redo.current = []
      setCanUndo({ undo: false, redo: false })
      setSel(null)
      setView(FIT)
      setMapId(id)
      try {
        localStorage.setItem(LAST_KEY(book.path), id)
      } catch {
        /* not remembered */
      }
      void loadImage(d)
      queueDraw()
    },
    [book.path, bg, save, loadImage, queueDraw]
  )

  useEffect(() => {
    let alive = true
    void refreshList().then((list) => {
      if (!alive || !list.length) return
      let last: string | null = null
      try {
        last = localStorage.getItem(LAST_KEY(book.path))
      } catch {
        /* none */
      }
      void open(list.find((m) => m.id === last)?.id ?? list[0].id)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.path])

  const create = async (how: 'auto' | 'blank' | 'image') => {
    await save()
    const taken = new Set((maps ?? []).map((m) => m.name))
    let name = (maps ?? []).length ? tx('מפה חדשה') : tx('מפת העולם')
    for (let n = 2; taken.has(name); n++) name = `${tx('מפה חדשה')} ${n}`
    const seed = Math.floor(Math.random() * 90000) + 10
    const d = emptyMap(newId(), name, seed)
    if (how !== 'auto') {
      d.heights = blankHeights()
      d.stamps = []
      d.lines = []
    }
    if (how === 'image') {
      const r = await api.addMapImage(book.path, name)
      if (!r.ok) return bg.show(r.error ?? tx('לא הצלחתי להוסיף את התמונה'), true)
      if (!r.value) return
      d.bg = { file: r.value, opacity: 1 }
    }
    const { heights, ...data } = d
    const r = await api.saveMap(book.path, data, heightsToBytes(heights))
    if (!r.ok) return bg.show(r.error ?? tx('שמירת המפה נכשלה'), true)
    await refreshList()
    await open(d.id)
    if (how === 'blank') {
      setFamily('shape')
      setShapeTool('land')
      bg.show(tx('מפה ריקה: מציירים יבשה במברשת "יבשה"'))
    }
    if (how === 'image') bg.show(tx('התמונה מתחת למפה. אפשר לשים עליה מקומות ושמות, או לצייר את קו החוף במברשת "יבשה"'))
  }

  const rename = async (id: string, name: string) => {
    setRenaming(null)
    const n = name.trim()
    const d = doc.current
    if (!n || !d || d.id !== id || n === d.name) return
    d.name = n
    dirty.current = true
    await save()
    await refreshList()
  }

  const remove = async () => {
    const d = doc.current
    setAskDelete(false)
    if (!d) return
    dirty.current = false
    const r = await api.deleteMap(book.path, d.id)
    if (!r.ok) return bg.show(r.error ?? tx('המחיקה נכשלה'), true)
    doc.current = null
    setMapId(null)
    bg.show(tx('המפה "{0}" עברה לסל המחזור', d.name))
    const list = await refreshList()
    if (list.length) void open(list[0].id)
  }

  // ---------------------------------------------------------------------------
  // Undo
  // ---------------------------------------------------------------------------

  const snapshot = (d: MapDoc): Snapshot => ({ heights: d.heights.slice(), sea: d.sea, seed: d.seed, stamps: d.stamps, lines: d.lines, pins: d.pins, labels: d.labels })
  /** Once per action, before its first change */
  const beginChange = () => {
    const d = doc.current
    if (!d || snapped.current) return
    snapped.current = true
    undo.current.push(snapshot(d))
    if (undo.current.length > 40) undo.current.shift()
    redo.current = []
    setCanUndo({ undo: true, redo: false })
  }
  const endAction = () => {
    snapped.current = false
  }
  const restore = (from: Snapshot[], to: Snapshot[]) => {
    const d = doc.current
    const s = from.pop()
    if (!d || !s) return
    to.push(snapshot(d))
    Object.assign(d, s)
    painter.current?.heightsChanged()
    setSel((cur) => (cur && !(cur.kind === 'pin' ? d.pins : cur.kind === 'label' ? d.labels : d.lines).some((x) => x.id === cur.id) ? null : cur))
    setCanUndo({ undo: undo.current.length > 0, redo: redo.current.length > 0 })
    changed()
  }
  const doUndo = () => restore(undo.current, redo.current)
  const doRedo = () => restore(redo.current, undo.current)

  // ---------------------------------------------------------------------------
  // Pointer
  // ---------------------------------------------------------------------------

  const toMap = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect()
    const t = transform()
    return { x: (e.clientX - r.left - t.ox) / t.s, y: (e.clientY - r.top - t.oy) / t.s }
  }
  const ctx2d = () => canvas.current!.getContext('2d')!

  const hitAt = (p: { x: number; y: number }): MapSel => {
    const d = doc.current!
    const ctx = ctx2d()
    if (d.layers.pins)
      for (let i = d.pins.length - 1; i >= 0; i--) {
        const pin = d.pins[i]
        if (hitPin(ctx, pin, pinName(pin, book.materials), p.x, p.y)) return { kind: 'pin', id: pin.id }
      }
    if (d.layers.labels)
      for (let i = d.labels.length - 1; i >= 0; i--) if (hitLabel(ctx, d.labels[i], p.x, p.y)) return { kind: 'label', id: d.labels[i].id }
    const tol = 5 / transform().s + 2
    let best: string | null = null
    let bd = tol
    for (const l of d.lines) {
      const on = l.k === 'river' ? d.layers.rivers : l.k === 'border' ? d.layers.borders : d.layers.roads
      if (!on) continue
      const dist = lineDistance(l.pts, p.x, p.y)
      if (dist < bd) {
        bd = dist
        best = l.id
      }
    }
    return best ? { kind: 'line', id: best } : null
  }

  const brushAt = (p: { x: number; y: number }, first: boolean) => {
    const d = doc.current!
    const r = size
    let rect: Rect | null = null
    if (family === 'shape') {
      const k = strength
      if (shapeTool === 'land') rect = bump(d.heights, p.x, p.y, r, 0.05 + 0.08 * k, d.sea + 0.03 + 0.1 * k)
      else if (shapeTool === 'sea') rect = bump(d.heights, p.x, p.y, r, -(0.05 + 0.08 * k), d.sea - 0.03 - 0.1 * k)
      else if (shapeTool === 'raise') rect = bump(d.heights, p.x, p.y, r, 0.01 + 0.04 * k)
      else if (shapeTool === 'lower') rect = bump(d.heights, p.x, p.y, r, -(0.01 + 0.04 * k))
      else if (shapeTool === 'smooth') rect = smooth(d.heights, p.x, p.y, r, 0.3 + 0.6 * k)
      else if (shapeTool === 'rough') rect = roughen(d.heights, p.x, p.y, r, 0.04 + 0.12 * k, d.sea, d.seed + Math.floor(p.x * 7 + p.y))
      else if (shapeTool === 'erase') {
        const before = d.stamps.length
        d.stamps = d.stamps.filter((s) => Math.hypot(s.x - p.x, s.y - p.y) > r)
        const lines = eraseLines(d.lines, p.x, p.y, r)
        if (d.stamps.length !== before || lines !== d.lines) {
          d.lines = lines
          changed(false)
        }
        return
      }
      if (rect) {
        painter.current?.heightsChanged(rect)
        changed(false)
      }
      return
    }
    if (family === 'stamps' && stampTool !== 'mountain') {
      const kind = stampTool
      const gap = kind === 'hill' ? 11 : kind === 'swamp' || kind === 'dune' ? 9 : 5.5
      const tries = Math.max(1, Math.round(((r * r) / (gap * gap)) * (0.15 + density * 0.6) * (first ? 1.2 : 0.5)))
      const near = d.stamps.filter((s) => Math.abs(s.x - p.x) < r + gap && Math.abs(s.y - p.y) < r + gap)
      const added: MapDoc['stamps'] = []
      for (let i = 0; i < tries; i++) {
        const a = Math.random() * Math.PI * 2
        const rr = Math.sqrt(Math.random()) * r
        const x = p.x + Math.cos(a) * rr
        const y = p.y + Math.sin(a) * rr * 0.8
        if (x < 14 || y < 14 || x > MAP_W - 14 || y > MAP_H - 14) continue
        if (onlyLand && kind !== 'swamp' && heightAt(d.heights, x, y) < d.sea + 0.005) continue
        if ([...near, ...added].some((s) => Math.hypot(s.x - x, s.y - y) < gap * (s.k === kind ? 1 : 0.7))) continue
        added.push({ k: kind, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, s: Math.round((1 + (Math.random() - 0.5) * variation * 0.8) * 100) / 100 })
      }
      if (added.length) {
        d.stamps = [...d.stamps, ...added]
        changed(false)
      }
    }
  }

  const onPointerDown = (e: React.PointerEvent) => {
    const d = doc.current
    if (!d || (e.button !== 0 && e.button !== 1)) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const p = toMap(e)
    snapped.current = false
    if (e.button === 1 || space.current) {
      op.current = { k: 'pan', sx: e.clientX, sy: e.clientY, v: view }
      return
    }
    if (family === 'move' || family === 'places' || family === 'text') {
      const hit = hitAt(p)
      if (hit && (family === 'move' || hit.kind !== 'line')) {
        setSel(hit)
        if (hit.kind === 'pin') {
          const pin = d.pins.find((x) => x.id === hit.id)!
          op.current = { k: 'pin', id: pin.id, dx: pin.x - p.x, dy: pin.y - p.y, sx: e.clientX, sy: e.clientY, moved: false }
        } else if (hit.kind === 'label') {
          const lb = d.labels.find((x) => x.id === hit.id)!
          op.current = { k: 'label', id: lb.id, dx: lb.x - p.x, dy: lb.y - p.y, sx: e.clientX, sy: e.clientY, moved: false }
        } else {
          const l = d.lines.find((x) => x.id === hit.id)!
          let vi = -1
          let vd = 6 / transform().s + 2
          for (let i = 0; i < l.pts.length; i += 2) {
            const dist = Math.hypot(l.pts[i] - p.x, l.pts[i + 1] - p.y)
            if (dist < vd) {
              vd = dist
              vi = i
            }
          }
          op.current = vi >= 0 ? { k: 'vertex', id: l.id, i: vi } : { k: 'pan', sx: e.clientX, sy: e.clientY, v: view }
        }
        return
      }
    }
    if (family === 'move') {
      setSel(null)
      op.current = { k: 'pan', sx: e.clientX, sy: e.clientY, v: view }
      return
    }
    if (family === 'places') {
      beginChange()
      const pin: MapPin = { id: newId(), x: p.x, y: p.y, sym: pinSym }
      if (pending) pin.materialId = pending
      d.pins = [...d.pins, pin]
      setPending(null)
      setSel({ kind: 'pin', id: pin.id })
      if (!pin.materialId) setFresh(pin.id)
      changed()
      endAction()
      return
    }
    if (family === 'text') {
      beginChange()
      const lb: MapLabel = {
        id: newId(),
        k: textTool,
        text: textTool === 'region' ? tx('שם האזור') : textTool === 'sea' ? tx('ים') : tx('הערה'),
        x: p.x,
        y: p.y,
        size: textTool === 'region' ? 22 : textTool === 'sea' ? 20 : 12,
        arc: textTool === 'region' ? 0.25 : 0,
        angle: 0
      }
      d.labels = [...d.labels, lb]
      setSel({ kind: 'label', id: lb.id })
      setFresh(lb.id)
      changed()
      endAction()
      return
    }
    if (family === 'lines') {
      op.current = { k: 'line', kind: lineTool, pts: [p.x, p.y] }
      return
    }
    beginChange()
    if (family === 'stamps' && stampTool === 'mountain') {
      painter.current?.heightsChanged(bump(d.heights, p.x, p.y, Math.max(5, size * 0.55), 0.18 + 0.2 * strength))
      changed(false)
      op.current = { k: 'ridge', last: p, n: 0 }
      return
    }
    op.current = { k: 'brush', last: p }
    brushAt(p, true)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const p = toMap(e)
    const c = cursorEl.current
    if (c) {
      // the brush circle follows the mouse without drawing the whole window again
      const r = wrap.current!.getBoundingClientRect()
      c.style.left = `${e.clientX - r.left}px`
      c.style.top = `${e.clientY - r.top}px`
      c.style.display = 'block'
    }
    const o = op.current
    const d = doc.current
    if (!o || !d) return
    if (o.k === 'pan') {
      const t = transform(o.v)
      setView({ ...o.v, cx: o.v.cx - (e.clientX - o.sx) / t.s, cy: o.v.cy - (e.clientY - o.sy) / t.s })
      return
    }
    if (o.k === 'brush') {
      const last = o.last!
      const step = Math.max(2, size * 0.35)
      const dist = Math.hypot(p.x - last.x, p.y - last.y)
      if (dist < step) return
      // dabs along the way, so a quick stroke has no gaps
      const n = Math.floor(dist / step)
      for (let i = 1; i <= n; i++) brushAt({ x: last.x + ((p.x - last.x) * i) / n, y: last.y + ((p.y - last.y) * i) / n }, false)
      o.last = p
      return
    }
    if (o.k === 'ridge') {
      const dist = Math.hypot(p.x - o.last.x, p.y - o.last.y)
      const step = Math.max(4, size * 0.5)
      if (dist < step) return
      const n = Math.floor(dist / step)
      for (let i = 1; i <= n; i++) {
        o.n++
        const q = { x: o.last.x + ((p.x - o.last.x) * i) / n, y: o.last.y + ((p.y - o.last.y) * i) / n }
        const r = bump(d.heights, q.x, q.y, Math.max(5, size * 0.6), (0.14 + 0.12 * Math.min(1, o.n / 4)) * (0.6 + strength * 0.8))
        painter.current?.heightsChanged(r)
      }
      o.last = p
      changed(false)
      return
    }
    if (o.k === 'line') {
      const lx = o.pts[o.pts.length - 2]
      const ly = o.pts[o.pts.length - 1]
      if (Math.hypot(p.x - lx, p.y - ly) > 3) {
        o.pts.push(p.x, p.y)
        queueDraw()
      }
      return
    }
    if (o.k === 'pin' || o.k === 'label') {
      if (!o.moved && Math.hypot(e.clientX - o.sx, e.clientY - o.sy) < 4) return
      if (!o.moved) beginChange()
      o.moved = true
      const nx = Math.max(0, Math.min(MAP_W, p.x + o.dx))
      const ny = Math.max(0, Math.min(MAP_H, p.y + o.dy))
      if (o.k === 'pin') d.pins = d.pins.map((x) => (x.id === o.id ? { ...x, x: nx, y: ny } : x))
      else d.labels = d.labels.map((x) => (x.id === o.id ? { ...x, x: nx, y: ny } : x))
      changed(false)
      return
    }
    if (o.k === 'vertex') {
      beginChange()
      d.lines = d.lines.map((l) => {
        if (l.id !== o.id) return l
        const pts = l.pts.slice()
        pts[o.i] = p.x
        pts[o.i + 1] = p.y
        return { ...l, pts }
      })
      changed(false)
    }
  }

  const onPointerUp = () => {
    const o = op.current
    const d = doc.current
    op.current = null
    if (o?.k === 'line' && d) {
      if (o.pts.length >= 4) {
        beginChange()
        let pts = simplify(o.pts, 0.9)
        if (o.kind === 'road' || o.kind === 'path') pts = snapToPins(pts, d.pins)
        const l = { id: newId(), k: o.kind, pts }
        d.lines = [...d.lines, l]
        changed()
      } else queueDraw()
    }
    if (o && o.k !== 'pan') rerender()
    endAction()
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    const d = doc.current
    if (!d) return
    const hit = hitAt(toMap(e))
    if (hit?.kind === 'pin') {
      const pin = d.pins.find((x) => x.id === hit.id)
      if (pin?.materialId && book.materials.some((m) => m.id === pin.materialId)) bg.openMaterial(pin.materialId)
    }
  }

  // zoom with the wheel, around the mouse
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const v = state.current.view
      const f = e.deltaY < 0 ? 1.15 : 1 / 1.15
      const z = Math.max(0.5, Math.min(8, v.z * f))
      const r = el.getBoundingClientRect()
      const t = transform(v)
      const mx = (e.clientX - r.left - t.ox) / t.s
      const my = (e.clientY - r.top - t.oy) / t.s
      const k = v.z / z
      setView({ z, cx: mx + (v.cx - mx) * k, cy: my + (v.cy - my) * k })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [transform, mapId])

  const zoomBy = (f: number) => setView((v) => ({ ...v, z: Math.max(0.5, Math.min(8, v.z * f)) }))

  // ---------------------------------------------------------------------------
  // Keys
  // ---------------------------------------------------------------------------

  const removeSel = () => {
    const d = doc.current
    const s = state.current.sel
    if (!d || !s) return
    beginChange()
    if (s.kind === 'pin') d.pins = d.pins.filter((x) => x.id !== s.id)
    else if (s.kind === 'label') d.labels = d.labels.filter((x) => x.id !== s.id)
    else d.lines = d.lines.filter((x) => x.id !== s.id)
    endAction()
    setSel(null)
    changed()
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keys.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null
    const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
    if (e.type === 'keyup') {
      if (e.code === 'Space') space.current = false
      return
    }
    if (typing || !doc.current) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.code === 'KeyZ' && !e.shiftKey) {
      e.preventDefault()
      doUndo()
    } else if (mod && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
      e.preventDefault()
      doRedo()
    } else if (!mod && e.code === 'BracketLeft') setSize((s) => Math.max(4, Math.round(s / 1.2)))
    else if (!mod && e.code === 'BracketRight') setSize((s) => Math.min(80, Math.round(s * 1.2)))
    else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && state.current.sel) {
      e.preventDefault()
      removeSel()
    } else if (e.key === 'Escape') {
      setSel(null)
      setPending(null)
      setFamily('move')
    } else if (e.code === 'Space') {
      space.current = true
      e.preventDefault()
    }
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', h)
    window.addEventListener('keyup', h)
    return () => {
      window.removeEventListener('keydown', h)
      window.removeEventListener('keyup', h)
    }
  }, [])

  // ---------------------------------------------------------------------------
  // Whole-map actions
  // ---------------------------------------------------------------------------

  const d = doc.current

  const set = (patch: Partial<MapDoc>, undoable = true) => {
    if (!doc.current) return
    if (undoable) beginChange()
    Object.assign(doc.current, patch)
    if (undoable) endAction()
    if ('sea' in patch || 'heights' in patch || 'style' in patch || 'layers' in patch) painter.current?.heightsChanged()
    changed()
  }

  const newLand = () => {
    if (!d) return
    beginChange()
    Object.assign(d, newWorld(d, Math.floor(Math.random() * 90000) + 10))
    endAction()
    painter.current?.heightsChanged()
    changed()
  }

  const regrow = () => {
    if (!d) return
    beginChange()
    d.stamps = generateStamps(d.heights, d.sea, d.seed)
    d.lines = [...generateRivers(d.heights, d.sea, d.seed), ...d.lines.filter((l) => l.k !== 'river')]
    endAction()
    changed()
  }

  const blank = () => {
    if (!d) return
    beginChange()
    Object.assign(d, { heights: blankHeights(), stamps: [], lines: d.lines.filter((l) => l.k !== 'river') })
    endAction()
    painter.current?.heightsChanged()
    setFamily('shape')
    setShapeTool('land')
    changed()
  }

  const chooseImage = async () => {
    if (!d) return
    const r = await api.addMapImage(book.path, d.name)
    if (!r.ok) return bg.show(r.error ?? tx('לא הצלחתי להוסיף את התמונה'), true)
    if (!r.value) return
    if (d.bg) void api.removeMapImage(book.path, d.bg.file)
    d.bg = { file: r.value, opacity: d.bg?.opacity ?? 0.7 }
    d.layers = { ...d.layers, image: true }
    changed()
    void loadImage(d)
  }
  const dropImage = () => {
    if (!d?.bg) return
    void api.removeMapImage(book.path, d.bg.file)
    d.bg = undefined
    bgImage.current = null
    changed()
  }

  const places = materialsOf(book.materials, 'place')
  const unplaced = d ? places.filter((m) => !d.pins.some((p) => p.materialId === m.id)) : []

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (maps === null) return <section className="board mapboard" />

  if (!maps.length || (!mapId && !loading))
    return (
      <section className="board mapboard">
        <div className="plan-empty map-empty">
          <Icon name="map" size={40} />
          <p>
            <strong>{tx('עוד אין מפות לספר')}</strong>
          </p>
          <p>{tx('המפה נוצרת כאן, בלי אינטרנט ובלי עלות: יבשה אוטומטית שאפשר לעצב ביד, מקומות שהם דפי המקומות של הספר, ושמות בגופני הספר.')}</p>
          <div className="map-empty-btns">
            <button className="btn" onClick={() => void create('auto')}>
              {tx('יבשה אוטומטית')}
            </button>
            <button className="btn ghost" onClick={() => void create('blank')}>
              {tx('להתחיל מדף ריק')}
            </button>
            <button className="btn ghost" onClick={() => void create('image')}>
              {tx('ממפה שציירתי (תמונה)')}
            </button>
          </div>
        </div>
      </section>
    )

  const brushFamily = family === 'shape' || family === 'stamps'
  const t = size2.current.w ? transform() : { s: 1, ox: 0, oy: 0 }
  const selPin = sel?.kind === 'pin' ? d?.pins.find((p) => p.id === sel.id) : undefined
  const selLabel = sel?.kind === 'label' ? d?.labels.find((p) => p.id === sel.id) : undefined
  const selLine = sel?.kind === 'line' ? d?.lines.find((p) => p.id === sel.id) : undefined
  const fonts = [...EDITOR_FONTS, ...customFonts.map((f) => f.family).filter((f) => !EDITOR_FONTS.includes(f))]

  const updatePin = (patch: Partial<MapPin>) => {
    if (!d || !selPin) return
    beginChange()
    d.pins = d.pins.map((p) => (p.id === selPin.id ? { ...p, ...patch } : p))
    endAction()
    changed()
  }
  const updateLabel = (patch: Partial<MapLabel>, undoable = true) => {
    if (!d || !selLabel) return
    if (undoable) beginChange()
    d.labels = d.labels.map((p) => (p.id === selLabel.id ? { ...p, ...patch } : p))
    if (undoable) endAction()
    changed()
  }

  return (
    <section className="board mapboard">
      <div className="map-layout">
        <aside className="map-side">
          <section>
            <h3>{tx('מפות הספר')}</h3>
            <ul className="map-list">
              {maps.map((m) => (
                <li key={m.id}>
                  {renaming === m.id ? (
                    <input
                      className="map-rename"
                      autoFocus
                      defaultValue={m.name}
                      aria-label={tx('שם המפה')}
                      onBlur={(e) => void rename(m.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                        if (e.key === 'Escape') setRenaming(null)
                      }}
                    />
                  ) : (
                    <button className="map-item" aria-pressed={m.id === mapId} title={tx('לחיצה כפולה משנה את השם')} onClick={() => m.id !== mapId && void open(m.id)} onDoubleClick={() => m.id === mapId && setRenaming(m.id)}>
                      <Icon name="map" size={15} />
                      <span dir="auto">{m.id === mapId && d ? d.name : m.name}</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div className="map-row">
              <button className="ib" onClick={() => void create('auto')}>
                <Icon name="plus" /> {tx('מפה חדשה')}
              </button>
              <span className="grow" />
              <button className="ib icon" title={tx('שינוי שם המפה')} aria-label={tx('שינוי שם המפה')} onClick={() => mapId && setRenaming(mapId)}>
                <Icon name="rename" />
              </button>
              <button className="ib icon" title={tx('הצגת תיקיית המפות של הספר')} aria-label={tx('הצגת תיקיית המפות')} onClick={() => void api.showMapsFolder(book.path)}>
                <Icon name="folder" />
              </button>
              <button className="ib icon" title={tx('מחיקת המפה')} aria-label={tx('מחיקת המפה')} onClick={() => setAskDelete(true)}>
                <Icon name="trash" />
              </button>
            </div>
            {askDelete && d && (
              <div className="map-ask">
                <span>{tx('למחוק את "{0}"? הקובץ יעבור לסל המחזור', d.name)}</span>
                <button className="btn danger" onClick={() => void remove()}>
                  {tx('מחיקה')}
                </button>
                <button className="btn ghost" onClick={() => setAskDelete(false)}>
                  {tx('ביטול')}
                </button>
              </div>
            )}
          </section>

          {d && (
            <>
              <section>
                <h3>{tx('יבשה')}</h3>
                <button className="btn" title={tx('עולם חדש: יבשה, יערות ונהרות. המקומות, השמות, הדרכים והגבולות נשארים. אפשר לבטל ב-Ctrl+Z')} onClick={newLand}>
                  {tx('יבשה חדשה')}
                </button>
                <label className="map-slider">
                  <span>{tx('גובה פני הים')}</span>
                  <input
                    type="range"
                    min={0.3}
                    max={0.7}
                    step={0.01}
                    value={d.sea}
                    onPointerDown={beginChange}
                    onPointerUp={endAction}
                    onChange={(e) => set({ sea: parseFloat(e.target.value) }, false)}
                    aria-label={tx('גובה פני הים')}
                  />
                </label>
                <div className="map-row wrap">
                  <button className="ib" title={tx('יערות, גבעות ונהרות מחדש לפי היבשה של עכשיו (מוחק את מה שפוזר ביד)')} onClick={regrow}>
                    {tx('לפזר יערות ונהרות מחדש')}
                  </button>
                  <button className="ib" title={tx('מוחק את היבשה, היערות והנהרות. אפשר לבטל ב-Ctrl+Z')} onClick={blank}>
                    {tx('דף ריק')}
                  </button>
                </div>
              </section>

              <section>
                <h3>{tx('תמונה מתחת למפה')}</h3>
                {d.bg ? (
                  <>
                    <label className="map-slider">
                      <span>{tx('שקיפות')}</span>
                      <input type="range" min={0.1} max={1} step={0.05} value={d.bg.opacity} onChange={(e) => (d.bg!.opacity = parseFloat(e.target.value), changed())} aria-label={tx('שקיפות התמונה')} />
                    </label>
                    <div className="map-row">
                      <button className="ib" onClick={() => void chooseImage()}>
                        {tx('תמונה אחרת')}
                      </button>
                      <button className="ib" onClick={dropImage}>
                        {tx('הסרה')}
                      </button>
                    </div>
                  </>
                ) : (
                  <button className="ib" title={tx('סריקה או צילום של מפה שציירת על נייר, להעתיק ממנה או לשים עליה מקומות')} onClick={() => void chooseImage()}>
                    <Icon name="image" /> {tx('בחירת תמונה')}
                  </button>
                )}
              </section>

              <section>
                <h3>{tx('סגנון')}</h3>
                <div className="seg map-seg" role="tablist" aria-label={tx('סגנון המפה')}>
                  {(['parchment', 'color', 'ink'] as MapStyle[]).map((s) => (
                    <button key={s} role="tab" aria-selected={d.style === s} onClick={() => set({ style: s }, false)}>
                      {STYLE_LABEL[s]}
                    </button>
                  ))}
                </div>
              </section>

              <section>
                <h3>{tx('שכבות')}</h3>
                {LAYER_IDS.filter((l) => l !== 'image' || d.bg).map((l) => (
                  <label key={l} className="map-check">
                    <input type="checkbox" checked={d.layers[l]} onChange={() => set({ layers: { ...d.layers, [l]: !d.layers[l] } }, false)} />
                    {LAYER_LABEL[l]}
                  </label>
                ))}
              </section>
            </>
          )}
        </aside>

        <main className="map-main">
          <div className="map-tools" role="toolbar" aria-label={tx('כלי המפה')}>
            {FAMILIES.map(([f, label, title]) => (
              <button key={f} className="map-fam" aria-pressed={family === f} title={title} onClick={() => (setFamily(f), setPending(null))}>
                <FamilyIcon f={f} />
                {label}
              </button>
            ))}
            <span className="grow" />
            <button className="ib icon" title={tx('ביטול (Ctrl+Z)')} aria-label={tx('ביטול')} disabled={!canUndo.undo} onClick={doUndo}>
              <Icon name="undo" />
            </button>
            <button className="ib icon" title={tx('חזרה (Ctrl+Y)')} aria-label={tx('חזרה')} disabled={!canUndo.redo} onClick={doRedo}>
              <Icon name="redo" />
            </button>
          </div>
          <div className="map-opts">
            {family === 'move' && <span className="map-hint">{tx('גוררים את המפה כדי לזוז, וגלגלת לזום. גוררים מקום או שם כדי להזיז אותו. נקודה בקו (נהר, דרך) נגררת אחרי שבוחרים אותו. Delete מוחק את מה שנבחר')}</span>}
            {family === 'shape' &&
              SHAPE_TOOLS.map(([k, label, title]) => (
                <button key={k} className="fchip" aria-pressed={shapeTool === k} title={title} onClick={() => setShapeTool(k)}>
                  {label}
                </button>
              ))}
            {family === 'stamps' &&
              STAMP_TOOLS.map(([k, label, title]) => (
                <button key={k} className="fchip" aria-pressed={stampTool === k} title={title} onClick={() => setStampTool(k)}>
                  <StampPreview k={k} />
                  {label}
                </button>
              ))}
            {family === 'places' && (
              <>
                {(Object.keys(SYM_LABEL) as PinSym[]).map((k) => (
                  <button key={k} className="fchip" aria-pressed={pinSym === k} onClick={() => setPinSym(k)}>
                    <SymPreview sym={k} />
                    {SYM_LABEL[k]}
                  </button>
                ))}
                <span className="map-hint">{pending ? tx('לוחצים על המפה כדי לשים את "{0}"', places.find((m) => m.id === pending)?.name ?? '') : tx('לחיצה על המפה מוסיפה מקום')}</span>
              </>
            )}
            {family === 'lines' && (
              <>
                {LINE_TOOLS.map(([k, label, title]) => (
                  <button key={k} className="fchip" aria-pressed={lineTool === k} title={title} onClick={() => setLineTool(k)}>
                    {label}
                  </button>
                ))}
                <span className="map-hint">{tx('מציירים בגרירה. אחר כך, בכלי ההזזה, אפשר לבחור קו ולגרור נקודה בו')}</span>
              </>
            )}
            {family === 'text' && (
              <>
                {TEXT_TOOLS.map(([k, label, title]) => (
                  <button key={k} className="fchip" aria-pressed={textTool === k} title={title} onClick={() => setTextTool(k)}>
                    {label}
                  </button>
                ))}
                <span className="map-hint">{tx('לחיצה על המפה מוסיפה שם. גוררים כדי להזיז, ובצד משנים קשת, גודל וגופן')}</span>
              </>
            )}
          </div>
          <div
            ref={wrap}
            className={`map-canvas tool-${family}${op.current?.k === 'pan' ? ' panning' : ''}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => cursorEl.current && (cursorEl.current.style.display = 'none')}
            onDoubleClick={onDoubleClick}
          >
            <canvas ref={canvas} aria-label={d ? tx('המפה "{0}"', d.name) : undefined} />
            {brushFamily && (
              <div className="map-brush" onPointerDown={(e) => e.stopPropagation()} onPointerMove={(e) => e.stopPropagation()}>
                <label>
                  {tx('גודל')}
                  <input type="range" min={4} max={80} value={size} onChange={(e) => setSize(+e.target.value)} />
                </label>
                {(family === 'shape' || stampTool === 'mountain') && shapeTool !== 'erase' && (
                  <label>
                    {tx('עוצמה')}
                    <input type="range" min={0} max={1} step={0.05} value={strength} onChange={(e) => setStrength(+e.target.value)} />
                  </label>
                )}
                {family === 'stamps' && stampTool !== 'mountain' && (
                  <>
                    <label>
                      {tx('צפיפות')}
                      <input type="range" min={0} max={1} step={0.05} value={density} onChange={(e) => setDensity(+e.target.value)} />
                    </label>
                    <label>
                      {tx('גיוון')}
                      <input type="range" min={0} max={1} step={0.05} value={variation} onChange={(e) => setVariation(+e.target.value)} />
                    </label>
                    <label className="map-check">
                      <input type="checkbox" checked={onlyLand} onChange={() => setOnlyLand((v) => !v)} />
                      {tx('רק על יבשה')}
                    </label>
                  </>
                )}
                <span className="map-hint">{tx('Ctrl+Z מבטל משיכה. המקשים [ ] משנים את הגודל')}</span>
              </div>
            )}
            {brushFamily && <div ref={cursorEl} className="map-cursor" style={{ display: 'none', width: size * 2 * t.s, height: size * 2 * t.s }} />}
            {loading && <div className="map-loading">{tx('פותח…')}</div>}
            <div className="map-zoom" role="group" aria-label={tx('זום')}>
              <button className="ib icon" aria-label={tx('הקטנה')} onClick={() => zoomBy(1 / 1.3)}>
                <Icon name="minus" />
              </button>
              <button className="ib" title={tx('כל המפה')} onClick={() => setView(FIT)}>
                {Math.round(view.z * 100)}%
              </button>
              <button className="ib icon" aria-label={tx('הגדלה')} onClick={() => zoomBy(1.3)}>
                <Icon name="plus" />
              </button>
            </div>
          </div>
        </main>

        <aside className="map-inspect">
          {selPin && d ? (
            <PinPanel
              key={selPin.id}
              pin={selPin}
              fresh={fresh === selPin.id}
              onChange={updatePin}
              onDelete={removeSel}
              onPage={async () => {
                const name = pinName(selPin, book.materials).trim()
                const r = await api.createMaterial(book.path, 'place', name || undefined)
                if (!r.ok || !r.value) return bg.show(r.error ?? tx('לא הצלחתי ליצור את הדף'), true)
                bg.onBook(r.value.book)
                updatePin({ materialId: r.value.value.id, name: undefined })
              }}
            />
          ) : selLabel && d ? (
            <section className="map-panel">
              <h3>{selLabel.k === 'note' ? tx('הערה על המפה') : selLabel.k === 'sea' ? tx('שם ים') : tx('שם אזור')}</h3>
              <textarea
                key={selLabel.id}
                className="map-text"
                dir="auto"
                autoFocus={fresh === selLabel.id}
                onFocus={(e) => fresh === selLabel.id && (e.target.select(), setFresh(null))}
                defaultValue={selLabel.text}
                rows={selLabel.k === 'note' ? 3 : 1}
                aria-label={tx('הטקסט')}
                onChange={(e) => updateLabel({ text: e.target.value }, false)}
                onBlur={() => changed()}
              />
              <div className="seg map-seg" role="tablist">
                {TEXT_TOOLS.map(([k, label]) => (
                  <button key={k} role="tab" aria-selected={selLabel.k === k} onClick={() => updateLabel({ k })}>
                    {label}
                  </button>
                ))}
              </div>
              <label className="map-slider">
                <span>{tx('גודל')}</span>
                <input type="range" min={8} max={72} value={selLabel.size} onPointerDown={beginChange} onPointerUp={endAction} onChange={(e) => updateLabel({ size: +e.target.value }, false)} />
              </label>
              {selLabel.k !== 'note' && (
                <label className="map-slider">
                  <span>{tx('קשת')}</span>
                  <input type="range" min={-1} max={1} step={0.05} value={selLabel.arc} onPointerDown={beginChange} onPointerUp={endAction} onChange={(e) => updateLabel({ arc: +e.target.value }, false)} />
                </label>
              )}
              <label className="map-slider">
                <span>{tx('סיבוב')}</span>
                <input type="range" min={-90} max={90} value={selLabel.angle} onPointerDown={beginChange} onPointerUp={endAction} onChange={(e) => updateLabel({ angle: +e.target.value }, false)} />
              </label>
              <label className="map-field">
                <span>{tx('גופן')}</span>
                <select value={selLabel.font ?? LABEL_FONT} onChange={(e) => updateLabel({ font: e.target.value === LABEL_FONT ? undefined : e.target.value })}>
                  {fonts.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>
              {selLabel.k === 'note' && <p className="map-note">{tx('הערה היא פתק פרטי: היא לא תיכנס למפה בספר המיוצא')}</p>}
              <button className="ib danger-text" onClick={removeSel}>
                <Icon name="trash" /> {tx('מחיקה')}
              </button>
            </section>
          ) : selLine && d ? (
            <section className="map-panel">
              <h3>{LINE_LABEL[selLine.k]}</h3>
              <div className="seg map-seg" role="tablist">
                {LINE_TOOLS.map(([k, label]) => (
                  <button key={k} role="tab" aria-selected={selLine.k === k} onClick={() => (beginChange(), (d.lines = d.lines.map((l) => (l.id === selLine.id ? { ...l, k } : l))), endAction(), changed())}>
                    {label}
                  </button>
                ))}
              </div>
              <p className="map-note">{tx('גוררים נקודה בקו כדי להזיז אותה. כלי "מחיקת סמלים" מוחק חלק מהקו')}</p>
              <button className="ib danger-text" onClick={removeSel}>
                <Icon name="trash" /> {tx('מחיקת הקו')}
              </button>
            </section>
          ) : (
            <section className="map-panel">
              <h3>{tx('מקומות מהספר')}</h3>
              {places.length === 0 ? (
                <p className="map-note">{tx('עוד אין דפי מקומות בחומרי הרקע. מקום שמוסיפים במפה יכול להפוך לדף מקום בלחיצה')}</p>
              ) : unplaced.length === 0 ? (
                <p className="map-note">{tx('כל דפי המקומות כבר על המפה')}</p>
              ) : (
                <>
                  <p className="map-note">{tx('דפי מקומות שעוד לא על המפה. לוחצים על שם, ואז על המפה')}</p>
                  <ul className="map-unplaced">
                    {unplaced.map((m) => (
                      <li key={m.id}>
                        <button
                          className="fchip"
                          aria-pressed={pending === m.id}
                          onClick={() => {
                            setPending(m.id)
                            setFamily('places')
                          }}
                        >
                          <Icon name="place" size={14} />
                          <span dir="auto">{m.name}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {d && d.pins.length > 0 && (
                <>
                  <h3>{tx('על המפה')}</h3>
                  <ul className="map-onmap">
                    {d.pins.map((p) => (
                      <li key={p.id}>
                        <button className="map-item" onClick={() => setSel({ kind: 'pin', id: p.id })}>
                          <SymPreview sym={p.sym} />
                          <span dir="auto">{pinName(p, book.materials) || tx('(ללא שם)')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
        </aside>
      </div>
    </section>
  )
}

function PinPanel({ pin, fresh, onChange, onDelete, onPage }: { pin: MapPin; fresh: boolean; onChange: (p: Partial<MapPin>) => void; onDelete: () => void; onPage: () => Promise<void> }) {
  const bg = useBg()
  const { book } = bg
  const places = materialsOf(book.materials, 'place')
  const page = pin.materialId ? book.materials.find((m) => m.id === pin.materialId) : undefined
  const name = page ? page.name : (pin.name ?? '')
  const [v, setV] = useState(name)
  useEffect(() => setV(name), [name])
  const commit = async () => {
    const n = v.trim()
    if (n === name) return
    if (page) {
      if (!n) return setV(name)
      const r = await api.updateMaterial(book.path, page.id, { name: n })
      if (!r.ok || !r.value) return bg.show(r.error ?? tx('השמירה נכשלה'), true)
      bg.onBook(r.value.book)
    } else onChange({ name: n || undefined })
  }
  const fields = page?.fields.filter((f) => f.value.trim()) ?? []
  return (
    <section className="map-panel">
      <h3>{SYM_LABEL[pin.sym]}</h3>
      <input
        className="map-name"
        dir="auto"
        value={v}
        autoFocus={fresh}
        placeholder={tx('שם המקום')}
        aria-label={tx('שם המקום')}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <div className="map-syms" role="group" aria-label={tx('הסמל')}>
        {(Object.keys(SYM_LABEL) as PinSym[]).map((k) => (
          <button key={k} className="ib icon" aria-pressed={pin.sym === k} title={SYM_LABEL[k]} aria-label={SYM_LABEL[k]} onClick={() => onChange({ sym: k })}>
            <SymPreview sym={k} />
          </button>
        ))}
      </div>
      <label className="map-field">
        <span>{tx('דף המקום')}</span>
        <select value={pin.materialId && page ? pin.materialId : ''} onChange={(e) => onChange(e.target.value ? { materialId: e.target.value, name: undefined } : { materialId: undefined, name: name || undefined })}>
          <option value="">{tx('(בלי דף)')}</option>
          {places.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {page ? (
        <>
          {fields.length > 0 && (
            <dl className="map-fields">
              {fields.map((f, i) => (
                <div key={i}>
                  <dt>{f.label}</dt>
                  <dd dir="auto">{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <button className="btn ghost" onClick={() => bg.openMaterial(page.id)}>
            <Icon name="place" size={15} /> {tx('פתיחת דף המקום')}
          </button>
          <h4>{tx('איפה המקום מופיע')}</h4>
          <OccurrenceList names={namesOf(page)} compact />
        </>
      ) : (
        <button className="btn ghost" disabled={!name.trim()} title={name.trim() ? undefined : tx('קודם נותנים למקום שם')} onClick={() => void onPage()}>
          <Icon name="plus" size={15} /> {tx('יצירת דף מקום')}
        </button>
      )}
      <button className="ib danger-text" onClick={onDelete}>
        <Icon name="trash" /> {tx('מחיקה מהמפה')}
      </button>
      {page && <p className="map-note">{tx('מחיקה מהמפה לא מוחקת את דף המקום')}</p>}
    </section>
  )
}

function SymPreview({ sym }: { sym: PinSym }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (ref.current) symbolPreview(ref.current, (ctx, pal) => drawPinSymbol(ctx, sym, 0, 0, pal))
  }, [sym])
  return <canvas ref={ref} className="map-sym" aria-hidden="true" />
}

function StampPreview({ k }: { k: StampTool }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!ref.current) return
    symbolPreview(ref.current, (ctx, pal) => {
      if (k === 'mountain') {
        ctx.fillStyle = `rgb(${pal.low.join(',')})`
        ctx.strokeStyle = `rgb(${pal.ink.join(',')})`
        ctx.lineWidth = 1.1
        ctx.beginPath()
        ctx.moveTo(-7, 5)
        ctx.lineTo(-1, -6)
        ctx.lineTo(6, 5)
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
      } else drawStamp(ctx, k, 0, 2, 1.1, pal)
    })
  }, [k])
  return <canvas ref={ref} className="map-sym" aria-hidden="true" />
}

function FamilyIcon({ f }: { f: Family }) {
  const name = f === 'move' ? 'grip' : f === 'shape' ? 'pen' : f === 'stamps' ? 'seed' : f === 'places' ? 'place' : f === 'lines' ? 'lines' : 'rename'
  return <Icon name={name} size={15} />
}

