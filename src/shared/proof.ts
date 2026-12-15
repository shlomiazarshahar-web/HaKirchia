// Feature 79: mechanical proofreading, without Claude. Each check looks at one paragraph's text and
// finds things a proofreader would mark: a double space, a space before a punctuation mark, quotes
// or brackets that were opened and not closed, a word written twice in a row, and a paragraph that
// does not end with a punctuation mark. Pure functions, no editor, so they can be tested.

import { tx } from './i18n'
import { isSceneBreak } from './scenes'

export type ProofKind = 'double-space' | 'space-before' | 'unclosed' | 'doubled-word' | 'no-end'
export const PROOF_KINDS: ProofKind[] = ['double-space', 'space-before', 'unclosed', 'doubled-word', 'no-end']

export interface ProofIssue {
  kind: ProofKind
  /** The characters [from, to) of the paragraph's text the issue is about */
  from: number
  to: number
  /** What to put instead of [from, to) to fix it; missing when there is no sure fix */
  fix?: string
  /** What is wrong, for the list */
  message: string
}

/** The name of each kind of check, for the filter */
export function proofLabel(kind: ProofKind): string {
  switch (kind) {
    case 'double-space':
      return tx('רווח כפול')
    case 'space-before':
      return tx('רווח לפני סימן פיסוק')
    case 'unclosed':
      return tx('מירכאות או סוגריים')
    case 'doubled-word':
      return tx('מילה כפולה')
    case 'no-end':
      return tx('סוף פסקה בלי פיסוק')
  }
}

const QUOTES = '"“”„«»״'
const HEB = /[א-ת]/
/** Words that are said twice on purpose */
const DOUBLE_OK = new Set(['לאט', 'אט', 'יום', 'צעד', 'טיפה', 'מעט', 'אחד', 'אחת', 'פעם', 'שוב', 'בדיוק', 'ממש', 'had', 'that', 'is', 'very', 'no', 'bye', 'knock', 'so', 'tsk', 'ha', 'да', 'нет', 'ну', 'так', 'очень', 'ага'])

