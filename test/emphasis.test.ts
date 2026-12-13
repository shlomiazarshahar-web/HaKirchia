import { describe, expect, it } from 'vitest'
import { fontEmphasis, plainOf, styledParagraph, withEmphasis, type StyledPiece } from '../src/shared/emphasis'
import { changesText, findQuote, snapshotTexts, systemPrompt } from '../src/shared/review'

describe('emphasis in the text sent to Claude', () => {
  it('marks italic and bold, with spaces outside the marks', () => {
    expect(withEmphasis([{ text: 'היא אמרה ' }, { text: 'לא ', i: true }, { text: 'עכשיו' }])).toBe('היא אמרה *לא* עכשיו')
    expect(withEmphasis([{ text: 'אחת ' }, { text: 'שתיים', b: true }, { text: ' שלוש', b: true }, { text: '.' }])).toBe('אחת **שתיים שלוש**.')
    expect(withEmphasis([{ text: 'גם', b: true, i: true }, { text: ' וגם' }])).toBe('***גם*** וגם')
    expect(withEmphasis([{ text: 'רגיל' }])).toBe('רגיל')
  })
  it('keeps a footnote mark inside the emphasis and closes it at a line break', () => {
    expect(withEmphasis([{ text: 'מילה', i: true }, { text: '[^1]', keep: true }, { text: ' נטויה', i: true }])).toBe('*מילה[^1] נטויה*')
    expect(withEmphasis([{ text: 'שורה', i: true }, { text: '\n' }, { text: 'עוד', i: true }])).toBe('*שורה*\n*עוד*')
  })
  it('takes the marks off for old reviews, but not a scene break', () => {
    expect(plainOf('היא *לא* **עכשיו**')).toBe('היא לא עכשיו')
    expect(plainOf('* * *')).toBe('* * *')
  })
})

describe('quotes and changes', () => {
  it('finds a quote with or without the marks', () => {
    expect(findQuote(['היא אמרה לא עכשיו'], 'אמרה *לא* עכשיו')).toEqual({ para: 0, start: 4, end: 17 })
    expect(findQuote(['היא אמרה *לא* עכשיו'], 'אמרה לא עכשיו')).not.toBeNull()
  })
  it('a review from before the marks does not see them as changes', () => {
    const old = [{ id: 'a', title: 'פרק', paras: ['היא אמרה לא עכשיו'] }]
    expect(changesText(old, [{ id: 'a', title: 'פרק', paras: ['היא אמרה *לא* עכשיו'] }])).toBe('')
    const now = snapshotTexts([{ id: 'a', title: 'פרק', paras: ['היא אמרה *לא* עכשיו'] }])!
    expect(now[0].fmt).toBe(1)
    expect(changesText(now, [{ id: 'a', title: 'פרק', paras: ['היא אמרה לא עכשיו'] }])).not.toBe('')
  })
  it('tells Claude what the marks are', () => {
    expect(systemPrompt('')).toContain('*כך*')
  })
})

describe('emphasis in the PDF original', () => {
  it('reads it from font names', () => {
    expect(fontEmphasis('ABCDEF+Garamond-Italic')).toEqual({ b: false, i: true })
    expect(fontEmphasis('MinionPro-BoldIt')).toEqual({ b: true, i: true })
    expect(fontEmphasis('MinionPro-It')).toEqual({ b: false, i: true })
    expect(fontEmphasis('Arial,Bold')).toEqual({ b: true, i: false })
    expect(fontEmphasis('TimesNewRomanPSMT')).toEqual({ b: false, i: false })
    expect(fontEmphasis('MinionPro-Regular')).toEqual({ b: false, i: false })
    expect(fontEmphasis('Helvetica-Light')).toEqual({ b: false, i: false })
    expect(fontEmphasis('g_d0_f1', { italic: true })).toEqual({ b: false, i: true })
  })
  it('marks the pieces inside the paragraph, in order', () => {
    const box = { x: 0, y: 0, w: 300, h: 40, page: 3 }
    const pc = (str: string, i = false, cy = 10): StyledPiece => ({ str, cx: 100, cy, b: false, i })
    const pieces = new Map([[3, [pc('She said it was the end, '), pc('the', true), pc(' end of it.'), pc('outside', true, 200)]]])
    expect(styledParagraph('She said it was the end, the end of it.', [box], pieces)).toBe('She said it was the end, *the* end of it.')
    expect(styledParagraph('Nothing here.', [box], new Map([[3, [pc('Nothing here.')]]]))).toBe('Nothing here.')
  })
})
