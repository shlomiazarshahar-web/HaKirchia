// Feature 75: the original and the translation in a table, paragraph against paragraph, for
// proofreading. Pure functions: which rows there are, and which of them look suspicious (a
// translation much shorter or longer than its original, rows that seem shifted by one, two
// dialogue lines of the original that the extraction joined, a question without a question mark).

import { tx } from './i18n'

export type RowKind = 'ok' | 'bad' | 'un'

export interface BiRow {
  /** Row number from 0 (row 0 = the chapter title against the heading of the original) */
  k: number
  /** The translation's paragraph; null = not translated yet */
  tr: string | null
  /** Index of the original's paragraph in the chapter's paragraphs; null = the translation has more paragraphs than the original */
  src: number | null
  /** Why the row looks wrong (empty: it looks fine) */
  flags: string[]
  /** A place to split the original's paragraph (two lines of dialogue joined by the extraction) */
  splitAt?: number
  kind: RowKind
}

const letters = (s: string) => (s.match(/[\p{L}\p{N}]/gu) ?? []).length
const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length
const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

const OPEN_Q = '"“„«'
const CLOSE_Q = '"”»“'
/**
 * Where a paragraph of the original holds two separate lines of dialogue ("…" said he. "…"), the
 * place right before the second one. Most books start a new paragraph there, so the extraction
 * probably joined two paragraphs. -1 when there is none.
 */
export function dialogueSplit(text: string): number {
  const t = text
  if (!OPEN_Q.includes(t.trim()[0] ?? '')) return -1
  // a closing quote, an optional short tag ("said the guide.") ending a sentence, then an opening quote
  const re = new RegExp(`[.!?…,]?[${CLOSE_Q}](?:\\s+[^${OPEN_Q}${CLOSE_Q}]{0,80}?[.!?…])?\\s+(?=[${OPEN_Q}]\\p{L})`, 'gu')
  for (const m of t.matchAll(re)) {
    const at = (m.index ?? 0) + m[0].length
    if (at > 3 && at < t.length - 3) return at
  }
  return -1
}

const startsQuote = (s: string) => /^[\s\-–—]*["“”„«»]/.test(s)
const endsAsk = (s: string) => /\?[\s"“”„«»'’)]*$/.test(s.trim())
const endsShout = (s: string) => /![\s"“”„«»'’)]*$/.test(s.trim())

/**
 * The rows of the table: the chapter's paragraphs (title first) against the original's
 * paragraphs of the chapter, in order, with the suspicious ones marked.
 */
export function bilingualRows(tr: string[], src: string[]): BiRow[] {
  const n = Math.max(tr.length, src.length)
  // how much longer or shorter this translation usually is than its original (per chapter: languages differ)
  const ratio = (a: string, b: string) => letters(a) / Math.max(1, letters(b))
  const usable = (k: number) => k > 0 && k < tr.length && k < src.length && wordCount(src[k]) >= 6 && !!tr[k].trim()
  const ratios: number[] = []
  for (let k = 0; k < n; k++) if (usable(k)) ratios.push(ratio(tr[k], src[k]))
  const m = ratios.length >= 3 ? median(ratios) : 0.85
  const off = (a: string | undefined, b: string | undefined) => (a && b ? (wordCount(b) >= 4 ? Math.abs(Math.log(Math.max(0.05, ratio(a, b) / m))) : 0) + (startsQuote(a) !== startsQuote(b) ? 0.8 : 0) : 0)

  const rows: BiRow[] = []
  let shiftedFrom = -1
  for (let k = 0; k < n; k++) {
    const t = k < tr.length ? tr[k] : null
    const s = k < src.length ? k : null
    const flags: string[] = []
    let splitAt: number | undefined
    if (t !== null && s === null) flags.push(tx('בתרגום יש יותר פסקאות מאשר במקור של הפרק. אולי חסרה פסקה במקור (או שגבולות הפרק במקור קצרים מדי).'))
    if (t !== null && s !== null && k > 0 && usable(k)) {
      const r = ratio(t, src[s]) / m
      const dlg = dialogueSplit(src[s])
      // shifted rows: from here on, each translation matches the original one row away better
      const look = (d: number) => {
        let sum = 0
        let cnt = 0
        for (let j = k; j < Math.min(k + 4, tr.length); j++) {
          const o = off(tr[j], src[j + d])
          if (src[j + d] !== undefined) {
            sum += o
            cnt++
          }
        }
        return cnt ? sum / cnt : Infinity
      }
      if ((r > 1.6 || r < 0.6 || startsQuote(t) !== startsQuote(src[s])) && (shiftedFrom < 0 || k > shiftedFrom + 3)) {
        const here = look(0)
        const later = look(1) // the translation is ahead: the original has a paragraph the translation joined
        const earlier = look(-1)
        if (here > 0.45 && Math.min(later, earlier) < here * 0.5) {
          shiftedFrom = k
          flags.push(
            earlier < later
              ? tx('מכאן והלאה השורות זזות באחת: כנראה החילוץ חיבר כאן שתי פסקאות של המקור (או שבתרגום פסקה פוצלה לשתיים).')
              : tx('מכאן והלאה השורות זזות באחת: כנראה החילוץ פיצל כאן פסקה של המקור (או שבתרגום שתי פסקאות חוברו לאחת).')
          )
        }
      }
      if (dlg > 0 && r < 0.75) {
        splitAt = dlg
        flags.push(tx('במקור יש כאן שני קטעי דיאלוג, ובתרגום הם כנראה בשתי שורות. אולי החילוץ חיבר שתי פסקאות.'))
      } else if (r < 0.65) flags.push(tx('התרגום קצר בהרבה מהמקור. אולי חסר משפט.'))
      else if (r > 1.7) flags.push(tx('התרגום ארוך בהרבה מהמקור. אולי נכנסה לכאן גם הפסקה הבאה.'))
      if (!splitAt && !flags.length && startsQuote(src[s]) !== startsQuote(t))
        flags.push(startsQuote(src[s]) ? tx('במקור זו שורת דיאלוג, ובתרגום לא. אולי השורות זזו.') : tx('בתרגום זו שורת דיאלוג, ובמקור לא. אולי השורות זזו.'))
      if (endsAsk(src[s]) && !endsAsk(t) && !/\?/.test(t.slice(-12))) flags.push(tx('במקור הפסקה נגמרת בסימן שאלה, ובתרגום לא.'))
      else if (endsShout(src[s]) && !/[!?]/.test(t.slice(-6))) flags.push(tx('במקור הפסקה נגמרת בסימן קריאה, ובתרגום לא.'))
    }
    rows.push({ k, tr: t, src: s, flags, ...(splitAt !== undefined ? { splitAt } : {}), kind: t === null ? 'un' : flags.length ? 'bad' : 'ok' })
  }
  return rows
}

/**
 * The smallest change that turns `a` into `b`: the part [from, to) of `a` to replace with `insert`.
 * Editing a paragraph from the table this way keeps the formatting of the words around the change.
 */
export function textChange(a: string, b: string): { from: number; to: number; insert: string } | null {
  if (a === b) return null
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  let q = 0
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++
  return { from: p, to: a.length - q, insert: b.slice(p, b.length - q) }
}
