// Feature 75: the original and the translation in a table, paragraph against paragraph, for
// proofreading the translation. The translation is edited right in the table (and saved in the
// chapter, through its open editor). Each row can show the paragraph as it looks in the PDF, so a
// paragraph the extraction got wrong is seen at once and fixed: two paragraphs joined, or one split.
// The fixes are kept with the chapter's original and count everywhere the original is used.

import { tx } from '@shared/i18n'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChapterEditor } from './ChapterEditor'
import type { Editor } from '@tiptap/react'
import type { Node as PMDoc, Node as PMNode } from '@tiptap/pm/model'
import type { Book, Chapter } from '@shared/types'
import { chapterRange, countsAsParagraph, fixStructure, sameRef, sourceFixes, type ChapterSource, type SourcePara, type SourceStructure } from '@shared/translation'
import { bilingualRows, textChange, type BiRow } from '@shared/bilingual'
import { guessDir } from '@shared/docx'
import { api } from '../api'
import { editorsFor, useEditorsVersion } from '../nav'
import { loadPdf, pdfParagraphs, showInPdf, type LoadedPdf } from '../translate'
import { Icon } from './Icons'

interface Props {
  book: Book
  /** The chapter in focus (the table follows it, like the PDF pane) */
  chapter: Chapter | null
  onBook: (b: Book) => void
  onError: (msg: string) => void
  onNotice: (msg: string) => void
  /** Shows the PDF in this pane instead */
  onPdf: () => void
  /** The chapter is open in a pane of its own; when it isn't, the table opens it out of sight to edit it */
  shown?: boolean
}

const IMG_KEY = 'hakirchia.biImages'
type Filter = 'all' | 'bad' | 'un'

/** The chapter's paragraphs that count (the title is not in the editor): node and position */
function countedNodes(doc: PMDoc): { node: PMNode; pos: number }[] {
  const out: { node: PMNode; pos: number }[] = []
  doc.forEach((node, offset) => {
    if (countsAsParagraph(node.textContent)) out.push({ node, pos: offset })
  })
  return out
}

/** Editor position of every character of a text block's text (and of its end) */
function charPositions(node: PMNode, pos: number): number[] {
  const at: number[] = []
  node.forEach((child, off) => {
    if (child.isText && child.text) for (let i = 0; i < child.text.length; i++) at.push(pos + 1 + off + i)
  })
  at.push(pos + 1 + node.content.size)
  return at
}

/** Puts the text typed in the table into the chapter: only the part that changed, so the formatting around it stays */
function applyToEditor(editor: Editor, k: number, text: string): boolean {
  if (editor.isDestroyed) return false
  const { state } = editor
  const nodes = countedNodes(state.doc)
  const clean = text.replace(/\n+/g, ' ')
  if (k - 1 < nodes.length) {
    const { node, pos } = nodes[k - 1]
    if (!node.isTextblock) return false
    const ch = textChange(node.textContent, clean)
    if (!ch) return true
    const at = charPositions(node, pos)
    const from = at[Math.min(ch.from, at.length - 1)]
    const to = at[Math.min(ch.to, at.length - 1)]
    const tr = ch.insert ? state.tr.insertText(ch.insert, from, to) : state.tr.delete(from, to)
    editor.view.dispatch(tr)
    return true
  }
  // a new paragraph at the end of the chapter (into an empty last paragraph, if there is one)
  if (!clean.trim()) return true
  const last = state.doc.lastChild
  const schema = state.schema
  if (last && last.type.name === 'paragraph' && !last.textContent.trim() && last.childCount === 0) {
    editor.view.dispatch(state.tr.insertText(clean, state.doc.content.size - 1))
  } else {
    editor.view.dispatch(state.tr.insert(state.doc.content.size, schema.nodes.paragraph.create(null, schema.text(clean))))
  }
  return true
}

/** Where the caret is inside an element's text (null: not inside it) */
function caretIn(el: HTMLElement | null): number | null {
  const sel = window.getSelection()
  if (!el || !sel || !sel.rangeCount || !el.contains(sel.focusNode)) return null
  const r = document.createRange()
  r.setStart(el, 0)
  r.setEnd(sel.focusNode!, sel.focusOffset)
  return r.toString().length
}

