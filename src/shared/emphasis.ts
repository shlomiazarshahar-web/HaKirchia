// Italic and bold in the text sent to Claude (the chapter's and the PDF original's): as markdown
// *italic* and **bold**, so Claude sees them. Quotes are found without the marks (foldText skips '*').

/** A piece of a paragraph and its emphasis. keep: stays inside the emphasis around it (a footnote mark) */
export interface Run {
  text: string
  b?: boolean
  i?: boolean
  keep?: boolean
}

/**
 * The runs as text with markdown emphasis: **bold**, *italic*, ***both***. Neighbouring runs with the
 * same emphasis share one pair, spaces at the edges stay outside the marks, and a line break closes them.
 */
export function withEmphasis(runs: Run[]): string {
  // split into words and spaces; a space is emphasised only when the words on both sides are
  type Tok = Run & { space?: boolean; br?: boolean }
  const toks: Tok[] = []
  for (const r of runs)
    for (const part of r.keep ? [r.text] : r.text.split(/(\s+)/)) {
      if (!part) continue
      if (r.keep || /\S/.test(part)) toks.push({ ...r, text: part })
      else toks.push({ text: part, space: true, br: part.includes('\n') })
    }
  const word = (k: number, d: 1 | -1): Tok | undefined => {
    for (let j = k + d; j >= 0 && j < toks.length; j += d) {
      if (toks[j].br) return undefined
      if (!toks[j].keep && !toks[j].space) return toks[j]
    }
    return undefined
  }
  let out = ''
  let b = false
  let i = false
  const set = (nb: boolean, ni: boolean) => {
    // italic is inside bold: close it first, open it last
    if (i && (!ni || nb !== b)) (out += '*'), (i = false)
    if (b && !nb) (out += '**'), (b = false)
    if (!b && nb) (out += '**'), (b = true)
    if (!i && ni) (out += '*'), (i = true)
  }
  toks.forEach((t, k) => {
    if (t.keep) return void (out += t.text)
    if (!t.space) set(!!t.b, !!t.i)
    else if (t.br) set(false, false)
    else {
      const p = word(k, -1)
      const n = word(k, 1)
      set(!!(p?.b && n?.b), !!(p?.i && n?.i))
    }
    out += t.text
  })
  set(false, false)
  return out
}

/** The text without the emphasis marks */
export function plainOf(s: string): string {
  // a line of signs only ("* * *", a scene break) is left as it is
  if (!/[^\s*]/.test(s)) return s
  return s.replace(/\*+(?=\S)|(?<=\S)\*+/g, '')
}

/**
 * Emphasis of a PDF font, from its name ("ABCDEF+Garamond-Italic", "MinionPro-BoldIt", "Arial,BoldItalic")
 * and the flags pdf.js sets for fonts it replaced.
 */
export function fontEmphasis(name: string, flags: { bold?: boolean; italic?: boolean } = {}): { b: boolean; i: boolean } {
  const n = name.replace(/^[A-Z]{6}\+/, '')
  const style = n.includes('-') || n.includes(',') ? n.slice(Math.max(n.lastIndexOf('-'), n.lastIndexOf(',')) + 1) : n
  return {
    b: !!flags.bold || /bold|black|heavy|demi|extrab|ultrab/i.test(n),
    i: !!flags.italic || /italic|oblique|kursiv|slanted/i.test(n) || /^(?:(?:semi|demi|extra|ultra)?(?:bold|light|medium|book|black|heavy|thin)?)it(?:mt)?$/i.test(style)
  }
}

/** A piece of the PDF's text that has emphasis, and where it is drawn (top-left page units) */
export interface StyledPiece {
  str: string
  /** Middle of the piece, from the top-left corner */
  cx: number
  cy: number
  b: boolean
  i: boolean
}

/**
 * The paragraph's text with the emphasis of the pieces drawn inside its boxes. Each piece is looked for
 * in the text after the previous one, so the same words elsewhere in the paragraph are not marked.
 * A paragraph without emphasis comes back exactly as it was.
 */
export function styledParagraph(text: string, boxes: { x: number; y: number; w: number; h: number; page: number }[], pieces: Map<number, StyledPiece[]>): string {
  const b = new Uint8Array(text.length)
  const it = new Uint8Array(text.length)
  let any = false
  let cursor = 0
  for (const box of boxes) {
    for (const p of pieces.get(box.page) ?? []) {
      if (p.cx < box.x - 2 || p.cx > box.x + box.w + 2 || p.cy < box.y - 2 || p.cy > box.y + box.h + 2) continue
      const s = p.str.trim().replace(/\s+/g, ' ')
      if (!s) continue
      let at = text.indexOf(s, cursor)
      let len = s.length
      // a word broken at the end of the line was joined without its hyphen
      if (at < 0 && s.endsWith('-') && s.length > 2) (at = text.indexOf(s.slice(0, -1), cursor)), (len = s.length - 1)
      if (at < 0) continue
      cursor = at + len
      if (!p.b && !p.i) continue
      any = true
      for (let k = at; k < at + len; k++) {
        if (p.b) b[k] = 1
        if (p.i) it[k] = 1
      }
    }
  }
  if (!any) return text
  const runs: Run[] = []
  for (let k = 0; k < text.length; k++) {
    const last = runs[runs.length - 1]
    if (last && !!last.b === !!b[k] && !!last.i === !!it[k]) last.text += text[k]
    else runs.push({ text: text[k], b: !!b[k], i: !!it[k] })
  }
  return withEmphasis(runs)
}
