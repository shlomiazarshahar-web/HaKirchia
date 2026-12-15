// Feature 69: comments a beta reader left in a Word file, brought in as private notes. The file
// may be one chapter or the whole manuscript, and the text may have changed since it was sent, so
// each comment is placed by the words it was on and the words around them, not by position.

import JSZip from 'jszip'
import { DOMParser } from '@xmldom/xmldom'
import { tx } from './i18n'

export interface WordComment {
  author: string
  /** ISO date from Word, may be empty */
  date: string
  /** The comment, with the replies to it under it */
  text: string
  /** The words it was on (empty: a comment on a point) */
  quote: string
  /** Up to 60 characters before and after them, inside their paragraph */
  before: string
  after: string
}

type El = Element
const local = (e: Node): string => (e as Element).localName ?? (e.nodeName.includes(':') ? e.nodeName.split(':')[1] : e.nodeName)
const kids = (e: Node): El[] => {
  const out: El[] = []
  for (let c = e.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) out.push(c as El)
  return out
}
const attr = (e: El, name: string): string | null => {
  for (let i = 0; i < e.attributes.length; i++) {
    const a = e.attributes[i]
    if (a.localName === name || a.name === name || a.name.endsWith(`:${name}`)) return a.value
  }
  return null
}

/** The text of a paragraph element (runs, tabs; deleted text left out) */
function paraText(p: El): string {
  let t = ''
  const walk = (e: El) => {
    for (const k of kids(e)) {
      const n = local(k)
      if (n === 'del' || n === 'delText') continue
      if (n === 't') t += k.textContent ?? ''
      else if (n === 'tab') t += '\t'
      else if (n === 'br' || n === 'cr') t += ' '
      else walk(k)
    }
  }
  walk(p)
  return t
}

/** Reads the comments of a Word file, each with the words it is on */
export async function readWordComments(data: Uint8Array | ArrayBuffer): Promise<WordComment[]> {
  const zip = await JSZip.loadAsync(data)
  const docXml = await zip.file('word/document.xml')?.async('string')
  if (!docXml) throw new Error(tx('הקובץ אינו מסמך Word תקין (חסר word/document.xml)'))
  const comXml = await zip.file('word/comments.xml')?.async('string')
  if (!comXml) return []
  const parse = (s: string) => new DOMParser().parseFromString(s, 'text/xml') as unknown as Document

  // the comments themselves
  const comments = new Map<string, { author: string; date: string; text: string; paraIds: string[] }>()
  const comDoc = parse(comXml)
  const walkCom = (e: El) => {
    for (const k of kids(e)) {
      if (local(k) === 'comment') {
        const paras = kids(k).filter((p) => local(p) === 'p')
        comments.set(attr(k, 'id') ?? '', {
          author: attr(k, 'author') ?? '',
          date: attr(k, 'date') ?? '',
          text: paras.map(paraText).join('\n').trim(),
          paraIds: paras.map((p) => attr(p, 'paraId') ?? '').filter(Boolean)
        })
      } else walkCom(k)
    }
  }
  walkCom(comDoc.documentElement as unknown as El)

  // replies (Word 2013+: commentsExtended.xml links a reply's paragraph to its parent's)
  const parentOf = new Map<string, string>()
  const extXml = await zip.file('word/commentsExtended.xml')?.async('string')
  if (extXml) {
    const byPara = new Map<string, string>()
    for (const [id, c] of comments) for (const p of c.paraIds) byPara.set(p, id)
    const walkExt = (e: El) => {
      for (const k of kids(e)) {
        if (local(k) === 'commentEx') {
          const me = byPara.get(attr(k, 'paraId') ?? '')
          const parent = byPara.get(attr(k, 'paraIdParent') ?? '')
          if (me && parent && me !== parent) parentOf.set(me, parent)
        } else walkExt(k)
      }
    }
    walkExt(parse(extXml).documentElement as unknown as El)
  }

  // where each comment is in the text
  const doc = parse(docXml)
  const paras: string[] = []
  const starts = new Map<string, { p: number; off: number }>()
  const ends = new Map<string, { p: number; off: number }>()
  const refs = new Map<string, { p: number; off: number }>()
  const walkDoc = (e: El, inPara: { text: string; p: number } | null) => {
    for (const k of kids(e)) {
      const n = local(k)
      if (n === 'p' && !inPara) {
        const cur = { text: '', p: paras.length }
        paras.push('')
        walkDoc(k, cur)
        paras[cur.p] = cur.text
        continue
      }
      if (!inPara) {
        walkDoc(k, null)
        continue
      }
      if (n === 'del' || n === 'delText') continue
      if (n === 'commentRangeStart') starts.set(attr(k, 'id') ?? '', { p: inPara.p, off: inPara.text.length })
      else if (n === 'commentRangeEnd') ends.set(attr(k, 'id') ?? '', { p: inPara.p, off: inPara.text.length })
      else if (n === 'commentReference') refs.set(attr(k, 'id') ?? '', { p: inPara.p, off: inPara.text.length })
      else if (n === 't') inPara.text += k.textContent ?? ''
      else if (n === 'tab') inPara.text += '\t'
      else if (n === 'br' || n === 'cr') inPara.text += ' '
      else walkDoc(k, inPara)
    }
  }
  walkDoc(doc.documentElement as unknown as El, null)

  const out: (WordComment & { at: number })[] = []
  for (const [id, c] of comments) {
    if (parentOf.has(id)) continue
    const s = starts.get(id) ?? refs.get(id)
    const e = ends.get(id) ?? s
    let quote = ''
    let before = ''
    let after = ''
    if (s && e) {
      if (s.p === e.p) quote = paras[s.p].slice(s.off, e.off)
      else quote = [paras[s.p].slice(s.off), ...paras.slice(s.p + 1, e.p), paras[e.p].slice(0, e.off)].join(' ')
      before = paras[s.p].slice(Math.max(0, s.off - 60), s.off)
      after = paras[e.p].slice(e.off, e.off + 60)
    }
    const replies = [...parentOf].filter(([, p]) => p === id).map(([r]) => comments.get(r)!)
    const text = [c.text, ...replies.map((r) => `↩ ${r.author ? `${r.author}: ` : ''}${r.text}`)].join('\n')
    out.push({ author: c.author, date: c.date, text, quote: quote.trim() ? quote : '', before, after, at: s ? s.p * 1e6 + s.off : Infinity })
  }
  // in the order of the text
  return out.sort((a, b) => a.at - b.at).map(({ at: _at, ...c }) => (void _at, c))
}

