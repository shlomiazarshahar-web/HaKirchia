// Translation (features 12, 13, 28), the window's side: loading the original PDF once per book,
// finding its paragraphs, the live paragraph counts of the chapters, and "send to Google Translate".
import { tx } from '@shared/i18n'
import { useSyncExternalStore } from 'react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { Node as PMDoc } from '@tiptap/pm/model'
import { countsAsParagraph, fixStructure, imagesFromOperators, linkPages, pageBlocks, sourceFixes, sourceStructure, type ChapterSource, type PageBlock, type SourceRef, type PdfImage, type SourcePara, type SourceStructure, type TextPiece } from '@shared/translation'
import { fontEmphasis, styledParagraph, type StyledPiece } from '@shared/emphasis'
import { api } from './api'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

// ---------------------------------------------------------------------------
// The PDF and its paragraphs (read once, kept while the app is open)
// ---------------------------------------------------------------------------

export interface LoadedPdf {
  doc: PDFDocumentProxy
  /** Size of each page in PDF units (index 0 = page 1) */
  sizes: { w: number; h: number }[]
}

const pdfs = new Map<string, Promise<LoadedPdf>>()
const analyses = new Map<string, Promise<SourceStructure>>()
const imageScans = new Map<string, Promise<PdfImage[]>>()

export function loadPdf(bookPath: string, name: string): Promise<LoadedPdf> {
  const key = `${bookPath}|${name}`
  let p = pdfs.get(key)
  if (!p) {
    p = (async () => {
      const r = await api.readSourcePdf(bookPath, name)
      if (!r.ok || !r.value) throw new Error(r.error ?? tx('לא ניתן לקרוא את הקובץ'))
      const base = (d: string) => new URL(`./pdfjs/${d}/`, document.baseURI).href
      const doc = await pdfjs.getDocument({ data: r.value, cMapUrl: base('cmaps'), standardFontDataUrl: base('standard_fonts'), wasmUrl: base('wasm'), fontExtraProperties: true }).promise
      const sizes: LoadedPdf['sizes'] = []
      for (let i = 1; i <= doc.numPages; i++) {
        const vp = (await doc.getPage(i)).getViewport({ scale: 1 })
        sizes.push({ w: vp.width, h: vp.height })
      }
      return { doc, sizes }
    })()
    p.catch(() => pdfs.delete(key))
    pdfs.set(key, p)
  }
  return p
}

/** Text pieces of a page, in PDF units with y up from the bottom */
async function pagePieces(doc: PDFDocumentProxy, n: number): Promise<{ pieces: TextPiece[]; w: number; h: number }> {
  const page = await doc.getPage(n)
  const vp = page.getViewport({ scale: 1 })
  const tc = await page.getTextContent()
  // The page may not start at (0, 0)
  const [x0, y0] = page.view
  const pieces: TextPiece[] = []
  for (const it of tc.items) {
    if (!('str' in it)) continue
    const t = it.transform as number[]
    pieces.push({ str: it.str, x: t[4] - x0, y: t[5] - y0, w: it.width, h: it.height || Math.hypot(t[2], t[3]), dir: it.dir })
  }
  return { pieces, w: vp.width, h: vp.height }
}

/**
 * All the paragraphs of the PDF, where chapters seem to start and the scene breaks drawn with signs.
 * Reading a long book takes a few seconds, so it is done once.
 */
export function pdfParagraphs(bookPath: string, name: string): Promise<SourceStructure> {
  const key = `${bookPath}|${name}`
  let p = analyses.get(key)
  if (!p) {
    p = (async () => {
      const { doc, sizes } = await loadPdf(bookPath, name)
      const pages: PageBlock[][] = []
      for (let i = 1; i <= doc.numPages; i++) {
        const { pieces, w, h } = await pagePieces(doc, i)
        pages.push(pageBlocks(pieces, w, h))
      }
      return sourceStructure(linkPages(pages, 1), (page) => sizes[page - 1]?.h ?? 800)
    })()
    p.catch(() => analyses.delete(key))
    analyses.set(key, p)
  }
  return p
}

/** The paragraphs of the PDF with the joins and splits made by hand in the bilingual table (feature 75) */
export async function fixedParagraphs(bookPath: string, sources: Record<string, ChapterSource> | undefined, name: string): Promise<SourceStructure> {
  return fixStructure(await pdfParagraphs(bookPath, name), sourceFixes(sources, name))
}

/**
 * The paragraphs' text with the original's italic and bold as *…* and **…** (for Claude's review).
 * The font of each piece is known only after the page's drawing instructions are read, so this is
 * done for the chapter's pages only, when a review asks. Without emphasis a paragraph stays as it was.
 */
