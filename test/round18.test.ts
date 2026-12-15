// Round 18 (v2.7.0): feature 75 bilingual table, feature 79 mechanical proofreading, feature 69 Word comments.
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { applySourceFixes, chapterRange, fixStructure, sourceFixes, type SourcePara } from '../src/shared/translation'
import { bilingualRows, dialogueSplit, textChange } from '../src/shared/bilingual'
import { ignoreKey, jsonBlocks, proofChapter, proofParagraph } from '../src/shared/proof'
import { commentNoteText, placeComment, readWordComments } from '../src/shared/comments'

const para = (page: number, i: number, text: string): SourcePara => ({ ref: { page, para: i }, text, boxes: [{ page, x: 10, y: 100 + i * 40, w: 300, h: 30 }], size: 10 })

describe('feature 75: fixing the paragraphs of the original by hand', () => {
  const paras = [para(1, 0, 'Chapter One'), para(1, 1, '"Is it far?" Ilsa asked. "Far enough," said the guide.'), para(1, 2, 'Tomas laughed,'), para(1, 3, 'but there was nothing in it.'), para(2, 0, 'The end.')]

  it('splits a paragraph where asked, each piece with its own ref and part of the box', () => {
    const at = paras[1].text.indexOf('"Far')
    const { paras: out, map } = applySourceFixes(paras, { splits: [{ ref: { page: 1, para: 1 }, at }] })
    expect(out.map((p) => p.text)).toEqual(['Chapter One', '"Is it far?" Ilsa asked.', '"Far enough," said the guide.', 'Tomas laughed,', 'but there was nothing in it.', 'The end.'])
    expect(out[2].ref).toEqual({ page: 1, para: 1, sub: 1 })
    expect(out[2].splitAt).toEqual({ ref: { page: 1, para: 1 }, at })
    expect(out[1].boxes[0].h + out[2].boxes[0].h).toBeCloseTo(30)
    expect(out[2].boxes[0].y).toBeGreaterThan(out[1].boxes[0].y)
    expect(map).toEqual([0, 1, 3, 4, 5])
  })

  it('joins a paragraph with the next one, and can be undone by its ref', () => {
    const { paras: out, map } = applySourceFixes(paras, { joins: [{ page: 1, para: 2 }] })
    expect(out.map((p) => p.text)).toEqual(['Chapter One', paras[1].text, 'Tomas laughed, but there was nothing in it.', 'The end.'])
    expect(out[2].joined).toEqual([{ page: 1, para: 2 }])
    expect(out[2].boxes).toHaveLength(2)
    expect(map).toEqual([0, 1, 2, 2, 3])
  })

  it('chapter ranges and chapter starts follow the fixes', () => {
    const st = { paras, scenes: [{ page: 1, y: 0, after: 3, kind: 'signs' as const }], chapters: [0, 4], candidates: [0, 4] }
    const fixes = sourceFixes({ a: { pdf: 'x.pdf', joins: [{ page: 1, para: 2 }] }, b: { pdf: 'other.pdf', joins: [{ page: 1, para: 0 }] } }, 'x.pdf')
    expect(fixes.joins).toEqual([{ page: 1, para: 2 }])
    const fixed = fixStructure(st, fixes)
    expect(fixed.chapters).toEqual([0, 3])
    expect(fixed.scenes[0].after).toBe(2)
    expect(chapterRange(fixed.paras, { start: { page: 1, para: 1 }, end: { page: 1, para: 3 } })).toEqual([1, 2])
    // an end set on a split piece
    const split = applySourceFixes(paras, { splits: [{ ref: { page: 1, para: 1 }, at: 25 }] }).paras
    expect(chapterRange(split, { start: { page: 1, para: 1, sub: 1 } })[0]).toBe(2)
  })
})