// ---------------------------------------------------------------------------
// Finding the place in the book as it is now
// ---------------------------------------------------------------------------

export interface PlaceChapter {
  id: string
  /** The chapter's text blocks, as they are now */
  paras: string[]
}

export interface Placed {
  /** null: no place found */
  chapterId: string | null
  para: number
  /** Characters [from, to) of the paragraph the note goes on */
  from: number
  to: number
  /** 'exact': the same words were found; 'near': the paragraph was found but the words changed */
  how: 'exact' | 'near' | 'none'
}

const tokens = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1)

function commonSuffix(a: string, b: string): number {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}
function commonPrefix(a: string, b: string): number {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

/** Where a comment goes in the chapters as they are now */
export function placeComment(c: WordComment, chapters: PlaceChapter[]): Placed {
  const none: Placed = { chapterId: null, para: 0, from: 0, to: 0, how: 'none' }
  const quote = c.quote.trim()
  // 1. the same words, where the words around them match best
  if (quote.length >= 2) {
    let best: Placed | null = null
    let bestScore = -1
    for (const ch of chapters)
      for (let i = 0; i < ch.paras.length; i++) {
        const t = ch.paras[i]
        for (let k = t.indexOf(quote); k >= 0; k = t.indexOf(quote, k + 1)) {
          const score = commonSuffix(t.slice(0, k), c.before) + commonPrefix(t.slice(k + quote.length), c.after)
          if (score > bestScore) {
            bestScore = score
            best = { chapterId: ch.id, para: i, from: k, to: k + quote.length, how: 'exact' }
          }
        }
      }
    if (best) return best
  }
  // 2. a comment on a point: the words right before and after it
  if (!quote && (c.before.trim().length >= 8 || c.after.trim().length >= 8)) {
    const tail = c.before.slice(-30)
    const head = c.after.slice(0, 30)
    for (const ch of chapters)
      for (let i = 0; i < ch.paras.length; i++) {
        const t = ch.paras[i]
        const k = tail.trim().length >= 8 ? t.indexOf(tail) : -1
        const at = k >= 0 ? k + tail.length : head.trim().length >= 8 ? t.indexOf(head) : -1
        if (at < 0) continue
        // the word right after the point (or the last one before it, at the end of a paragraph)
        const m = /\S+/.exec(t.slice(at))
        if (m) return { chapterId: ch.id, para: i, from: at + m.index, to: at + m.index + m[0].length, how: 'exact' }
        const b = /\S+(?=\s*$)/.exec(t.slice(0, at))
        if (b) return { chapterId: ch.id, para: i, from: b.index, to: b.index + b[0].length, how: 'exact' }
      }
  }
  // 3. the words changed: the paragraph that shares the most words with the comment's place
  const want = tokens(`${c.before} ${quote} ${c.after}`)
  if (want.length < 3) return none
  const wantSet = new Set(want)
  let ch = ''
  let i = -1
  let bestScore = 0
  for (const x of chapters)
    for (let j = 0; j < x.paras.length; j++) {
      const have = new Set(tokens(x.paras[j]))
      if (!have.size) continue
      let hit = 0
      for (const w of wantSet) if (have.has(w)) hit++
      const score = hit / wantSet.size
      if (score > bestScore) {
        bestScore = score
        ch = x.id
        i = j
      }
    }
  if (i < 0 || bestScore < 0.5) return none
  const text = chapters.find((x) => x.id === ch)!.paras[i]
  // on the longest run of the quote's words that is still there
  const qw = quote.replace(/\s+/g, ' ').split(' ').filter(Boolean)
  for (let len = qw.length; len >= 1; len--)
    for (let s = 0; s + len <= qw.length; s++) {
      const run = qw.slice(s, s + len).join(' ')
      if (run.replace(/[^\p{L}\p{N}]/gu, '').length < 3) continue
      const k = text.indexOf(run)
      if (k >= 0) return { chapterId: ch, para: i, from: k, to: k + run.length, how: 'near' }
    }
  // else on the paragraph's first words
  const first = /^\s*((?:\S+\s+){0,4}\S+)/.exec(text)
  const from = first ? first[0].length - first[1].length : 0
  return { chapterId: ch, para: i, from, to: from + (first?.[1].length ?? 0), how: 'near' }
}

/** The text of the note made from a comment */
export function commentNoteText(c: WordComment, how: Placed['how']): string {
  const who = c.author.trim() ? `${c.author.trim()}: ` : ''
  const q = c.quote.replace(/\s+/g, ' ').trim()
  const short = q.length > 80 ? `${q.slice(0, 80)}…` : q
  if (how === 'near' && q) return `${who}${c.text}\n${tx('(הטקסט השתנה. ההערה הייתה על: "{0}")', short)}`
  if (how === 'none' && q) return `${who}${c.text}\n${tx('(המקום לא נמצא. ההערה הייתה על: "{0}")', short)}`
  return `${who}${c.text}`
}
