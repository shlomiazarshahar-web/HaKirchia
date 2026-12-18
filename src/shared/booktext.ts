// Round 3.3: a chapter's text from its saved document (the JSON the docx reader returns), without the
// editor. Used where there is no window: the Claude Desktop connection (MCP), and the tests.
// Italic and bold become *…* and **…** like in the review; footnotes become [^1] marks with their text
// after the chapter.
import { withEmphasis, type Run } from './emphasis'
import type { PMNode } from './types'

const TEXTBLOCKS = new Set(['paragraph', 'heading'])

export function docParas(doc: PMNode): { paras: string[]; notes: string[] } {
  const paras: string[] = []
  const notes: string[] = []
  const walk = (n: PMNode): void => {
    if (TEXTBLOCKS.has(n.type)) {
      const runs: Run[] = []
      for (const c of n.content ?? []) {
        if (typeof c.text === 'string') runs.push({ text: c.text, b: (c.marks ?? []).some((m) => m.type === 'bold'), i: (c.marks ?? []).some((m) => m.type === 'italic') })
        else if (c.type === 'footnote') {
          notes.push(String((c.attrs as { text?: unknown } | undefined)?.text ?? '').trim())
          runs.push({ text: `[^${notes.length}]`, keep: true })
        } else if (c.type === 'hardBreak') runs.push({ text: '\n' })
      }
      paras.push(withEmphasis(runs))
      return
    }
    for (const c of n.content ?? []) walk(c)
  }
  walk(doc)
  return { paras, notes }
}

/** The chapter as one text: paragraphs, then its footnotes */
export function chapterPlain(doc: PMNode): string {
  const { paras, notes } = docParas(doc)
  const body = paras.join('\n')
  return notes.length ? `${body}\n\n${notes.map((t, i) => `[^${i + 1}] ${t}`).join('\n')}` : body
}
