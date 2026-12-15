// The whole book as HTML (features 31, 16, 36): the front pages, the parts, the chapters and the
// back pages, in order. One builder for the reading view, the PDF and the ePub, so they all show the
// same book. The output is also valid XHTML (ePub needs that): every tag is closed and only the
// five XML entities are used.

import { isRtl, tx } from './i18n'
import type { OutlineNode, PMMark, PMNode } from './types'
import { isSceneBreak } from './scenes'
import { isIndented, guessDir } from './docx'
import { backPages, frontPages, MATTER_KINDS, matterLines, PAGE_SIZES, printedTitle, ELEMENTS, elStyle, isParaStyle, PARA_INDENT, PARA_STYLES, paraKey, type ElementKey, type BookInfo, type BookLayout, type MatterPage, type PublishSettings } from './publish'

export interface BookChapterData {
  id: string
  title: string
  doc: PMNode
  /** Feature 53: left out of the book */
  noExport?: boolean
}

export interface BookData {
  title: string
  chapters: BookChapterData[]
  outline: OutlineNode[]
  publish: PublishSettings
  /** Feature 48: the scene break image's address (a data: URL, or a file name inside the ePub); none = the sign */
  sceneImage?: string
  /** Round 20: each map page's picture (map id → data: URL or a file name inside the ePub); a map without one is left out */
  mapImages?: Record<string, string>
}

/** A chapter with no text at all (scene breaks do not count): a planned chapter, only a name and a synopsis so far (feature 66) */
export function isEmptyChapter(doc: PMNode | undefined): boolean {
  if (!doc) return false
  // scene breaks (* * *) laid out in advance are not text
  const has = (n: PMNode): boolean => (typeof n.text === 'string' && n.text.trim() !== '') || n.type === 'footnote' || (n.content ?? []).some(has)
  return !(doc.content ?? []).some((b) => has(b) && !(b.type === 'paragraph' && isSceneBreak(plain(b))))
}

/** Left out of the book: marked "not in export" (feature 53), or still empty (feature 66) */
export const leftOut = (c: { noExport?: boolean; doc?: PMNode }): boolean => !!c.noExport || isEmptyChapter(c.doc)

/**
 * The book's tree without the chapters marked "not in export" (feature 53) or still empty (feature
 * 66). A part whose chapters are all left out is left out too (an empty part stays: it was made empty on purpose).
 */
export function exportOutline(outline: OutlineNode[], chapters: (Pick<BookChapterData, 'id' | 'noExport'> & { doc?: PMNode })[]): OutlineNode[] {
  const out = new Set(chapters.filter(leftOut).map((c) => c.id))
  if (!out.size) return outline
  const res: OutlineNode[] = []
  for (const n of outline) {
    if (n.type === 'chapter') {
      if (!out.has(n.id)) res.push(n)
    } else {
      const children = n.children.filter((id) => !out.has(id))
      if (children.length || !n.children.length) res.push({ ...n, children })
    }
  }
  return res
}

export type Section =
  | { kind: 'matter'; id: string; page: MatterPage; html: string }
  | { kind: 'part'; id: string; title: string; html: string }
  | { kind: 'chapter'; id: string; title: string; html: string; partTitle?: string }

export interface TocEntry {
  /** The section it points to */
  id: string
  title: string
  /** 0 = part, or a chapter outside parts; 1 = a chapter inside a part */
  level: 0 | 1
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

export function esc(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** A CSS string literal ("…"), for running heads */
export function cssString(s: string): string {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\n\r]+/g, ' ') + '"'
}

const fontName = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v.trim()) return null
  return v.split(',')[0].trim().replace(/^["']|["']$/g, '') || null
}
const fontSize = (v: unknown): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const s = String(v).trim()
  const n = parseFloat(s)
  if (!isFinite(n) || n <= 0) return null
  return s.endsWith('px') ? `${n * 0.75}pt` : `${n}pt`
}

/** A run's size in points ("12pt", "16px", 12), or null */
const sizePt = (v: unknown): number | null => {
  const s = fontSize(v)
  return s ? parseFloat(s) : null
}

/**
 * The chapter as the book prints it: text imported from Word or Google Docs often carries a size
 * and a font on every run, which would hide the book's own size and font. The chapter's usual size
 * and font (the ones most of its text has) are dropped, so that text follows the layout, and other
 * sizes keep their proportion to it (a line written larger stays larger).
 */