describe('feature 75: rows of the table', () => {
  const S = ['Chapter Seven', 'The caravan left Merrow before dawn, while the lamps of the harbor still burned like low stars.', 'Ilsa rode at the back. She did not trust the guide, and she did not trust the road, and most of all she did not trust how quiet her brother had been.', '“Is it far?” Ilsa asked. “Far enough,” said the guide.', 'Tomas laughed, but there was nothing in it, nothing at all.', 'That night they camped in the lee of a dune, and nobody spoke of the well.']
  const T = ['פרק שביעי', 'השיירה יצאה ממרו לפני עלות השחר, כשפנסי הנמל עוד בערו כמו כוכבים נמוכים.', 'אילסה רכבה בסוף השיירה. היא לא בטחה במורה הדרך, ולא בדרך, ויותר מכול לא בטחה בשתיקה של אחיה.', '„זה רחוק?“ שאלה אילסה.', '„רחוק מספיק,“ אמר מורה הדרך.']
  const rows = bilingualRows(T, S)

  it('pairs paragraph with paragraph, the untranslated ones last', () => {
    expect(rows).toHaveLength(6)
    expect(rows[5]).toMatchObject({ tr: null, src: 5, kind: 'un' })
    expect(rows[1].kind).toBe('ok')
  })
  it('marks two dialogue lines the extraction joined, with a place to split', () => {
    expect(rows[3].kind).toBe('bad')
    expect(rows[3].splitAt).toBe(S[3].indexOf('“Far'))
    expect(rows[4].kind).toBe('bad')
  })
  it('finds the second line of dialogue', () => {
    expect(dialogueSplit('"Go," he said. "Now."')).toBe(15)
    expect(dialogueSplit('No dialogue here at all.')).toBe(-1)
  })
  it('a translation with more paragraphs than the original is marked', () => {
    expect(bilingualRows(['t', 'a', 'b'], ['T', 'A'])[2].flags.length).toBe(1)
  })
  it('the smallest change keeps the words around it', () => {
    expect(textChange('שלום עולם', 'שלום עולם!')).toEqual({ from: 9, to: 9, insert: '!' })
    expect(textChange('abc', 'abc')).toBeNull()
    expect(textChange('aXc', 'ac')).toEqual({ from: 1, to: 2, insert: '' })
  })
})

describe('feature 79: mechanical proofreading', () => {
  const kinds = (t: string, o = {}) => proofParagraph(t, o).map((i) => i.kind)
  it('double space and a space before punctuation, with fixes', () => {
    const is = proofParagraph('הוא הלך  הביתה , ושתק.')
    expect(is.map((i) => i.kind)).toEqual(['double-space', 'space-before'])
    expect(is[1].fix).toBe(',')
    expect(kinds('רגע ... ואז הלך.')).toEqual([])
  })
  it('quotes: gershayim are not quotes; a quotation going on to the next paragraph is fine', () => {
    expect(kinds('הוא שירת בצה"ל שלוש שנים.')).toEqual([])
    expect(kinds('שילם 40 ש"ח למנכ"ל.')).toEqual([])
    // a quotation right after a prefix letter
    expect(kinds('הוא קרא ל"כוכב" בשמו.')).toEqual([])
    expect(kinds('היא אמרה ו"זה" הכול.')).toEqual([])
    expect(kinds('הם ראו את ה"דבר" ואת ה"שם".')).toEqual([])
    expect(kinds('"בוא הנה, אמר לו.')).toEqual(['unclosed'])
    expect(kinds('"בוא הנה, אמר לו.', { nextStartsQuote: true })).toEqual([])
    expect(kinds('„זה רחוק?“ שאלה.')).toEqual([])
    expect(kinds('היא (כמובן לא ידעה.')).toEqual(['unclosed'])
  })
  it('a word twice in a row, but not words said twice on purpose', () => {
    const is = proofParagraph('הוא ראה את את הבית.')
    expect(is.map((i) => i.kind)).toEqual(['doubled-word'])
    expect(is[0].fix).toBe('את')
    expect(kinds('הם הלכו לאט לאט הביתה.')).toEqual([])
    expect(kinds('את אתם רואים.')).toEqual([])
  })
  it('a paragraph without punctuation at its end (headings and short lines are left alone)', () => {
    expect(kinds('הם הלכו הביתה בשקט')).toEqual(['no-end'])
    expect(kinds('הם הלכו הביתה,')).toEqual(['no-end'])
    expect(kinds('הם הלכו הביתה בשקט', { heading: true })).toEqual([])
    expect(kinds('פרק שני')).toEqual([])
    expect(kinds('"לא עכשיו," אמרה, "אולי מחר."')).toEqual([])
    expect(kinds('והוא אמר —')).toEqual([])
  })
  it('ignored issues stay ignored', () => {
    const paras = [{ text: 'אחת  שתיים שלוש.' }, { text: 'ארבע חמש שש' }]
    const all = proofChapter(paras)
    expect(all).toHaveLength(2)
    const key = ignoreKey(all[0], paras[0].text)
    expect(proofChapter(paras, new Set([key]))).toHaveLength(1)
  })
  it('reads the text blocks of a saved chapter, scene breaks left out', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'א ב' }, { type: 'footnote' }, { type: 'text', text: ' ג.' }] }, { type: 'paragraph', content: [{ type: 'text', text: '* * *' }] }, { type: 'heading', content: [{ type: 'text', text: 'כותרת' }] }] }
    expect(jsonBlocks(doc)).toEqual([{ text: 'א ב ג.', heading: false }, { text: 'כותרת', heading: true }])
  })
})