export async function pdfStyledTexts(bookPath: string, name: string, paras: SourcePara[]): Promise<string[]> {
  const { doc } = await loadPdf(bookPath, name)
  const pages = [...new Set(paras.flatMap((p) => p.boxes.map((b) => b.page)))]
  const pieces = new Map<number, StyledPiece[]>()
  for (const n of pages) {
    try {
      const page = await doc.getPage(n)
      await page.getOperatorList()
      const tc = await page.getTextContent()
      const vp = page.getViewport({ scale: 1 })
      const [x0, y0] = page.view
      const fonts = new Map<string, { b: boolean; i: boolean }>()
      const out: StyledPiece[] = []
      for (const it of tc.items) {
        if (!('str' in it) || !it.str.trim()) continue
        let em = fonts.get(it.fontName)
        if (!em) {
          const f = (page.commonObjs.has(it.fontName) ? page.commonObjs.get(it.fontName) : null) as { name?: string; bold?: boolean; italic?: boolean } | null
          em = fontEmphasis(f?.name ?? '', { bold: f?.bold, italic: f?.italic })
          fonts.set(it.fontName, em)
        }
        const t = it.transform as number[]
        const h = it.height || Math.hypot(t[2], t[3])
        // a slanted upright font is italic too (some PDFs draw italic that way)
        const slanted = Math.abs(t[1]) < Math.abs(t[0]) * 0.01 && Math.abs(t[2]) > Math.abs(t[3]) * 0.1
        out.push({ str: it.str, cx: t[4] - x0 + it.width / 2, cy: vp.height - (t[5] - y0) - h * 0.35, b: em.b, i: em.i || slanted })
      }
      pieces.set(n, out)
      page.cleanup()
    } catch {
      /* this page without emphasis */
    }
  }
  return paras.map((p) => styledParagraph(p.text, p.boxes, pieces))
}

/**
 * The pictures on every page (where an ornament may mark a scene break), from the drawing
 * instructions of the page. Done after the paragraphs, in the background: it is slower.
 */
export function pdfImages(bookPath: string, name: string): Promise<PdfImage[]> {
  const key = `${bookPath}|${name}`
  let p = imageScans.get(key)
  if (!p) {
    p = (async () => {
      const { doc } = await loadPdf(bookPath, name)
      const O = pdfjs.OPS
      const out: PdfImage[] = []
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n)
        let ops: { fnArray: number[]; argsArray: unknown[][] }
        try {
          ops = (await page.getOperatorList()) as unknown as typeof ops
        } catch {
          continue
        }
        out.push(...imagesFromOperators(ops.fnArray, ops.argsArray, O, page.view, n))
        page.cleanup()
      }
      return out
    })()
    p.catch(() => imageScans.delete(key))
    imageScans.set(key, p)
  }
  return p
}

// ---------------------------------------------------------------------------
// Paragraphs of the chapters (feature 28): from the files on disk, and live from open editors
// ---------------------------------------------------------------------------

let counts: Record<string, number> = {}
let countsBook = ''
let countsVersion = 0
const countListeners = new Set<() => void>()
const changed = () => {
  countsVersion++
  countListeners.forEach((l) => l())
}

export async function loadParagraphCounts(bookPath: string): Promise<void> {
  const r = await api.paragraphCounts(bookPath)
  if (!r.ok || !r.value) return
  // Counts reported live while this was loading are newer than the files
  counts = countsBook === bookPath ? { ...r.value, ...live } : r.value
  if (countsBook !== bookPath) live = {}
  countsBook = bookPath
  changed()
}
let live: Record<string, number> = {}

/** Paragraphs in an open chapter's document (the title counts as one, like chapterParagraphCount) */
export function editorParagraphCount(doc: PMDoc): number {
  let n = 1
  doc.forEach((node) => {
    if (countsAsParagraph(node.textContent)) n++
  })
  return n
}

export function reportParagraphs(bookPath: string, chapterId: string, n: number): void {
  if (bookPath !== countsBook || counts[chapterId] === n) return
  counts = { ...counts, [chapterId]: n }
  live[chapterId] = n
  changed()
}

export function useParagraphCounts(bookPath: string | undefined): Record<string, number> {
  useSyncExternalStore(
    (l) => (countListeners.add(l), () => countListeners.delete(l)),
    () => countsVersion
  )
  return bookPath === countsBook ? counts : {}
}

// ---------------------------------------------------------------------------
// "Send to Google Translate": the PDF pane (or the chapter) asks, the Google Translate pane listens
// ---------------------------------------------------------------------------

type SendFn = (text: string) => void
const sendListeners = new Set<SendFn>()
let pendingSend: string | null = null

/** Sends text to the Google Translate pane. Returns false when no such pane is open (the text waits for one). */
export function sendToTranslate(text: string): boolean {
  if (!sendListeners.size) {
    pendingSend = text
    return false
  }
  sendListeners.forEach((fn) => fn(text))
  return true
}
export function onSendToTranslate(fn: SendFn): () => void {
  sendListeners.add(fn)
  if (pendingSend !== null) {
    const t = pendingSend
    pendingSend = null
    fn(t)
  }
  return () => sendListeners.delete(fn)
}

// ---------------------------------------------------------------------------
// "Show in the PDF" (feature 75): the bilingual table asks, the PDF pane listens
// ---------------------------------------------------------------------------

type ShowFn = (ref: SourceRef) => void
const showListeners = new Set<ShowFn>()
let pendingShow: SourceRef | null = null

/** Brings a paragraph of the original into view in the PDF pane. False when no PDF pane is open (it waits for one). */
export function showInPdf(ref: SourceRef): boolean {
  if (!showListeners.size) {
    pendingShow = ref
    return false
  }
  showListeners.forEach((fn) => fn(ref))
  return true
}
export function onShowInPdf(fn: ShowFn): () => void {
  showListeners.add(fn)
  if (pendingShow) {
    const r = pendingShow
    pendingShow = null
    setTimeout(() => fn(r), 0)
  }
  return () => showListeners.delete(fn)
}