export function fitToLayout(doc: PMNode, layout: Pick<BookLayout, 'fontSize'>): PMNode {
  const sizes = new Map<number, number>()
  const fonts = new Map<string, number>()
  const count = (n: PMNode, inHeading: boolean) => {
    if (n.type === 'text' && n.text && !inHeading) {
      const ts = n.marks?.find((m) => m.type === 'textStyle')
      const sz = sizePt(ts?.attrs?.fontSize) ?? 0
      const f = fontName(ts?.attrs?.fontFamily) ?? ''
      sizes.set(sz, (sizes.get(sz) ?? 0) + n.text.length)
      fonts.set(f, (fonts.get(f) ?? 0) + n.text.length)
    }
    for (const c of n.content ?? []) count(c, inHeading || n.type === 'heading')
  }
  count(doc, false)
  const top = <K,>(m: Map<K, number>): K | undefined => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  const base = top(sizes) ?? 0
  const baseFont = top(fonts) ?? ''
  if (!base && !baseFont) return doc
  const fix = (n: PMNode): PMNode => {
    if (n.type === 'text') {
      if (!n.marks?.some((m) => m.type === 'textStyle')) return n
      const marks: PMMark[] = []
      for (const m of n.marks) {
        if (m.type !== 'textStyle') {
          marks.push(m)
          continue
        }
        const f = fontName(m.attrs?.fontFamily)
        const sz = sizePt(m.attrs?.fontSize)
        const font = f && f !== baseFont ? m.attrs?.fontFamily : null
        let size: string | null = null
        if (sz) {
          if (!base) size = String(m.attrs?.fontSize)
          else if (Math.abs(sz / base - 1) > 0.04) size = `${Math.round(((layout.fontSize * sz) / base) * 2) / 2}pt`
        }
        if (font || size) marks.push({ ...m, attrs: { ...m.attrs, fontFamily: font ?? null, fontSize: size } })
      }
      return { ...n, marks: marks.length ? marks : undefined }
    }
    return n.content ? { ...n, content: n.content.map(fix) } : n
  }
  return fix(doc)
}

function wrapMarks(html: string, marks: PMMark[] | undefined): string {
  let out = html
  const style: string[] = []
  for (const m of marks ?? []) {
    if (m.type === 'bold') out = `<b>${out}</b>`
    else if (m.type === 'italic') out = `<i>${out}</i>`
    else if (m.type === 'underline') out = `<u>${out}</u>`
    else if (m.type === 'textStyle') {
      const f = fontName(m.attrs?.fontFamily)
      const s = fontSize(m.attrs?.fontSize)
      if (f) style.push(`font-family: '${f.replace(/'/g, '')}'`)
      if (s) style.push(`font-size: ${s}`)
    }
  }
  return style.length ? `<span style="${esc(style.join('; '))}">${out}</span>` : out
}

/** Footnotes of one chapter while it is being written out */
export interface NoteCollector {
  /** Prefix for the anchors, unique per chapter */
  prefix: string
  notes: string[]
  /**
   * 'end': numbered notes at the end of the chapter. 'page': each note goes to the bottom of the page
   * its mark is on (the reading view and the PDF place them after laying out the pages). 'epub': ePub pop-up notes.
   */
  mode: 'end' | 'page' | 'epub'
  /** Notes of the chapters before: numbering runs through the whole book */
  offset?: number
}

function noteRef(c: NoteCollector, text: string): string {
  c.notes.push(text)
  const n = (c.offset ?? 0) + c.notes.length
  const id = `${c.prefix}-n${c.notes.length}`
  if (c.mode === 'page') return `<sup class="fn" id="${id}-ref" data-fn="${n}" data-note="${esc(text)}">${n}</sup>`
  const extra = c.mode === 'epub' ? ' epub:type="noteref"' : ''
  return `<sup class="fn"><a href="#${id}" id="${id}-ref"${extra}>${n}</a></sup>`
}

