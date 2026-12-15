// Saving and drafts round: versions (14), private notes (15), the drawer (27) and alternative
// drafts (35). The sections live in "על הפרק"; the drawer is a side panel like the find panel.
import { tx, intlLocale, txData } from '@shared/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import type { AltDraft, Book, Chapter, DrawerItem, PMNode, PrivateNote, Version } from '@shared/types'
import { diffTexts, type DiffResult } from '@shared/diff'
import { commentNoteText, placeComment, type WordComment } from '@shared/comments'
import { sceneRange } from '@shared/drafts'
import { firstWords } from '@shared/scenes'
import { api, flushAll } from '../api'
import { editorChapter, editorsFor, sceneAt, scenesIn } from '../nav'
import { addNote, addNotes, anchorFor, insertFromDrawer, removeFromDrawer, removeNote, setActiveNote, setDrawerAuto, showNote, updateNote, useDrawer, useNotes } from '../drafts'
import { Icon } from './Icons'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The text of one block, footnotes shown in brackets (so changes in notes show in a comparison) */
function blockText(n: PMNode): string {
  if (typeof n.text === 'string') return n.text
  if (n.type === 'hardBreak') return ' '
  if (n.type === 'footnote') return tx(' [הערה: {0}]', String(n.attrs?.text ?? ''))
  return (n.content ?? []).map(blockText).join('')
}
export const paragraphsOf = (doc: PMNode | PMNode[]): string[] => (Array.isArray(doc) ? doc : (doc.content ?? [])).map(blockText)

const when = (at: number) => {
  const d = new Date(at)
  const today = new Date()
  const y = new Date(today)
  y.setDate(today.getDate() - 1)
  const time = d.toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === today.toDateString()) return tx('היום, {0}', time)
  if (d.toDateString() === y.toDateString()) return tx('אתמול, {0}', time)
  return `${d.toLocaleDateString(intlLocale(), { day: 'numeric', month: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : '2-digit' })}, ${time}`
}

/** The editor that shows this chapter now: the one being written in, or any other on screen */
export function editorOf(bookPath: string, chapterId: string, current: Editor | null): Editor | null {
  if (current && !current.isDestroyed && editorChapter(current)?.chapterId === chapterId && editorChapter(current)?.bookPath === bookPath) return current
  return editorsFor(bookPath, chapterId)[0] ?? null
}

/** The chapter's text as it is now (from the screen when it is open, else from its file) */
async function currentDoc(bookPath: string, chapterId: string, editor: Editor | null): Promise<PMNode | null> {
  const ed = editorOf(bookPath, chapterId, editor)
  if (ed) return ed.getJSON() as PMNode
  const r = await api.loadChapter(bookPath, chapterId)
  return r.ok && r.value ? r.value.doc : null
}

/**
 * Puts new text in place of a chapter's text (or of some of its paragraphs). In an open editor it is
 * an ordinary edit, so Ctrl+Z brings the old text back; otherwise it is saved to the file directly.
 */
async function replaceText(bookPath: string, chapterId: string, editor: Editor | null, blocks: PMNode[], range?: { start: number; end: number }): Promise<string | null> {
  const ed = editorOf(bookPath, chapterId, editor)
  if (ed) {
    const content = blocks.map((b) => ed.schema.nodeFromJSON(b))
    const doc = ed.state.doc
    let from = 0
    let to = doc.content.size
    if (range) {
      from = 0
      for (let i = 0; i < range.start; i++) from += doc.child(i).nodeSize
      to = from
      for (let i = range.start; i < range.end; i++) to += doc.child(i).nodeSize
    }
    ed.view.dispatch(ed.state.tr.replaceWith(from, to, content.length ? content : ed.schema.nodes.paragraph.create()).setMeta('noDrawer', true).scrollIntoView())
    return null
  }
  const cur = await currentDoc(bookPath, chapterId, null)
  if (!cur) return tx('לא הצלחתי לקרוא את הפרק')
  const all = cur.content ?? []
  const next = range ? [...all.slice(0, range.start), ...blocks, ...all.slice(range.end)] : blocks
  const r = await api.saveChapter(bookPath, chapterId, { type: 'doc', content: next.length ? next : [{ type: 'paragraph' }] })
  return r.ok ? null : (r.error ?? tx('השמירה נכשלה'))
}