/** Opens a quotation at the start of a paragraph (a quotation that goes on to the next paragraph is not closed on purpose) */
export const startsWithQuote = (text: string): boolean => /^[\s\-–—]*["“”„«»]/.test(text)

/**
 * A gershayim, not a quotation: a quote mark inside a Hebrew abbreviation, before its last one or
 * two letters (צה"ל, ש"ח, מנכ"ל, דו"ח). A quote after a prefix letter opens a quotation (ה"כוכב",
 * ו"זה"), so the letters after it must end the word, and not at a closing quote.
 */
function isGershayim(text: string, i: number): boolean {
  if (text[i] === '״') return HEB.test(text[i - 1] ?? '')
  if (!HEB.test(text[i - 1] ?? '') || !HEB.test(text[i + 1] ?? '')) return false
  const m = /^[\u05d0-\u05ea]{1,2}(?![\u05d0-\u05ea])/.exec(text.slice(i + 1))
  if (!m) return false
  const next = text[i + 1 + m[0].length] ?? ''
  return !QUOTES.includes(next)
}

export interface ProofOptions {
  /** The paragraph is a heading: it needs no punctuation at its end */
  heading?: boolean
  /** The next paragraph starts with a quote mark (a quotation that goes on, so this one may stay open) */
  nextStartsQuote?: boolean
}

export function proofParagraph(text: string, opts: ProofOptions = {}): ProofIssue[] {
  const out: ProofIssue[] = []
  if (!text.trim()) return out

  // a double space between words (spaces at the ends of a paragraph are not seen in print)
  for (const m of text.matchAll(/(?<=\S)[  ]{2,}(?=\S)/g)) {
    out.push({ kind: 'double-space', from: m.index!, to: m.index! + m[0].length, fix: ' ', message: tx('רווח כפול') })
  }

  // a space before , ; : ! ? . (not before an ellipsis "...")
  for (const m of text.matchAll(/(?<=[\p{L}\p{N}"”“'’)\]])[  ]+([,;:!?]|\.(?!\.))/gu)) {
    out.push({ kind: 'space-before', from: m.index!, to: m.index! + m[0].length, fix: m[1], message: tx('רווח לפני "{0}"', m[1]) })
  }

  // quotes: an odd number of quote marks (gershayim aside)
  const quotes: number[] = []
  for (let i = 0; i < text.length; i++) if (QUOTES.includes(text[i]) && !isGershayim(text, i)) quotes.push(i)
  if (quotes.length % 2 === 1 && !(opts.nextStartsQuote && startsWithQuote(text))) {
    const at = quotes[quotes.length - 1]
    out.push({ kind: 'unclosed', from: at, to: at + 1, message: tx('מספר אי-זוגי של מירכאות בפסקה: אחת נפתחה ולא נסגרה (או נסגרה בלי שנפתחה)') })
  }
  // brackets
  const stack: number[] = []
  let extra = -1
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') stack.push(i)
    else if (text[i] === ')') {
      if (stack.length) stack.pop()
      else if (extra < 0) extra = i
    }
  }
  if (stack.length) out.push({ kind: 'unclosed', from: stack[stack.length - 1], to: stack[stack.length - 1] + 1, message: tx('סוגריים שנפתחו ולא נסגרו') })
  else if (extra >= 0) out.push({ kind: 'unclosed', from: extra, to: extra + 1, message: tx('סוגריים שנסגרו בלי שנפתחו') })

  // the same word twice in a row ("את את")
  for (const m of text.matchAll(/(?<![\p{L}\p{M}\p{N}])([\p{L}\p{M}][\p{L}\p{M}'׳-]*)[  ]+\1(?![\p{L}\p{M}\p{N}])/giu)) {
    if (DOUBLE_OK.has(m[1].toLowerCase())) continue
    out.push({ kind: 'doubled-word', from: m.index!, to: m.index! + m[0].length, fix: m[1], message: tx('המילה "{0}" פעמיים ברצף', m[1]) })
  }

  // the end of the paragraph
  if (!opts.heading) {
    const t = text.replace(/\s+$/, '')
    const words = t.split(/\s+/).filter(Boolean).length
    const core = t.replace(/["“”„«»'’)\]\s]+$/, '')
    const last = core[core.length - 1] ?? ''
    if (words > 2 && /[\p{L}\p{N}]/u.test(t) && !/[.!?…:;—–\-]/.test(last)) {
      const end = t.length
      if (last === ',') out.push({ kind: 'no-end', from: core.length - 1, to: core.length, fix: '.', message: tx('הפסקה נגמרת בפסיק') })
      else if (core.length === t.length && /[\p{L}\p{N}]/u.test(last)) out.push({ kind: 'no-end', from: end - 1, to: end, fix: `${last}.`, message: tx('אין סימן פיסוק בסוף הפסקה') })
      else out.push({ kind: 'no-end', from: Math.max(0, core.length - 1), to: Math.max(1, core.length), message: tx('אין סימן פיסוק בסוף הפסקה') })
    }
  }
  return out.sort((a, b) => a.from - b.from)
}

/** One paragraph of a chapter, to check */
export interface ProofPara {
  text: string
  heading?: boolean
}

export interface ProofHit extends ProofIssue {
  /** Index of the paragraph */
  para: number
  /** The words around the issue, to show in the list and to remember an ignored issue */
  before: string
  after: string
}

/** Every issue in a chapter's paragraphs, without the ones the writer chose to ignore */
export function proofChapter(paras: ProofPara[], ignored: Set<string> = new Set()): ProofHit[] {
  const out: ProofHit[] = []
  paras.forEach((p, i) => {
    for (const is of proofParagraph(p.text, { heading: p.heading, nextStartsQuote: startsWithQuote(paras[i + 1]?.text ?? '') })) {
      const hit: ProofHit = { ...is, para: i, before: p.text.slice(Math.max(0, is.from - 24), is.from), after: p.text.slice(is.to, is.to + 24) }
      if (!ignored.has(ignoreKey(hit, p.text))) out.push(hit)
    }
  })
  return out
}

/** How an ignored issue is remembered: its kind and the text around it (so it stays ignored after edits elsewhere) */
export function ignoreKey(hit: Pick<ProofIssue, 'kind' | 'from' | 'to'>, text: string): string {
  return `${hit.kind}|${text.slice(Math.max(0, hit.from - 16), hit.to + 16)}`
}

/** The text blocks of a chapter saved on disk (editor JSON), for checking the whole book */
export function jsonBlocks(doc: { type?: string; text?: string; content?: unknown[] }): ProofPara[] {
  type N = { type?: string; text?: string; content?: N[] }
  const out: ProofPara[] = []
  const walk = (n: N) => {
    const kids = n.content ?? []
    const textblock = n.type === 'paragraph' || n.type === 'heading'
    if (textblock) {
      const text = kids.map((k) => (typeof k.text === 'string' ? k.text : '')).join('')
      if (!isSceneBreak(text.trim())) out.push({ text, heading: n.type === 'heading' })
      return
    }
    kids.forEach(walk)
  }
  walk(doc as N)
  return out
}