export function inlineHtml(nodes: PMNode[] | undefined, notes: NoteCollector | null): string {
  let out = ''
  for (const n of nodes ?? []) {
    if (n.type === 'text' && n.text) out += wrapMarks(esc(n.text).replace(/\t/g, '<span class="tab">\t</span>'), n.marks)
    else if (n.type === 'hardBreak') out += '<br/>'
    else if (n.type === 'footnote' && notes) out += noteRef(notes, String(n.attrs?.text ?? ''))
    else if (n.content) out += inlineHtml(n.content, notes)
  }
  return out
}

const plain = (n: PMNode): string => (typeof n.text === 'string' ? n.text : (n.content ?? []).map(plain).join(''))

function alignStyle(node: PMNode): string {
  const a = node.attrs?.textAlign
  if (a === 'center' || a === 'justify') return ` style="text-align: ${a}"`
  if (a === 'left' || a === 'right') {
    // "right" in a right-to-left paragraph is its start; only the opposite side needs a style
    const dir = node.attrs?.dir === 'ltr' ? 'ltr' : 'rtl'
    if ((dir === 'rtl' && a === 'left') || (dir === 'ltr' && a === 'right')) return ` style="text-align: ${a}"`
  }
  return ''
}

/** The body of a chapter (without its title). Paragraph indents follow the editor's (and Word's) book rule. */
export function chapterBodyHtml(doc: PMNode, notes: NoteCollector | null, sceneImage?: string): string {
  const out: string[] = []
  let prev: PMNode | undefined
  for (const node of doc.content ?? []) {
    const dir = node.attrs?.dir === 'ltr' ? ' dir="ltr"' : ''
    if (node.type === 'paragraph') {
      const text = plain(node)
      const ps = isParaStyle(node.attrs?.pstyle) ? ` ps ps-${node.attrs!.pstyle}` : ''
      if (isSceneBreak(text)) out.push(sceneImage ? `<p class="scene scene-img"><img src="${esc(sceneImage)}" alt="${esc(text.trim())}"/></p>` : `<p class="scene"${dir}>${esc(text.trim())}</p>`)
      else if (!(node.content ?? []).length) out.push(ps ? `<p class="empty${ps}">&#160;</p>` : '<p class="empty">&#160;</p>')
      else out.push(`<p class="${isIndented(node, prev) && !isSceneBreak(prev ? plain(prev) : '') ? 'ind' : 'flush'}${ps}"${dir}${alignStyle(node)}>${inlineHtml(node.content, notes)}</p>`)
    } else if (node.type === 'heading') {
      const tag = Number(node.attrs?.level ?? 2) <= 2 ? 'h2' : 'h3'
      out.push(`<${tag}${dir}${alignStyle(node)}>${inlineHtml(node.content, notes)}</${tag}>`)
    } else if (node.content) {
      for (const c of node.content) if (c.type === 'paragraph' || c.type === 'heading') out.push(`<p class="flush">${inlineHtml(c.content, notes)}</p>`)
    }
    prev = node
  }
  return out.join('\n')
}