export function BilingualPane({ book, chapter: followed, shown, onBook, onError, onNotice, onPdf }: Props) {
  // another translated chapter can be chosen right here (no chapter pane is needed)
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => setPicked(null), [followed?.id])
  const chapter = (picked ? book.chapters.find((c) => c.id === picked) : undefined) ?? followed
  const src = chapter ? book.sources?.[chapter.id] : undefined
  const translated = book.chapters.filter((c) => book.sources?.[c.id])
  const picker =
    translated.length > 0 ? (
      <select className="ppick" aria-label={tx('הפרק שבטבלה')} title={tx('הפרק שבטבלה')} value={chapter?.id ?? ''} onChange={(e) => setPicked(e.target.value)}>
        {!chapter && <option value="">{tx('בחירת פרק')}</option>}
        {chapter && !src && <option value={chapter.id}>{chapter.title}</option>}
        {translated.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </select>
    ) : null
  const inPane = !!chapter && (shown ?? false) && chapter.id === followed?.id
  if (!chapter || !src) {
    return (
      <div className="bipane">
        <div className="pdf-empty">
          <Icon name="table" size={28} />
          <p>{!chapter ? tx('הטבלה הדו-לשונית מציגה את הפרק שבחלון הפעיל מול המקור שלו. פתחו פרק באחד החלונות.') : tx('לפרק "{0}" עוד אין מקור. בוחרים את קובץ המקור ומסמנים איפה הפרק מתחיל, בחלון המקור (PDF).', chapter.title)}</p>
          {picker}
          <button className="btn" onClick={onPdf}>
            <Icon name="pdf" />
            {tx('לחלון המקור')}
          </button>
        </div>
      </div>
    )
  }
  return (
    <>
      <BilingualTable key={`${book.path}|${src.pdf}`} book={book} chapter={chapter} src={src} picker={picker} onBook={onBook} onError={onError} onNotice={onNotice} onPdf={onPdf} />
      {!inPane && (
        <div className="bi-hidden" aria-hidden="true">
          <ChapterEditor key={`${book.path}|${chapter.id}|bi`} book={book} chapter={chapter} activateOn="focus" autoFocus={false} onEditor={() => {}} onWords={() => {}} onSaveState={() => {}} onError={onError} onRename={() => {}} />
        </div>
      )}
    </>
  )
}