// ---------------------------------------------------------------------------
// Comparing two texts
// ---------------------------------------------------------------------------

export interface CompareRequest {
  title: string
  oldLabel: string
  newLabel: string
  oldParas: string[]
  newParas: string[]
  /** e.g. "שחזור הגרסה הזו" / "בחירת הטיוטה" */
  action?: { label: string; run: () => void }
}

export function CompareDialog({ req, onClose }: { req: CompareRequest; onClose: () => void }) {
  const diff: DiffResult = useMemo(() => diffTexts(req.oldParas, req.newParas), [req])
  const [onlyChanges, setOnlyChanges] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => closeRef.current?.focus(), [])
  const changed = diff.paragraphs.filter((p) => p.kind !== 'same').length
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog compare" role="dialog" aria-label={req.title} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
        <div className="cmp-head">
          <h2>{req.title}</h2>
          <button ref={closeRef} className="ib icon" aria-label={tx('סגירה')} title={tx('סגירה (Esc)')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div className="cmp-legend">
          <span className="cmp-removed">{req.oldLabel}</span>
          <span className="cmp-added">{req.newLabel}</span>
          <span className="grow" />
          <span>
            {changed === 0 ? tx('אין הבדלים') : tx('{0} מילים נוספו · {1} נמחקו', diff.added.toLocaleString(intlLocale()), diff.removed.toLocaleString(intlLocale()))}
          </span>
          <label className="chk">
            <input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> {tx('רק מה שהשתנה')}
          </label>
        </div>
        <div className="cmp-body prose-like">
          {diff.paragraphs.map((p, i) =>
            onlyChanges && p.kind === 'same' ? null : (
              <p key={i} className={`cmp-p ${p.kind}`} dir="auto">
                {p.pieces.map((x, k) =>
                  x.kind === 'same' ? <span key={k}>{x.text}</span> : x.kind === 'added' ? <ins key={k}>{x.text}</ins> : <del key={k}>{x.text}</del>
                )}
                {!p.pieces.some((x) => x.text) && ' '}
              </p>
            )
          )}
        </div>
        <div className="actions">
          {req.action && (
            <button
              className="btn"
              onClick={() => {
                req.action!.run()
                onClose()
              }}
            >
              {req.action.label}
            </button>
          )}
          <button className="btn ghost" onClick={onClose}>
            {tx('סגירה')}
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Sections of "על הפרק"
// ---------------------------------------------------------------------------

export interface DraftsContext {
  book: Book
  chapter: Chapter
  /** the editor being written in (may show another chapter) */
  editor: Editor | null
  onCompare: (req: CompareRequest) => void
  onBook: (b: Book) => void
  onOpenAlt: (altId: string) => void
  show: (text: string, error?: boolean) => void
}

/** Versions of the chapter (feature 14): keep one now, compare, restore */
export function VersionsSection(ctx: DraftsContext) {
  const { book, chapter } = ctx
  const [list, setList] = useState<Version[] | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const load = async () => {
    const r = await api.listVersions(book.path, chapter.id)
    setList(r.ok && r.value ? r.value : [])
  }
  useEffect(() => {
    setList(null)
    setNaming(null)
    setMore(false)
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.path, chapter.id])

  const take = async (label: string) => {
    await flushAll()
    const r = await api.takeVersion(book.path, chapter.id, label)
    if (!r.ok) return ctx.show(r.error ?? tx('לא הצלחתי לשמור גרסה'), true)
    setNaming(null)
    ctx.show(label ? tx('נשמרה גרסה: "{0}"', label) : tx('נשמרה גרסה'))
    void load()
  }

  const compare = async (v: Version) => {
    await flushAll()
    const [old, cur] = await Promise.all([api.loadVersion(book.path, chapter.id, v.id), currentDoc(book.path, chapter.id, ctx.editor)])
    if (!old.ok || !old.value || !cur) return ctx.show(old.error ?? tx('לא הצלחתי לקרוא את הגרסה'), true)
    ctx.onCompare({
      title: tx('{0}: {1} מול עכשיו', chapter.title, v.label || when(v.at)),
      oldLabel: tx('בגרסה ({0})', when(v.at)),
      newLabel: tx('בטקסט של עכשיו'),
      oldParas: paragraphsOf(old.value),
      newParas: paragraphsOf(cur),
      action: { label: tx('שחזור הגרסה הזו'), run: () => void restore(v) }
    })
  }

  const restore = async (v: Version) => {
    await flushAll()
    const old = await api.loadVersion(book.path, chapter.id, v.id)
    if (!old.ok || !old.value) return ctx.show(old.error ?? tx('לא הצלחתי לקרוא את הגרסה'), true)
    // the text of now is kept first, so a restore can always be taken back
    await api.takeVersion(book.path, chapter.id, '', 'לפני שחזור')
    const err = await replaceText(book.path, chapter.id, ctx.editor, old.value.content ?? [])
    if (err) return ctx.show(err, true)
    ctx.show(tx('הפרק שוחזר לגרסה של {0}. הטקסט הקודם נשמר כגרסה "לפני שחזור" (ואפשר גם Ctrl+Z).', when(v.at)))
    void load()
  }

  const remove = async (v: Version) => {
    await api.deleteVersion(book.path, chapter.id, v.id)
    void load()
  }

  const shown = list ? (more ? list : list.slice(0, 6)) : []
  return (
    <div className="isec">
      <h3>
        {tx('גרסאות')}
        <button className="ib icon" title={tx('לשמור גרסה של הפרק כמו שהוא עכשיו, עם שם')} aria-label={tx('גרסה חדשה')} onClick={() => setNaming(naming === null ? '' : null)}>
          <Icon name="history" />
        </button>
      </h3>
      {naming !== null && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault()
            void take(naming.trim() || tx('גרסה'))
          }}
        >
          <input autoFocus value={naming} dir="auto" placeholder={tx('שם לגרסה, למשל "לפני שינוי הפתיחה"')} aria-label={tx('שם הגרסה')} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setNaming(null)} />
          <button className="btn">{tx('שמירה')}</button>
        </form>
      )}
      {list && list.length === 0 && <div className="lp-note">{tx('עוד אין גרסאות. תוך כדי כתיבה הכריכייה שומרת גרסה בעצמה כל חצי שעה, ואפשר לשמור גרסה עם שם בכפתור למעלה.')}</div>}
      <div className="ver">
        {shown.map((v) => (
          <div className="vrow" key={v.id}>
            <span className="when">
              {v.label ? `"${v.label}"` : when(v.at)}
              <small>
                {tx('{0} · {1} מילים', v.label ? when(v.at) : txData(v.reason ?? 'שמירה אוטומטית'), v.words.toLocaleString(intlLocale()))}
              </small>
            </span>
            <button className="ib" title={tx('מה השתנה מאז הגרסה הזו')} onClick={() => void compare(v)}>
              {tx('השוואה')}
            </button>
            <button className="ib" title={tx('להחזיר את הפרק לגרסה הזו (הטקסט של עכשיו יישמר כגרסה)')} onClick={() => void restore(v)}>
              {tx('שחזור')}
            </button>
            <button className="ib icon" title={tx('מחיקת הגרסה')} aria-label={tx('מחיקת הגרסה')} onClick={() => void remove(v)}>
              <Icon name="trash" />
            </button>
          </div>
        ))}
      </div>
      {list && list.length > 6 && (
        <button className="linkbtn" onClick={() => setMore(!more)}>
          {more ? tx('פחות') : tx('עוד {0} גרסאות', list.length - 6)}
        </button>
      )}
    </div>
  )
}