function notesHtml(c: NoteCollector): string {
  if (!c.notes.length || c.mode === 'page') return ''
  const first = (c.offset ?? 0) + 1
  if (c.mode === 'epub') {
    return c.notes
      .map((t, i) => {
        const id = `${c.prefix}-n${i + 1}`
        return `<aside epub:type="footnote" id="${id}" class="bk-note"><p><a href="#${id}-ref">${first + i}</a>. ${esc(t).replace(/\n/g, '<br/>')}</p></aside>`
      })
      .join('\n')
  }
  const items = c.notes.map((t, i) => `<li id="${c.prefix}-n${i + 1}">${esc(t).replace(/\n/g, '<br/>')}</li>`).join('')
  return tx('<div class="bk-notes"><div class="bk-notes-h">הערות</div><ol{0}>{1}</ol></div>', first > 1 ? ` start="${first}"` : '', items)
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

const dirOf = (t: string) => (guessDir(t) === 'ltr' ? ' dir="ltr"' : '')

export function titlePageHtml(bookTitle: string, info: BookInfo): string {
  const title = printedTitle(bookTitle, info)
  return [
    `<div class="bk-t"${dirOf(title)}>${esc(title)}</div>`,
    info.subtitle.trim() ? `<div class="bk-sub"${dirOf(info.subtitle)}>${esc(info.subtitle.trim())}</div>` : '',
    info.author.trim() ? `<div class="bk-author"${dirOf(info.author)}>${esc(info.author.trim())}</div>` : ''
  ].join('')
}

/** The table of contents. `pages` (section id → page number) fills in the numbers when they are known. */
export function tocHtml(entries: TocEntry[], pages?: Record<string, number>, links = true): string {
  const items = entries
    .map((e) => {
      const t = links ? `<a href="#sec-${e.id}">${esc(e.title)}</a>` : esc(e.title)
      const pg = pages?.[e.id]
      return `<li class="lvl${e.level}"><span class="t">${t}</span><span class="dots"></span><span class="pg" data-toc="${e.id}">${pg ? pg : ''}</span></li>`
    })
    .join('')
  return `<ol class="bk-toc-list">${items}</ol>`
}

export function matterHtml(page: MatterPage, title: string, info: BookInfo, toc: TocEntry[], pages?: Record<string, number>, mapImages?: Record<string, string>): string {
  if (page.kind === 'title') {
    const extra = page.text.trim() ? `<div class="bk-title-extra">${linesHtml(page.text)}</div>` : ''
    return titlePageHtml(title, info) + extra
  }
  const heading = page.heading.trim() ? `<h1 class="bk-m-title"${dirOf(page.heading)}>${esc(page.heading.trim())}</h1>` : ''
  if (page.kind === 'toc') return heading + tocHtml(toc, pages)
  if (page.kind === 'map') {
    const src = page.mapId ? mapImages?.[page.mapId] : undefined
    const caption = page.text.trim() ? `<figcaption>${linesHtml(page.text)}</figcaption>` : ''
    return heading + (src ? `<figure class="bk-map-fig"><img src="${esc(src)}" alt="${esc(page.heading.trim() || 'map')}"/>${caption}</figure>` : '')
  }
  return heading + `<div class="bk-m-text">${linesHtml(page.text)}</div>`
}

function linesHtml(text: string): string {
  return matterLines(text)
    .map((l) => (l.trim() ? `<p${dirOf(l)}>${esc(l)}</p>` : '<p class="empty">&#160;</p>'))
    .join('')
}

export function tocEntries(data: BookData): TocEntry[] {
  const out: TocEntry[] = []
  const title = (id: string) => data.chapters.find((c) => c.id === id && !leftOut(c))?.title
  for (const n of exportOutline(data.outline, data.chapters)) {
    if (n.type === 'part') {
      out.push({ id: n.id, title: n.title, level: 0 })
      for (const id of n.children) {
        const t = title(id)
        if (t !== undefined) out.push({ id, title: t, level: 1 })
      }
    } else {
      const t = title(n.id)
      if (t !== undefined) out.push({ id: n.id, title: t, level: 0 })
    }
  }
  return out
}

/**
 * The book's sections, in reading order. Each section's html is its inside; `sectionTag` wraps it.
 * `noteMode` decides how footnotes come out.
 */
export function bookSections(data: BookData, noteMode: 'end' | 'epub' = 'end', pages?: Record<string, number>): Section[] {
  // notes at the bottom of their page, unless the book wants them at the end of each chapter
  const mode: NoteCollector['mode'] = noteMode === 'epub' ? 'epub' : data.publish.layout.notesAt === 'chapter' ? 'end' : 'page'
  let noteCount = 0
  const { publish } = data
  const toc = tocEntries(data)
  const out: Section[] = []
  const withMatter = publish.layout.matter
  const matter = (p: MatterPage): Section => ({ kind: 'matter', id: p.id, page: p, html: matterHtml(p, data.title, publish.info, toc, pages, data.mapImages) })
  // a map page whose map has no picture (deleted, or not drawn yet) is left out
  const shown = (p: MatterPage) => p.kind !== 'map' || !!(p.mapId && data.mapImages?.[p.mapId])
  if (withMatter) out.push(...frontPages(publish.matter).filter(shown).map(matter))
  const byId = new Map(data.chapters.filter((c) => !leftOut(c)).map((c) => [c.id, c]))
  const chapter = (id: string, partTitle?: string) => {
    const c = byId.get(id)
    if (!c) return
    const notes: NoteCollector = { prefix: `c${out.length}`, notes: [], mode, offset: noteCount }
    const body = chapterBodyHtml(fitToLayout(c.doc, publish.layout), notes, data.sceneImage)
    noteCount += notes.notes.length
    const html = `<h1 class="bk-ch-title"${dirOf(c.title)}>${esc(c.title)}</h1>\n${body}\n${notesHtml(notes)}`
    out.push({ kind: 'chapter', id: c.id, title: c.title, html, ...(partTitle ? { partTitle } : {}) })
  }
  for (const n of exportOutline(data.outline, data.chapters)) {
    if (n.type === 'part') {
      out.push({ kind: 'part', id: n.id, title: n.title, html: `<h1 class="bk-part-title"${dirOf(n.title)}>${esc(n.title)}</h1>` })
      n.children.forEach((id) => chapter(id, n.title))
    } else chapter(n.id)
  }
  if (withMatter) out.push(...backPages(publish.matter).filter(shown).map(matter))
  return out
}

/** Classes of a section's wrapper */
export function sectionClass(s: Section, layout: BookLayout): string {
  if (s.kind === 'matter') return `bk-sec bk-matter bk-${s.page.kind}${MATTER_KINDS[s.page.kind].centered ? ' centered' : ''}`
  if (s.kind === 'part') return `bk-sec bk-part${layout.partPage ? ' own-page' : ''}`
  return `bk-sec bk-chapter${layout.chapterNewPage ? ' new-page' : ''}`
}

export function sectionTag(s: Section, layout: BookLayout, index: number, extraAttrs = ''): string {
  return `<section class="${sectionClass(s, layout)}" id="sec-${esc(s.id)}" data-sec="${index}"${extraAttrs}>\n${s.html}\n</section>`
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

/** The page's printable area, in millimetres: margins grow a little with the page */
export function pageGeometry(layout: BookLayout): { w: number; h: number; top: number; bottom: number; inner: number; outer: number } {
  const s = PAGE_SIZES[layout.pageSize]
  const k = s.w / 148
  return { w: s.w, h: s.h, top: Math.round(18 * k), bottom: Math.round(20 * k), inner: Math.round(20 * k), outer: Math.round(15 * k) }
}

/**
 * The look of the book's text, shared by the reading view, the PDF and the ePub.
 * `scope` is a selector the rules are put under (the reading view puts the book inside the app).
 */
export function bookCss(layout: BookLayout, scope = '', relative = false): string {
  const s = scope ? scope + ' ' : ''
  const font = `'${layout.font.replace(/'/g, '')}', 'Frank Ruhl Libre', serif`
  const el = (key: ElementKey, sel: string, weight = true) => {
    const st = elStyle(layout, key)
    const r: string[] = [relative ? `font-size: ${(st.size / layout.fontSize).toFixed(3)}em` : `font-size: ${st.size}pt`]
    if (st.font) r.push(`font-family: '${st.font.replace(/'/g, '')}', ${font}`)
    if (weight || st.bold) r.push(`font-weight: ${st.bold ? 700 : 500}`)
    if (st.italic) r.push('font-style: italic')
    if (ELEMENTS[key].aligns.length && st.align !== 'auto') r.push(`text-align: ${st.align}`)
    return sel
      .split(',')
      .map((x) => s + x.trim())
      .join(', ') + ` { ${r.join('; ')}; }`
  }
  const elements = [
    el('chapterTitle', '.bk-ch-title'),
    el('partTitle', '.bk-part-title'),
    el('bookTitle', '.bk-title .bk-t'),
    el('subtitle', '.bk-title .bk-sub', false),
    el('author', '.bk-title .bk-author', false),
    el('matterTitle', '.bk-m-title'),
    el('matterText', '.bk-m-text, .bk-title .bk-title-extra', false),
    el('toc', '.bk-toc-list', false),
    el('notes', '.bk-notes, .bk-fnotes', false),
    el('h2', '.bk-sec h2'),
    el('h3', '.bk-sec h3'),
    ...PARA_STYLES.map((p) => el(paraKey(p), `.bk-sec p.ps-${p}`, false))
  ].join('\n')
  return `
${s}.bk-sec { font-family: ${font}; font-size: ${layout.fontSize}pt; line-height: ${layout.lineHeight}; color: #1a1a1a; text-align: ${layout.justify ? 'justify' : 'start'}; hyphens: manual; orphans: 2; widows: 2; text-rendering: geometricPrecision; }
${s}.bk-sec p { margin: 0; }
${s}.bk-sec p.ind { text-indent: 1.5em; }
${s}.bk-sec p.scene { text-align: center; text-indent: 0; margin: 0.8em 0; letter-spacing: 0.3em; break-after: avoid; }
${s}.bk-sec .tab { white-space: pre; }
${s}.bk-sec h2 { margin: 1.2em 0 0.5em; text-align: start; break-after: avoid; line-height: 1.3; }
${s}.bk-sec h3 { margin: 1em 0 0.4em; text-align: start; break-after: avoid; line-height: 1.3; }
${s}.bk-sec p.scene-img { letter-spacing: 0; line-height: 1; }
${s}.bk-sec p.scene-img img { height: ${layout.sceneImageSize * layout.lineHeight}em; max-width: 70%; object-fit: contain; vertical-align: middle; }
${paraCss(s + '.bk-sec ')}
${s}.bk-sec sup.fn { font-size: 0.7em; line-height: 0; }
${s}.bk-sec sup.fn a { color: inherit; text-decoration: none; }
${s}.bk-ch-title { line-height: 1.25; text-align: center; margin: 3.2em 0 2em; break-after: avoid; }
${s}.bk-part-title { line-height: 1.25; text-align: center; margin: 0; }
${s}.bk-part { text-align: center; padding: 2em 0; }
${s}.bk-part.own-page { display: flex; flex-direction: column; justify-content: center; align-items: stretch; }
${s}.bk-notes { margin-top: 2em; line-height: 1.4; text-align: start; break-inside: auto; }
${s}.bk-notes-h { font-weight: 600; margin-bottom: 0.4em; border-top: 1px solid #999; padding-top: 0.6em; width: 40%; }
${s}.bk-notes ol { margin: 0; padding-inline-start: 1.6em; }
${s}.bk-notes li { margin-bottom: 0.3em; }
${s}.bk-matter { text-align: start; }
${s}.bk-matter.centered { display: flex; flex-direction: column; justify-content: center; text-align: center; }
${s}.bk-matter.centered .bk-m-text { margin-bottom: 15%; }
${s}.bk-map-fig { margin: 0; text-align: center; }
${s}.bk-map-fig img { display: block; width: 100%; height: auto; }
${s}.bk-map-fig figcaption { margin-top: 0.8em; font-size: 0.9em; }
${s}.bk-title .bk-t { line-height: 1.2; }
${s}.bk-title .bk-sub { margin-top: 0.6em; }
${s}.bk-title .bk-author { margin-top: 3em; }
${s}.bk-title .bk-title-extra { margin-top: 4em; }
${s}.bk-copyright { display: flex; flex-direction: column; justify-content: flex-end; font-size: 0.85em; }
${s}.bk-motto .bk-m-text { font-style: italic; }
${s}.bk-motto .bk-m-text p:last-child:not(:first-child) { font-style: normal; font-size: 0.9em; margin-top: 0.6em; }
${s}.bk-m-title { text-align: center; margin: 2em 0 1.4em; }
${s}.bk-m-text p { margin: 0 0 0.5em; }
${s}.bk-toc-list { list-style: none; margin: 0; padding: 0; text-align: start; }
${s}.bk-toc-list li { display: flex; align-items: baseline; gap: 0.4em; margin: 0 0 0.45em; }
${s}.bk-toc-list li.lvl0 { font-weight: 600; margin-top: 0.8em; }
${s}.bk-toc-list li.lvl1 { padding-inline-start: 1.4em; }
${s}.bk-toc-list li:first-child { margin-top: 0; }
${s}.bk-toc-list .t a { color: inherit; text-decoration: none; }
${s}.bk-toc-list .dots { flex: 1; border-bottom: 1px dotted #888; transform: translateY(-0.3em); min-width: 1em; }
${s}.bk-toc-list .pg { min-width: 1.5em; text-align: end; font-variant-numeric: tabular-nums; }
${s}.bk-sec a { color: inherit; }
${s}.bk-fnotes { line-height: 1.35; text-align: start; text-indent: 0; break-inside: avoid; }
${s}.bk-fnotes .fn-line { width: 30%; border-top: 1px solid #999; margin: 0.4em 0 0.35em; }
${s}.bk-fnotes p { margin: 0 0 0.15em; text-indent: 0; text-align: start; }
${s}.bk-sec p.fn-cut { text-align-last: ${layout.justify ? 'justify' : 'auto'}; }
${s}.bk-sec p.fn-rest { text-indent: 0; orphans: 1; }
${s}.bk-sec p.fn-cut { widows: 1; }
/* a page that starts here by our cut keeps no space above, as the page would have without the cut (a forced break keeps margins) */
${s}.bk-sec .fn-cont { margin-top: 0 !important; }
${s}.bk-sec sup.fn[data-note] { color: inherit; }
${elements}
`
}

/**
 * The paragraph styles' spacing (feature 50): set in from both sides, a little space above and
 * below a run of paragraphs of the same style, never a first-line indent. Their font, size and
 * placement come from the book's element styles. Shared by the book and the editor.
 */
export function paraCss(prefix: string): string {
  return PARA_STYLES.map((p) => {
    const sel = `${prefix}p.ps-${p}`
    const ind = PARA_INDENT[p]
    return [
      `${sel} { text-indent: 0 !important;${ind ? ` margin-inline: ${ind}em;` : ''} }`,
      `${prefix}p:not(.ps-${p}) + p.ps-${p}, ${prefix}h1 + p.ps-${p}, ${prefix}h2 + p.ps-${p}, ${prefix}h3 + p.ps-${p} { margin-top: 0.8em; }`,
      `${sel} + p:not(.ps-${p}) { margin-top: 0.8em; text-indent: 0; }`,
      p === 'poem' ? `${sel} { text-align-last: auto; }` : ''
    ].join('\n')
  }).join('\n')
}

/**
 * The paragraph styles and in-text headings as the editor shows them (feature 50): the same look
 * as the book (font, placement, weight, size in proportion to the text), so changing a style in
 * one place changes it everywhere. Headings keep the editor's own size unless one was chosen.
 */
export function editorStyleCss(layout: BookLayout): string {
  const scope = '.prose .ProseMirror '
  const rules: string[] = []
  const add = (key: ElementKey, sel: string, alwaysSize: boolean) => {
    const st = elStyle(layout, key)
    const r: string[] = []
    if (alwaysSize || !st.auto) r.push(`font-size: ${(st.size / layout.fontSize).toFixed(3)}em`)
    if (st.font) r.push(`font-family: '${st.font.replace(/'/g, '')}', var(--editor-font)`)
    r.push(`font-weight: ${st.bold ? 700 : 'normal'}`)
    if (st.italic) r.push('font-style: italic')
    if (st.align !== 'auto') r.push(`text-align: ${st.align}`)
    rules.push(`${scope}${sel} { ${r.join('; ')}; }`)
  }
  // headings keep the editor's own look until the writer changes them
  if (layout.styles.h2) add('h2', 'h2', false)
  if (layout.styles.h3) add('h3', 'h3', false)
  for (const p of PARA_STYLES) add(paraKey(p), `p.ps-${p}`, true)
  rules.push(paraCss(scope))
  return rules.join('\n')
}

// ---------------------------------------------------------------------------
// Printing (the PDF export)
// ---------------------------------------------------------------------------

/**
 * Page rules for the PDF. In a right-to-left book Chromium puts the first page on the left, like a
 * Hebrew book: odd pages are left-hand pages (binding on their right side), even pages are right-hand.
 * Odd pages show the chapter's title at the top and even pages the book's title.
 */
export function printCss(layout: BookLayout, sections: Section[], bookTitle: string): string {
  const g = pageGeometry(layout)
  const contentH = g.h - g.top - g.bottom
  const font = `'${layout.font.replace(/'/g, '')}', 'Frank Ruhl Libre', serif`
  const hs = elStyle(layout, 'heads')
  const box = `font-family: ${hs.font ? `'${hs.font.replace(/'/g, '')}', ${font}` : font}; font-size: ${hs.size}pt; ${hs.bold ? 'font-weight: 700; ' : ''}color: #555;`
  const num = layout.pageNumbers ? `@bottom-center { content: counter(page); ${box} }` : ''
  const rules: string[] = [
    `@page { size: ${g.w}mm ${g.h}mm; margin: ${g.top}mm ${g.outer}mm ${g.bottom}mm ${g.inner}mm; ${num} }`,
    `@page :left { margin-left: ${g.outer}mm; margin-right: ${g.inner}mm; }`,
    `@page :right { margin-left: ${g.inner}mm; margin-right: ${g.outer}mm; }`,
    `@page matter { @bottom-center { content: none; } @top-center { content: none; } }`,
    `@page part { @bottom-center { content: none; } @top-center { content: none; } }`,
    `@page blank { @bottom-center { content: none; } @top-center { content: none; } }`,
    `html, body, #root { margin: 0 !important; padding: 0; height: auto !important; overflow: visible !important; background: #fff !important; }`,
    `.bk-matter { page: matter; break-before: page; }`,
    `.bk-matter.centered, .bk-copyright { height: ${contentH - 2}mm; box-sizing: border-box; }`,
    `.bk-part { break-before: page; }`,
    `.bk-part.own-page { page: part; break-after: page; height: ${contentH - 2}mm; box-sizing: border-box; padding: 0; }`,
    `.bk-chapter.new-page { break-before: page; }`,
    `.bk-chapter:not(.new-page) .bk-ch-title { margin-top: 2em; }`,
    `.bk-blank { page: blank; break-before: page; height: 1px; }`,
    `.bk-sec:first-child { break-before: auto; }`,
    `.bk-toc-list .t a, .bk-sec sup.fn a { text-decoration: none; }`,
    `.pmk { position: absolute; top: 0; right: 0; font-size: 2px; line-height: 1; color: #fff; white-space: nowrap; }`,
    `.bk-sec { position: relative; }`,
    // while the notes are placed, the book is laid out in columns of exactly one page each
    `.paginating .bk-matter, .paginating .bk-part, .paginating .bk-chapter.new-page { break-before: column; }`,
    `.paginating .bk-part.own-page { break-after: column; }`,
    `.paginating .fn-cont { break-before: column; }`,
    `#root:not(.paginating) .fn-cont { break-before: page; }`
  ]
  if (layout.runningHeads) {
    const head = (text: string) => `@top-center { content: ${cssString(text)}; ${box} }`
    const odd = isRtl() ? 'left' : 'right'
    const even = isRtl() ? 'right' : 'left'
    if (layout.chapterNewPage) {
      sections.forEach((s, i) => {
        if (s.kind !== 'chapter') return
        // the chapter's name on odd pages (left in a Hebrew book, right in a left-to-right one), the book's on even ones
        rules.push(`@page ch${i}:${odd} { ${head(s.title)} }`, `@page ch${i}:${even} { ${head(bookTitle)} }`)
        rules.push(`[data-sec="${i}"] { page: ch${i}; }`)
      })
    } else {
      rules.push(`@page body:${even} { ${head(bookTitle)} }`, `.bk-chapter { page: body; }`)
    }
  }
  return rules.join('\n')
}