/** A small Word file with comments, the way Word writes them */
async function docxWithComments(): Promise<Uint8Array> {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"'
  const zip = new JSZip()
  zip.file(
    'word/document.xml',
    `<?xml version="1.0"?><w:document ${W}><w:body>
<w:p><w:r><w:t xml:space="preserve">השיירה יצאה לפני </w:t></w:r><w:commentRangeStart w:id="1"/><w:r><w:t>עלות השחר</w:t></w:r><w:commentRangeEnd w:id="1"/><w:r><w:commentReference w:id="1"/></w:r><w:r><w:t xml:space="preserve">, כשהפנסים עוד בערו.</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">אילסה רכבה </w:t></w:r><w:commentRangeStart w:id="3"/><w:r><w:t>בסוף השיירה הארוכה</w:t></w:r><w:commentRangeEnd w:id="3"/><w:r><w:t xml:space="preserve"> ולא בטחה במורה הדרך.</w:t></w:r></w:p>
<w:p><w:r><w:t>משפט שנמחק מהספר מאז ולא קיים יותר בשום מקום.</w:t></w:r><w:commentRangeStart w:id="4"/><w:commentRangeEnd w:id="4"/><w:r><w:commentReference w:id="4"/></w:r></w:p>
</w:body></w:document>`
  )
  zip.file(
    'word/comments.xml',
    `<?xml version="1.0"?><w:comments ${W}>
<w:comment w:id="1" w:author="דנה" w:date="2026-12-01T10:00:00Z"><w:p w14:paraId="A1"><w:r><w:t>יפה מאוד!</w:t></w:r></w:p></w:comment>
<w:comment w:id="2" w:author="שלומי" w:date="2026-12-01T11:00:00Z"><w:p w14:paraId="A2"><w:r><w:t>תודה</w:t></w:r></w:p></w:comment>
<w:comment w:id="3" w:author="דנה"><w:p w14:paraId="A3"><w:r><w:t>לא ברור איפה היא</w:t></w:r></w:p></w:comment>
<w:comment w:id="4" w:author="דנה"><w:p w14:paraId="A4"><w:r><w:t>מיותר</w:t></w:r></w:p></w:comment>
</w:comments>`
  )
  zip.file('word/commentsExtended.xml', `<?xml version="1.0"?><w15:commentsEx ${W}><w15:commentEx w15:paraId="A1" w15:done="0"/><w15:commentEx w15:paraId="A2" w15:paraIdParent="A1" w15:done="0"/></w15:commentsEx>`)
  return zip.generateAsync({ type: 'uint8array' })
}

describe('feature 69: comments from a beta reader', () => {
  it('reads each comment with its words, the words around them, and its replies', async () => {
    const cs = await readWordComments(await docxWithComments())
    expect(cs).toHaveLength(3)
    expect(cs[0]).toMatchObject({ author: 'דנה', quote: 'עלות השחר', before: 'השיירה יצאה לפני ', after: ', כשהפנסים עוד בערו.' })
    expect(cs[0].text).toBe('יפה מאוד!\n↩ שלומי: תודה')
    expect(cs[2].quote).toBe('')
  })

  it('finds the place in the book as it is now, also after the text changed', async () => {
    const cs = await readWordComments(await docxWithComments())
    const chapters = [
      { id: 'c1', paras: ['פרק ראשון', 'השיירה יצאה ממרו לפני עלות השחר, כשהפנסים עוד בערו.', 'אילסה רכבה בסוף השיירה, ולא בטחה במורה הדרך ולא בדרך.'] },
      { id: 'c2', paras: ['פרק שני', 'עלות השחר הגיעה.'] }
    ]
    const a = placeComment(cs[0], chapters)
    expect(a).toMatchObject({ chapterId: 'c1', para: 1, how: 'exact' })
    expect(chapters[0].paras[1].slice(a.from, a.to)).toBe('עלות השחר')
    const b = placeComment(cs[1], chapters)
    expect(b).toMatchObject({ chapterId: 'c1', para: 2, how: 'near' })
    expect(chapters[0].paras[2].slice(b.from, b.to)).toBe('בסוף השיירה')
    expect(placeComment(cs[2], chapters).how).toBe('none')
    expect(commentNoteText(cs[1], 'near')).toContain('בסוף השיירה הארוכה')
    expect(commentNoteText(cs[0], 'exact').startsWith('דנה: ')).toBe(true)
  })

  it('a file without comments gives none', async () => {
    const zip = new JSZip()
    zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>')
    expect(await readWordComments(await zip.generateAsync({ type: 'uint8array' }))).toEqual([])
  })
})