function BilingualTable({ book, chapter, src, picker, onBook, onError, onNotice, onPdf }: Omit<Props, 'chapter'> & { chapter: Chapter; src: ChapterSource; picker: ReactNode }) {
  const [raw, setRaw] = useState<SourceStructure | null>(null)
  const [pdf, setPdf] = useState<LoadedPdf | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [sel, setSel] = useState<number | null>(null)
  const [allImg, setAllImg] = useState(() => {
    try {
      return localStorage.getItem(IMG_KEY) === '1'
    } catch {
      return false
    }
  })
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const srcEls = useRef(new Map<number, HTMLElement>())

  useEffect(() => {
    let alive = true
    pdfParagraphs(book.path, src.pdf).then(
      (st) => alive && setRaw(st),
      (e) => alive && setFailed(e instanceof Error ? e.message : String(e))
    )
    loadPdf(book.path, src.pdf).then(
      (p) => alive && setPdf(p),
      () => {}
    )
    return () => {
      alive = false
    }
  }, [book.path, src.pdf])

  const fixKey = JSON.stringify(sourceFixes(book.sources, src.pdf))
  const structure = useMemo(() => (raw ? fixStructure(raw, JSON.parse(fixKey)) : null), [raw, fixKey])
  const [from, to] = useMemo(() => (structure ? chapterRange(structure.paras, src) : [0, -1]), [structure, src])
  const paras: SourcePara[] = useMemo(() => (structure ? structure.paras.slice(from, to + 1) : []), [structure, from, to])

  // the chapter's paragraphs, live from its open editor
  useEditorsVersion()
  const editor = editorsFor(book.path, chapter.id)[0] as Editor | undefined
  const [docVersion, setDocVersion] = useState(0)
  useEffect(() => {
    if (!editor) return
    const on = () => setDocVersion((v) => v + 1)
    editor.on('update', on)
    return () => {
      editor.off('update', on)
    }
  }, [editor])
  const trTexts = useMemo(() => {
    if (!editor || editor.isDestroyed) return null
    return [chapter.title, ...countedNodes(editor.state.doc).map(({ node }) => node.textContent.replace(/\s+/g, ' ').trim())]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, docVersion, chapter.title])
  const editable = useMemo(() => {
    if (!editor || editor.isDestroyed) return [] as boolean[]
    return [false, ...countedNodes(editor.state.doc).map(({ node }) => node.isTextblock)]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, docVersion])

  const rows = useMemo(() => (trTexts && structure ? bilingualRows(trTexts, paras.map((p) => p.text)) : []), [trTexts, paras, structure])
  const firstUn = rows.find((r) => r.kind === 'un')?.k ?? -1
  const nBad = rows.filter((r) => r.kind === 'bad').length
  const nUn = rows.filter((r) => r.kind === 'un').length
  const done = Math.min(trTexts?.length ?? 0, paras.length)
  const shown = rows.filter((r) => filter === 'all' || r.kind === filter)

  // ---- typing in the table --------------------------------------------------------------------
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const commit = (k: number, text: string) => {
    const t = timers.current.get(k)
    if (t) clearTimeout(t)
    timers.current.delete(k)
    if (!editor || !applyToEditor(editor, k, text)) onError(tx('לא הצלחתי לעדכן את הפרק. פתחו אותו בחלון ונסו שוב.'))
  }
  const type = (k: number, text: string) => {
    setDrafts((d) => ({ ...d, [k]: text }))
    const t = timers.current.get(k)
    if (t) clearTimeout(t)
    timers.current.set(
      k,
      setTimeout(() => commit(k, text), 600)
    )
  }
  const leave = (k: number) => {
    const text = drafts[k]
    if (text !== undefined && timers.current.has(k)) commit(k, text)
    setDrafts((d) => {
      const n = { ...d }
      delete n[k]
      return n
    })
  }
  useEffect(() => () => timers.current.forEach((t) => clearTimeout(t)), [])

  // ---- fixing the original's paragraphs (kept with this chapter's original) -----------------
  const saveSrc = async (next: ChapterSource, notice: string) => {
    const r = await api.setSource(book.path, chapter.id, next)
    if (!r.ok || !r.value) return onError(r.error ?? tx('השמירה נכשלה'))
    onBook(r.value)
    onNotice(notice)
  }
  /** A place in a (possibly split) paragraph as a place in the original's paragraph */
  const rawSplit = (p: SourcePara, offset: number) => {
    const base = p.splitAt?.at ?? 0
    const whole = raw?.paras.find((q) => q.ref.page === p.ref.page && q.ref.para === p.ref.para)
    if (!whole) return null
    const rest = whole.text.slice(base)
    const lead = rest.length - rest.trimStart().length
    let at = base + lead + offset
    // at the start of a word
    while (at < whole.text.length && /\S/.test(whole.text[at - 1] ?? '') && /\S/.test(whole.text[at])) at++
    if (at <= 0 || at >= whole.text.length) return null
    return { ref: { page: p.ref.page, para: p.ref.para }, at }
  }
  const split = (p: SourcePara, offset: number) => {
    if (p.joined?.length) return onNotice(tx('את הפסקה הזו חיברתם קודם. מבטלים את החיבור ואז מפצלים.'))
    const s = offset > 0 ? rawSplit(p, offset) : null
    if (!s) return onNotice(tx('שמים את הסמן במקום בטקסט המקור שבו מתחילה הפסקה החדשה'))
    void saveSrc({ ...src, splits: [...(src.splits ?? []), s] }, tx('הפסקה פוצלה. מכאן והלאה השורות מסתדרות מחדש, וגם הסנכרון וההתקדמות משתמשים בפיצול.'))
  }
  const join = (p: SourcePara) => void saveSrc({ ...src, joins: [...(src.joins ?? []).filter((j) => !sameRef(j, p.ref)), p.ref] }, tx('הפסקה חוברה לזו שאחריה.'))
  const unjoin = (p: SourcePara) => {
    const mine = (src.joins ?? []).filter((j) => !p.joined?.some((x) => sameRef(x, j)))
    if (mine.length === (src.joins ?? []).length) return onNotice(tx('החיבור הזה נשמר בפרק אחר שמתורגם מאותו מקור. מבטלים אותו מהטבלה של הפרק ההוא.'))
    void saveSrc({ ...src, joins: mine }, tx('החיבור בוטל.'))
  }
  const unsplit = (p: SourcePara) => {
    const s = p.splitAt
    if (!s) return
    const mine = (src.splits ?? []).filter((x) => !(sameRef(x.ref, s.ref) && x.at === s.at))
    if (mine.length === (src.splits ?? []).length) return onNotice(tx('הפיצול הזה נשמר בפרק אחר שמתורגם מאותו מקור. מבטלים אותו מהטבלה של הפרק ההוא.'))
    void saveSrc({ ...src, splits: mine }, tx('הפיצול בוטל.'))
  }
  const jump = (p: SourcePara) => {
    if (!showInPdf(p.ref)) onPdf()
  }

  const toggleImg = () => {
    const v = !allImg
    setAllImg(v)
    try {
      localStorage.setItem(IMG_KEY, v ? '1' : '0')
    } catch {
      /* not kept */
    }
  }

  const chip = (id: Filter, label: string) => (
    <button key={id} className="fchip" aria-pressed={filter === id} onClick={() => setFilter(id)}>
      {label}
    </button>
  )

  return (
    <div className="bipane">
      <div className="pdf-bar">
        <strong className="bi-title">{tx('מקור ותרגום, פסקה מול פסקה')}</strong>
        {picker}
        {structure && trTexts && <small className="pstat">{tx('{0} מתוך {1} פסקאות מתורגמות', done, paras.length)}</small>}
        <span className="grow" />
        <div className="bi-chips" role="group" aria-label={tx('סינון שורות')}>
          {chip('all', tx('הכול'))}
          {chip('bad', tx('חשודות ({0})', nBad))}
          {chip('un', tx('לא מתורגמות ({0})', nUn))}
        </div>
        <button className="fchip" aria-pressed={allImg} title={tx('התמונה של כל פסקה כפי שהיא נראית ב־PDF')} onClick={toggleImg}>
          {tx('תמונה מה־PDF בכל שורה')}
        </button>
        <button className="ib" title={tx('חזרה לחלון המקור (PDF)')} onClick={onPdf}>
          <Icon name="pdf" />
          <span className="lbl2">PDF</span>
        </button>
      </div>
      {failed ? (
        <div className="pdf-empty">
          <p>{tx('לא ניתן לפתוח את קובץ המקור: {0}', failed)}</p>
        </div>
      ) : !structure ? (
        <div className="pdf-empty">
          <p>{tx('קורא את הפסקאות…')}</p>
        </div>
      ) : !trTexts ? (
        <div className="pdf-empty">
          <p>{tx('פתחו את הפרק "{0}" באחד החלונות, והטבלה תציג אותו מול המקור.', chapter.title)}</p>
        </div>
      ) : (
        <div className="bi-scroll">
          <div className="bi-grid bi-head" aria-hidden="true">
            <span>#</span>
            <span>{tx('התרגום (נערך כאן, נשמר בפרק)')}</span>
            <span>{tx('המקור, כפי שחולץ מה־PDF')}</span>
          </div>
          {shown.length === 0 && <div className="bi-none">{filter === 'bad' ? tx('אין שורות חשודות בפרק.') : tx('כל הפסקאות של הפרק מתורגמות.')}</div>}
          {shown.map((r) => (
            <Row
              key={r.k}
              row={r}
              para={r.src !== null ? paras[r.src] : null}
              pdf={pdf}
              selected={sel === r.k}
              showImg={allImg || sel === r.k}
              editable={r.k > 0 && (r.tr === null ? r.k === firstUn : !!editable[r.k])}
              draft={drafts[r.k]}
              last={r.src === paras.length - 1}
              onPick={() => setSel(sel === r.k ? null : r.k)}
              onType={(t) => type(r.k, t)}
              onLeave={() => leave(r.k)}
              srcRef={(el) => (el ? srcEls.current.set(r.k, el) : srcEls.current.delete(r.k))}
              onSplit={(p, at) => split(p, at ?? caretIn(srcEls.current.get(r.k) ?? null) ?? -1)}
              onJoin={join}
              onUnjoin={unjoin}
              onUnsplit={unsplit}
              onJump={jump}
            />
          ))}
          <div className="bi-foot">{tx('לחיצה על מספר השורה בוחרת אותה ומראה את התמונה מה־PDF ואת כלי התיקון.')}</div>
        </div>
      )}
    </div>
  )
}