/** Private notes of the chapter (feature 15): never go into the chapter file or an export */
export function NotesSection(ctx: DraftsContext & { focusNote?: string | null }) {
  const { book, chapter } = ctx
  const all = useNotes()
  const list = all.list.filter((n) => n.chapterId === chapter.id && all.bookPath === book.path)
  const [fresh, setFresh] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  // a note just added (here or from the keyboard): its field gets the keyboard once it is on screen
  const want = fresh ?? ctx.focusNote ?? null
  useEffect(() => {
    if (!want) return
    const el = box.current?.querySelector<HTMLTextAreaElement>(`textarea[data-note="${want}"]`)
    if (el) {
      el.focus()
      el.scrollIntoView({ block: 'nearest' })
      setFresh(null)
    }
  }, [want, list.length])

  const add = () => {
    const ed = editorOf(book.path, chapter.id, ctx.editor)
    const n = addNote(chapter.id, '', ed)
    setFresh(n.id)
  }
  const go = (n: PrivateNote) => {
    const ed = editorOf(book.path, chapter.id, ctx.editor)
    if (!ed || !showNote(ed, n.id)) ctx.show(tx('המילים שההערה הזו הייתה עליהן כבר לא נמצאות בפרק. ההערה עצמה נשמרה.'), true)
  }
  const [importing, setImporting] = useState<{ fileName: string; comments: WordComment[] } | null>(null)
  const pickComments = async () => {
    const r = await api.wordComments()
    if (!r.ok) return ctx.show(r.error ?? tx('לא ניתן לקרוא את הקובץ'), true)
    if (!r.value) return
    if (!r.value.comments.length) return ctx.show(tx('בקובץ "{0}" אין הערות.', r.value.fileName), true)
    setImporting(r.value)
  }
  return (
    <div className="isec" ref={box}>
      <h3>
        {tx('הערות פרטיות')}
        <button className="ib icon" title={tx('ייבוא הערות מקובץ Word שקורא החזיר: כל הערה נכנסת כהערה פרטית למקום שלה בפרק')} aria-label={tx('ייבוא הערות מ־Word')} onClick={() => void pickComments()}>
          <Icon name="import" />
        </button>
        <button className="ib icon" title={tx('הערה חדשה. אם יש טקסט מסומן, ההערה תהיה עליו (Ctrl+Alt+M)')} aria-label={tx('הערה חדשה')} onClick={add}>
          <Icon name="plus" />
        </button>
      </h3>
      {importing && <ImportCommentsDialog {...ctx} file={importing} onClose={() => setImporting(null)} />}
      {list.length === 0 && <div className="lp-note">{tx('הערות לעצמך: לא נכנסות לקובץ הפרק ולא לייצוא. מסמנים מילים ולוחצים על +, או Ctrl+Alt+M.')}</div>}
      {list.map((n) => (
        <div className="note pnote-card" key={n.id} onMouseEnter={() => setActiveNote(n.id)} onMouseLeave={() => setActiveNote(null)}>
          <textarea
            value={n.text}
            dir="auto"
            rows={2}
            data-note={n.id}
            placeholder={tx('מה רצית לזכור?')}
            aria-label={tx('טקסט ההערה')}
            onFocus={() => setActiveNote(n.id)}
            onBlur={() => setActiveNote(null)}
            onChange={(e) => updateNote(n.id, e.target.value)}
          />
          <small>
            {n.anchor ? (
              <button className="linkbtn" title={tx('מעבר למילים בטקסט')} onClick={() => go(n)}>
                {tx('על "{0}"', firstWords(n.anchor.quote, 5, 36))}
              </button>
            ) : (
              tx('כללי לפרק')
            )}{' '}
            · {when(n.at)}
            <button className="ib icon" title={tx('מחיקת ההערה')} aria-label={tx('מחיקת ההערה')} onClick={() => removeNote(n.id)}>
              <Icon name="trash" />
            </button>
          </small>
        </div>
      ))}
    </div>
  )
}

