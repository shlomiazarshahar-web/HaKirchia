// Round 20: what is sent to Claude to compare the map with the text, and how its answer is read.
import { describe, expect, it } from 'vitest'
import { emptyMap, GW, GH } from '../src/shared/maps'
import { mapFacts, mapPassages, parseMapCheck, estimateMapCheck } from '../src/shared/mapcheck'

describe('map check', () => {
  const m = emptyMap('m', 'מפת העולם', 4)
  m.heights = new Float32Array(GW * GH).fill(0.7)
  m.biomes = new Uint8Array(GW * GH).fill(6) // desert everywhere
  m.pins = [
    { id: 'a', x: 100, y: 500, sym: 'city', materialId: 'ma' },
    { id: 'b', x: 600, y: 100, sym: 'fort', name: 'מצודת הרוח' }
  ]
  m.journeys = [{ id: 'j', characterId: 'n', color: 0, mode: 'horse', stops: [{ pinId: 'a', chapterId: 'c1' }, { pinId: 'b', chapterId: 'c2' }] }]
  it('tells the places, their land, distances, directions and journeys', () => {
    const facts = mapFacts(
      m,
      [
        { pinId: 'a', name: 'ארגמן', names: ['ארגמן', 'עיר הארגמן'] },
        { pinId: 'b', name: 'מצודת הרוח', names: ['מצודת הרוח'] }
      ],
      new Map([['j', 'נועה']]),
      (id) => (id === 'c2' ? 'הדרך צפונה' : undefined)
    )
    expect(facts).toContain('רוחב המפה 600 ק"מ')
    expect(facts).toContain('ארגמן (נקרא גם: עיר הארגמן) [עיר]')
    expect(facts).toContain('סביבה: מדבר')
    expect(facts).toContain('מצודת הרוח נמצא בצפון־מזרח של ארגמן')
    expect(facts).toContain('נועה, ברכיבה (45 ק"מ ביום)')
    expect(facts).toContain('(מגיע ב"הדרך צפונה")')
  })
  it('sends only the paragraphs around a place, chapter by chapter', () => {
    const { text, cut } = mapPassages(
      [
        { id: 'c1', title: 'ראשון', paras: ['א', 'ב', 'הם יצאו מארגמן.', 'ג', 'ד', 'ה'] },
        { id: 'c2', title: 'שני', paras: ['שום מקום כאן.'] }
      ],
      ['ארגמן']
    )
    expect(text).toContain('<פרק id="c1" שם="ראשון">')
    expect(text).toContain('ב\nהם יצאו מארגמן.\nג')
    expect(text).not.toContain('ה\n')
    expect(text).not.toContain('c2')
    expect(cut).toBe(false)
  })
  it('reads the answer, dropping unknown chapters', () => {
    const r = parseMapCheck(JSON.stringify({ summary: 'סביר', findings: [{ place: 'ארגמן', chapter_id: 'zz', quote: 'q', problem: 'p', suggestion: 's', fix: 'map' }, { problem: '' }] }), new Set(['c1']))
    expect(r.summary).toBe('סביר')
    expect(r.findings).toEqual([{ place: 'ארגמן', chapterId: undefined, quote: 'q', problem: 'p', suggestion: 's', fix: 'map' }])
    expect(estimateMapCheck('claude-opus-5-5', 25000)).toBeGreaterThan(0.1)
  })
})