interface RowProps {
  row: BiRow
  para: SourcePara | null
  pdf: LoadedPdf | null
  selected: boolean
  showImg: boolean
  editable: boolean
  draft: string | undefined
  last: boolean
  onPick: () => void
  onType: (t: string) => void
  onLeave: () => void
  srcRef: (el: HTMLElement | null) => void
  onSplit: (p: SourcePara, at?: number) => void
  onJoin: (p: SourcePara) => void
  onUnjoin: (p: SourcePara) => void
  onUnsplit: (p: SourcePara) => void
  onJump: (p: SourcePara) => void
}

function Row({ row, para, pdf, selected, showImg, editable, draft, last, onPick, onType, onLeave, srcRef, onSplit, onJoin, onUnjoin, onUnsplit, onJump }: RowProps) {
  const value = draft ?? row.tr ?? ''
  const box = useRef<HTMLTextAreaElement>(null)
  // the field grows with its text
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value, editable])
  const srcDir = para ? (guessDir(para.text) ?? 'ltr') : 'ltr'
  const suggested = para && row.splitAt !== undefined ? para.text.slice(0, row.splitAt).trim().split(/\s+/).slice(-4).join(' ') : ''
  return (
    <div className={`bi-grid bi-row${selected ? ' sel' : ''}${row.kind === 'bad' ? ' bad' : ''}`}>
      <button className="bi-n" aria-pressed={selected} aria-label={tx('בחירת שורה {0}', row.k + 1)} onClick={onPick}>
        {row.k + 1}
      </button>
      <div className="bi-tr">
        {row.k === 0 ? (
          <p className="bi-title-row" dir="auto">
            {row.tr}
          </p>
        ) : editable ? (
          <textarea
            ref={box}
            dir="auto"
            rows={1}
            value={value}
            placeholder={row.tr === null ? tx('עוד לא תורגמה · כותבים כאן, והפסקה נוספת לסוף הפרק') : undefined}
            aria-label={tx('התרגום של שורה {0}', row.k + 1)}
            onChange={(e) => onType(e.target.value)}
            onBlur={onLeave}
          />
        ) : row.tr === null ? (
          <p className="bi-un">{tx('עוד לא תורגמה')}</p>
        ) : (
          <p dir="auto" title={tx('את הפסקה הזו עורכים בפרק עצמו')}>
            {row.tr}
          </p>
        )}
        {row.flags.map((f, i) => (
          <div key={i} className="bi-flag">
            {f}
          </div>
        ))}
      </div>
      <div className="bi-src" dir={srcDir}>
        {para ? <p ref={srcRef}>{para.text}</p> : <p className="bi-un">{tx('אין במקור')}</p>}
      </div>
      {para && (showImg || selected) && (
        <div className="bi-extra">
          {showImg && pdf && <SourceCrop pdf={pdf} para={para} />}
          {selected && (
            <div className="bi-tools" dir="auto">
              {row.splitAt !== undefined && !para.joined?.length && (
                <button className="btn" onClick={() => onSplit(para, row.splitAt)}>
                  {tx('פיצול אחרי "{0}"', suggested)}
                </button>
              )}
              {para.joined?.length ? (
                <button className="btn ghost" onClick={() => onUnjoin(para)}>
                  {tx('ביטול החיבור')}
                </button>
              ) : (
                <button className="btn ghost" disabled={last} title={last ? tx('זו הפסקה האחרונה של הפרק במקור') : ''} onClick={() => onJoin(para)}>
                  {tx('חיבור לפסקה הבאה')}
                </button>
              )}
              <button className="btn ghost" title={tx('שמים את הסמן בטקסט המקור שלמעלה, במקום שבו מתחילה הפסקה החדשה')} onMouseDown={(e) => e.preventDefault()} onClick={() => onSplit(para)}>
                {tx('פיצול במקום הסמן')}
              </button>
              {para.splitAt && (
                <button className="btn ghost" onClick={() => onUnsplit(para)}>
                  {tx('ביטול הפיצול')}
                </button>
              )}
              <button className="btn ghost" onClick={() => onJump(para)}>
                {tx('קפיצה ל־PDF')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** The paragraph as it looks in the PDF, with a line or two around it, the paragraph itself marked */
function SourceCrop({ pdf, para }: { pdf: LoadedPdf; para: SourcePara }) {
  const pages = [...new Set(para.boxes.map((b) => b.page))]
  return (
    <div className="bi-crop">
      {pages.map((n) => (
        <CropPage key={n} pdf={pdf} page={n} boxes={para.boxes.filter((b) => b.page === n)} size={para.size ?? 11} />
      ))}
      <div className="bi-cap" dir="auto">
        {pages.length > 1 ? tx('תמונה מעמודים {0}–{1} של ה־PDF', pages[0], pages[pages.length - 1]) : tx('תמונה מעמוד {0} של ה־PDF', pages[0])}
      </div>
    </div>
  )
}

function CropPage({ pdf, page, boxes, size }: { pdf: LoadedPdf; page: number; boxes: SourcePara['boxes']; size: number }) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const [seen, setSeen] = useState(false)
  const pageSize = pdf.sizes[page - 1] ?? { w: 600, h: 800 }
  const ctx = size * 2.4
  const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x)) - 8)
  const x1 = Math.min(pageSize.w, Math.max(...boxes.map((b) => b.x + b.w)) + 8)
  const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - ctx)
  const y1 = Math.min(pageSize.h, Math.max(...boxes.map((b) => b.y + b.h)) + ctx)
  const scale = width ? Math.min(2.2, width / Math.max(1, x1 - x0)) : 0

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    const io = new IntersectionObserver((en) => en.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '300px 0px' })
    io.observe(el)
    return () => {
      ro.disconnect()
      io.disconnect()
    }
  }, [])

  useEffect(() => {
    const c = canvas.current
    if (!c || !seen || !scale) return
    let task: { cancel: () => void; promise: Promise<void> } | null = null
    let alive = true
    void (async () => {
      const p = await pdf.doc.getPage(page)
      if (!alive) return
      const ratio = window.devicePixelRatio || 1
      const vp = p.getViewport({ scale: scale * ratio })
      c.width = Math.max(1, Math.round((x1 - x0) * scale * ratio))
      c.height = Math.max(1, Math.round((y1 - y0) * scale * ratio))
      c.style.width = `${(x1 - x0) * scale}px`
      c.style.height = `${(y1 - y0) * scale}px`
      const g = c.getContext('2d')
      if (!g) return
      task = p.render({ canvas: c, canvasContext: g, viewport: vp, transform: [1, 0, 0, 1, -x0 * scale * ratio, -y0 * scale * ratio] }) as unknown as typeof task
      try {
        await task!.promise
      } catch {
        /* cancelled */
      }
    })()
    return () => {
      alive = false
      task?.cancel()
    }
  }, [seen, scale, page, x0, y0, x1, y1, pdf])

  return (
    <div className="bi-page" dir="ltr" ref={wrap}>
      <div className="bi-canvas" style={{ height: scale ? (y1 - y0) * scale : 60 }}>
        <canvas ref={canvas} />
        {scale > 0 &&
          boxes.map((b, i) => <i key={i} className="bi-mark" style={{ left: (b.x - x0) * scale - 3, top: (b.y - y0) * scale - 2, width: b.w * scale + 6, height: b.h * scale + 4 }} />)}
      </div>
    </div>
  )
}