/**
 * Feature 69: the comments of a Word file a beta reader sent back, placed in the book as it is now.
 * Shows what was found where, then adds them as private notes.
 */
function ImportCommentsDialog(ctx: DraftsContext & { file: { fileName: string; comments: WordComment[] }; onClose: () => void }) {
  const { book, chapter, file, onClose } = ctx
  const [scope, setScope] = useState<'book' | 'chapter'>('book')
  const [texts, setTexts] = useState<Record<string, string[]> | null>(null)
  const [busy, setBusy] = useState(false)
  const notesNow = useNotes()
  useEffect(() => {
    let alive = true
    void (async () => {
      await flushAll()
      const r = await api.proofTexts(book.path)
      if (!alive) return
      if (!r.ok || !r.value) {
        ctx.show(r.error ?? tx('לא ניתן לקרוא את הפרקים'), true)
        return onClose()
      }
      setTexts(Object.fromEntries(Object.entries(r.value).map(([id, ps]) => [id, ps.map((p) => p.text)])))
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const chapters = useMemo(() => (texts ? book.chapters.filter((c) => scope === 'book' || c.id === chapter.id).map((c) => ({ id: c.id, paras: texts[c.id] ?? [] })) : []), [texts, scope, book.chapters, chapter.id])
  const placed = useMemo(() => file.comments.map((c) => ({ c, p: placeComment(c, chapters) })), [file.comments, chapters])
  const title = (id: string | null) => book.chapters.find((c) => c.id === (id ?? chapter.id))?.title ?? ''
  const nExact = placed.filter((x) => x.p.how === 'exact').length
  const nNear = placed.filter((x) => x.p.how === 'near').length
  const nNone = placed.length - nExact - nNear

  const run = () => {
    if (!texts) return
    setBusy(true)
    const existing = new Set(notesNow.list.map((n) => `${n.chapterId}|${n.text}`))
    const list: PrivateNote[] = []
    for (const { c, p } of placed) {
      const chapterId = p.chapterId ?? chapter.id
      const text = commentNoteText(c, p.how)
      if (existing.has(`${chapterId}|${text}`)) continue
      const para = p.chapterId ? texts[p.chapterId]?.[p.para] : undefined
      const anchor = para !== undefined && p.to > p.from ? anchorFor(editorsFor(book.path, chapterId)[0], para, p.from, p.to) : undefined
      const at = c.date ? Date.parse(c.date) : NaN
      list.push({ id: crypto.randomUUID(), chapterId, text, at: Number.isFinite(at) ? at : Date.now(), ...(anchor ? { anchor } : {}) })
    }
    addNotes(list)
    setBusy(false)
    const skipped = placed.length - list.length
    ctx.show(tx('נוספו {0} הערות פרטיות מ־"{1}"{2}', list.length, file.fileName, skipped ? tx(' ({0} כבר היו)', skipped) : ''))
    onClose()
  }

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide" role="dialog" aria-label={tx('ייבוא הערות מ־Word')} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <h2>{tx('הערות מ־"{0}"', file.fileName)}</h2>
        <div className="chips-row">
          <button className="fchip" aria-pressed={scope === 'book'} onClick={() => setScope('book')}>
            {tx('המקום נמצא בכל הספר (כתב יד שלם)')}
          </button>
          <button className="fchip" aria-pressed={scope === 'chapter'} onClick={() => setScope('chapter')}>
            {tx('רק בפרק "{0}"', chapter.title)}
          </button>
        </div>
        {!texts ? (
          <p>{tx('קורא את הפרקים…')}</p>
        ) : (
          <>
            <p>
              {tx('{0} הערות: {1} נמצאו במקומן, {2} במקום קרוב (הטקסט השתנה), {3} לא נמצאו ויהיו הערות כלליות לפרק "{4}".', placed.length, nExact, nNear, nNone, chapter.title)}
            </p>
            <div className="wc-list">
              {placed.map(({ c, p }, i) => (
                <div key={i} className={`wc-item ${p.how}`}>
                  <small>
                    {p.how === 'exact' ? tx('נמצא') : p.how === 'near' ? tx('קרוב') : tx('לא נמצא')} · {title(p.chapterId)}
                    {c.author ? ` · ${c.author}` : ''}
                  </small>
                  {c.quote && <q dir="auto">{firstWords(c.quote, 12, 90)}</q>}
                  <span dir="auto">{c.text}</span>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="actions">
          <button className="btn" disabled={!texts || busy} onClick={run}>
            {tx('ייבוא {0} הערות', placed.length)}
          </button>
          <button className="btn ghost" onClick={onClose}>
            {tx('ביטול')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Alternative drafts of the chapter or of one of its scenes (feature 35) */
export function AltsSection(ctx: DraftsContext) {
  const { book, chapter } = ctx
  const list = (book.alts ?? []).filter((a) => a.chapterId === chapter.id)
  const [naming, setNaming] = useState<{ scene: boolean; name: string } | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [confirm, setConfirm] = useState<AltDraft | null>(null)

  const sceneNow = () => {
    const ed = editorOf(book.path, chapter.id, ctx.editor)
    if (!ed) return null
    const sc = scenesIn(ed.state.doc)
    if (sc.length < 2) return null
    const i = sceneAt(sc, ed.state.selection.head)
    return { index: i, label: sc[i].label }
  }
  const scene = sceneNow()

  const create = async (name: string, ofScene: boolean) => {
    await flushAll()
    const cur = await currentDoc(book.path, chapter.id, ctx.editor)
    if (!cur) return ctx.show(tx('לא הצלחתי לקרוא את הפרק'), true)
    let doc = cur
    let sc: AltDraft['scene'] | undefined
    if (ofScene) {
      const s = sceneNow()
      const range = s && sceneRange(paragraphsOf(cur), s.index)
      if (!s || !range) return ctx.show(tx('לא מצאתי את הסצנה'), true)
      doc = { type: 'doc', content: (cur.content ?? []).slice(range.start, range.end) }
      sc = s
    }
    const r = await api.createAlt(book.path, chapter.id, name, doc, sc)
    if (!r.ok || !r.value) return ctx.show(r.error ?? tx('לא הצלחתי ליצור טיוטה חלופית'), true)
    setNaming(null)
    ctx.onBook(r.value.book)
    ctx.onOpenAlt(r.value.altId)
  }

  /** The alternative's text, and the text it would replace (the whole chapter or its scene) */
  const texts = async (a: AltDraft) => {
    await flushAll()
    const [alt, cur] = await Promise.all([api.loadAlt(book.path, a.id), currentDoc(book.path, chapter.id, ctx.editor)])
    if (!alt.ok || !alt.value || !cur) {
      ctx.show(alt.error ?? tx('לא הצלחתי לקרוא את הטיוטה'), true)
      return null
    }
    const range = a.scene ? sceneRange(paragraphsOf(cur), a.scene.index) : null
    if (a.scene && !range) {
      ctx.show(tx('בפרק כבר אין סצנה מספר {0}. אפשר לפתוח את הטיוטה ולהעתיק ממנה.', a.scene.index + 1), true)
      return null
    }
    const main = range ? (cur.content ?? []).slice(range.start, range.end) : (cur.content ?? [])
    return { alt: alt.value.doc, main, range: range ?? undefined }
  }

  const compare = async (a: AltDraft) => {
    const t = await texts(a)
    if (!t) return
    ctx.onCompare({
      title: tx('{0} מול {1}', a.name, a.scene ? tx('הסצנה בפרק') : tx('הפרק')),
      oldLabel: a.scene ? tx('רק בסצנה שבפרק') : tx('רק בפרק'),
      newLabel: tx('רק בטיוטה "{0}"', a.name),
      oldParas: paragraphsOf(t.main),
      newParas: paragraphsOf(t.alt),
      action: { label: tx('בחירת הטיוטה הזו'), run: () => setConfirm(a) }
    })
  }

  const choose = async (a: AltDraft) => {
    setConfirm(null)
    const t = await texts(a)
    if (!t) return
    await api.takeVersion(book.path, chapter.id, '', tx('לפני בחירת "{0}"', a.name))
    const err = await replaceText(book.path, chapter.id, ctx.editor, t.alt.content ?? [], t.range)
    if (err) return ctx.show(err, true)
    ctx.show(tx('"{0}" נכנסה לפרק. הנוסח הקודם נשמר בגרסאות, והטיוטה החלופית עדיין כאן אם תרצה לחזור אליה.', a.name))
  }

  const rename = async () => {
    if (!renaming) return
    const r = await api.renameAlt(book.path, renaming.id, renaming.name)
    setRenaming(null)
    if (r.ok && r.value) ctx.onBook(r.value)
  }

  const remove = async (a: AltDraft) => {
    await flushAll()
    const r = await api.deleteAlt(book.path, a.id)
    if (!r.ok || !r.value) return ctx.show(r.error ?? tx('לא הצלחתי למחוק'), true)
    ctx.onBook(r.value)
    ctx.show(tx('הטיוטה "{0}" הועברה לסל המחזור', a.name))
  }

  const defaultName = (ofScene: boolean) => (ofScene ? tx('סצנה {0}, נוסח {1}', (scene?.index ?? 0) + 1, list.filter((a) => a.scene?.index === scene?.index).length + 2) : tx('נוסח {0}', list.filter((a) => !a.scene).length + 2))

  return (
    <div className="isec">
      <h3>{tx('טיוטות חלופיות')}</h3>
      {list.length === 0 && !naming && <div className="lp-note">{tx('נוסח נוסף של הפרק או של סצנה, שנכתב לצד המקורי. אחר כך משווים ובוחרים.')}</div>}
      {list.map((a) =>
        renaming?.id === a.id ? (
          <form
            key={a.id}
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault()
              void rename()
            }}
          >
            <input autoFocus value={renaming.name} dir="auto" aria-label={tx('שם הטיוטה')} onChange={(e) => setRenaming({ id: a.id, name: e.target.value })} onBlur={() => void rename()} onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)} />
          </form>
        ) : (
          <div className="vrow alt" key={a.id}>
            <span className="when">
              <button className="linkbtn" title={tx('פתיחה בחלון ליד הפרק')} onClick={() => ctx.onOpenAlt(a.id)}>
                {a.name}
              </button>
              <small>{a.scene ? tx('סצנה {0}: {1}', a.scene.index + 1, a.scene.label) : tx('כל הפרק')}</small>
            </span>
            <button className="ib" title={tx('מה שונה בין הטיוטה לבין הפרק')} onClick={() => void compare(a)}>
              {tx('השוואה')}
            </button>
            <button className="ib" title={a.scene ? tx('הטיוטה תחליף את הסצנה בפרק') : tx('הטיוטה תחליף את הטקסט של הפרק')} onClick={() => setConfirm(a)}>
              {tx('בחירה')}
            </button>
            <button className="ib icon" title={tx('שינוי שם')} aria-label={tx('שינוי שם הטיוטה')} onClick={() => setRenaming({ id: a.id, name: a.name })}>
              <Icon name="rename" />
            </button>
            <button className="ib icon" title={tx('מחיקה (לסל המחזור)')} aria-label={tx('מחיקת הטיוטה')} onClick={() => void remove(a)}>
              <Icon name="trash" />
            </button>
          </div>
        )
      )}
      {naming ? (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault()
            void create(naming.name.trim() || defaultName(naming.scene), naming.scene)
          }}
        >
          <input autoFocus value={naming.name} dir="auto" placeholder={defaultName(naming.scene)} aria-label={tx('שם הטיוטה')} onChange={(e) => setNaming({ ...naming, name: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && setNaming(null)} />
          <button className="btn">{tx('יצירה')}</button>
        </form>
      ) : (
        <div className="row-btns">
          <button className="btn ghost" title={tx('עותק של הפרק כמו שהוא עכשיו, לכתוב בו נוסח אחר')} onClick={() => setNaming({ scene: false, name: '' })}>
            <Icon name="alt" /> {tx('לפרק')}
          </button>
          {scene && (
            <button className="btn ghost" title={tx('עותק של הסצנה שהסמן נמצא בה: {0}', scene.label)} onClick={() => setNaming({ scene: true, name: '' })}>
              <Icon name="alt" /> {tx('לסצנה {0}', scene.index + 1)}
            </button>
          )}
        </div>
      )}
      {confirm && (
        <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && setConfirm(null)}>
          <div className="dialog" role="dialog" aria-label={tx('בחירת טיוטה')} onKeyDown={(e) => e.key === 'Escape' && setConfirm(null)}>
            <h2>{tx('להכניס את "{0}" לפרק?', confirm.name)}</h2>
            <p>
              {tx('{0}הנוסח של עכשיו יישמר קודם בגרסאות, כך שאפשר לחזור אליו.', confirm.scene
                ? tx('הטיוטה תחליף את סצנה {0} בפרק "{1}". ', confirm.scene.index + 1, chapter.title)
                : tx('הטיוטה תחליף את כל הטקסט של "{0}". ', chapter.title))}
            </p>
            <div className="actions">
              <button className="btn" autoFocus onClick={() => void choose(confirm)}>
                {tx('כן, להכניס')}
              </button>
              <button className="btn ghost" onClick={() => setConfirm(null)}>
                {tx('ביטול')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The drawer panel (feature 27)
// ---------------------------------------------------------------------------

export function DrawerPanel({ book, editor, onClose, show }: { book: Book; editor: Editor | null; onClose: () => void; show: (t: string, e?: boolean) => void }) {
  const { items, auto, bookPath } = useDrawer()
  const [q, setQ] = useState('')
  const list = bookPath === book.path ? items.filter((x) => !q.trim() || x.text.includes(q.trim())) : []
  const canInsert = !!editor && !editor.isDestroyed && editor.isEditable
  const put = (it: DrawerItem) => {
    if (!editor || !insertFromDrawer(editor, it)) return show(tx('כדי להחזיר טקסט, קודם לוחצים במקום בפרק שאליו הוא צריך לחזור'), true)
    show(tx('הטקסט חזר לפרק. הוא נשאר גם במגירה.'))
  }
  const copy = async (it: DrawerItem) => {
    try {
      await navigator.clipboard.writeText(it.text)
      show(tx('הטקסט הועתק'))
    } catch {
      show(tx('לא הצלחתי להעתיק'), true)
    }
  }
  const how = (it: DrawerItem) => (it.how === 'cut' ? tx('נחתך') : it.how === 'manual' ? tx('הועבר למגירה') : tx('נמחק'))
  return (
    <aside className="findpanel drawerpanel" aria-label={tx('מגירה')} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <div className="fp-head">
        <h3>{tx('מגירה')}</h3>
        <button className="ib icon" title={tx('סגירה (Esc)')} aria-label={tx('סגירת המגירה')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="lp-note">{tx('טקסט שנחתך או נמחק מהספר נשמר כאן, ואפשר להחזיר אותו למקום שבו הסמן נמצא. להעברה ידנית: מסמנים ולוחצים Ctrl+Shift+M.')}</div>
      <label className="chk">
        <input type="checkbox" checked={auto} onChange={(e) => setDrawerAuto(e.target.checked)} /> {tx('לשמור כאן אוטומטית כל טקסט שנחתך (Ctrl+X), או מחיקה של 4 מילים ומעלה')}
      </label>
      {items.length > 4 && (
        <div className="fp-field">
          <Icon name="search" />
          <input value={q} dir="auto" placeholder={tx('חיפוש במגירה')} aria-label={tx('חיפוש במגירה')} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      <div className="dw-list">
        {list.length === 0 && <div className="lp-note">{q ? tx('לא נמצא') : tx('המגירה ריקה.')}</div>}
        {list.map((it) => (
          <div className="dw-item" key={it.id}>
            <div className="dw-text" dir="auto">
              {it.text}
            </div>
            <small>
              {tx('{0} מ"{1}" · {2}', how(it), it.chapterTitle || tx('פרק'), when(it.at))}
            </small>
            <div className="dw-actions">
              <button className="ib" disabled={!canInsert} title={canInsert ? tx('להכניס את הטקסט במקום שבו הסמן נמצא') : tx('קודם לוחצים במקום בפרק')} onMouseDown={(e) => e.preventDefault()} onClick={() => put(it)}>
                {tx('החזרה לטקסט')}
              </button>
              <button className="ib" title={tx('העתקה, כדי להדביק במקום אחר')} onClick={() => void copy(it)}>
                {tx('העתקה')}
              </button>
              <button className="ib icon" title={tx('מחיקה מהמגירה')} aria-label={tx('מחיקה מהמגירה')} onClick={() => void removeFromDrawer([it.id])}>
                <Icon name="trash" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </aside>
  )
}