/** The PDF's whole page: every section, with a hidden marker at the start of each (for page numbers) */
export function printBody(sections: Section[], layout: BookLayout): string {
  return sections.map((s, i) => sectionTag(s, layout, i).replace('>\n', `>\n<span class="pmk" dir="ltr">QZQ${i}QZQ</span>`)).join('\n')
}

/** Finds the markers in the text of each page of a printed PDF: section index → page number (from 1) */
export function findMarkers(pageTexts: string[]): Record<number, number> {
  const out: Record<number, number> = {}
  pageTexts.forEach((t, k) => {
    for (const m of t.replace(/\s+/g, '').matchAll(/QZQ(\d+)QZQ/g)) {
      const i = Number(m[1])
      if (!(i in out)) out[i] = k + 1
    }
  })
  return out
}

/**
 * Which chapters (and part pages) need an empty page before them so they start on an odd (left-hand) page, given the
 * page each section starts on before any empty page was added. Returns the section indices, and the
 * pages of every section after adding them.
 */
export function oddPagePlan(sections: Pick<Section, 'kind'>[], starts: Record<number, number>, layout: Pick<BookLayout, 'partPage'>): { blanks: number[]; pages: Record<number, number> } {
  const blanks: number[] = []
  const pages: Record<number, number> = {}
  let shift = 0
  sections.forEach((s, i) => {
    if (!(i in starts)) return
    let p = starts[i] + shift
    const opens = s.kind === 'chapter' || (s.kind === 'part' && layout.partPage)
    if (opens && p % 2 === 0) {
      blanks.push(i)
      shift++
      p++
    }
    pages[i] = p
  })
  return { blanks, pages }
}
