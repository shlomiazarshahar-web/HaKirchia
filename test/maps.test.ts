// Feature 23 (round 19): the map data and the land tools.
import { describe, expect, it } from 'vitest'
import {
  biomeAt,
  biomeSymbols,
  biomesFromStamps,
  direction,
  firstChapters,
  journeyLegs,
  mapDocFrom,
  paintBiome,
  scaleBarLength,
  shownDistance,
  stopsUpTo,
  suggestStops,
  travelDays,
  unitsToKm,
  bump,
  bytesToHeights,
  contour,
  emptyMap,
  eraseLines,
  generateHeights,
  GH,
  GW,
  heightAt,
  heightsToBytes,
  mapDataJson,
  normalizeMapData,
  newWorld,
  pinName,
  riverToSea,
  simplify,
  smooth,
  snapToPins
} from '../src/shared/maps'

const land = (h: Float32Array, sea: number) => h.reduce((n, v) => n + (v >= sea ? 1 : 0), 0) / h.length

describe('a new world', () => {
  it('is the same for the same seed, and an island with sea around it', () => {
    const a = generateHeights(42)
    const b = generateHeights(42)
    expect(a).toEqual(b)
    expect(land(a, 0.5)).toBeGreaterThan(0.3)
    expect(land(a, 0.5)).toBeLessThan(0.6)
    // the corners are sea
    expect(a[0]).toBeLessThan(0.5)
    expect(a[GW * GH - 1]).toBeLessThan(0.5)
  })
  it('comes with forests and rivers that run to the sea', () => {
    const m = emptyMap('m1', 'עולם', 7)
    // round 20: environments instead of stamps, with symbols scattered on them
    expect(m.biomes.some((b) => b > 0)).toBe(true)
    expect(biomeSymbols(m.biomes, m.heights, m.sea, m.density).length).toBeGreaterThan(50)
    const rivers = m.lines.filter((l) => l.k === 'river')
    expect(rivers.length).toBeGreaterThan(0)
    for (const r of rivers) {
      const n = r.pts.length
      expect(heightAt(m.heights, r.pts[n - 2], r.pts[n - 1])).toBeLessThan(m.sea + 0.02)
    }
  })
  it('keeps places, names, roads and borders when the land is made again', () => {
    const m = emptyMap('m1', 'עולם', 7)
    m.pins.push({ id: 'p', x: 10, y: 10, sym: 'city', name: 'ארגמן' })
    m.lines.push({ id: 'r', k: 'road', pts: [0, 0, 10, 10] })
    const n = newWorld(m, 99)
    expect(n.seed).toBe(99)
    expect(n.pins).toHaveLength(1)
    expect(n.lines.some((l) => l.id === 'r')).toBe(true)
  })
})

describe('land brushes', () => {
  it('land stops at its limit; sea lowers', () => {
    const h = new Float32Array(GW * GH).fill(0.3)
    for (let i = 0; i < 20; i++) bump(h, 500, 320, 20, 0.2, 0.6)
    expect(heightAt(h, 500, 320)).toBeCloseTo(0.6, 2)
    bump(h, 500, 320, 20, -0.5)
    expect(heightAt(h, 500, 320)).toBeLessThan(0.2)
    // far away nothing changed
    expect(heightAt(h, 100, 100)).toBeCloseTo(0.3, 5)
  })
  it('smoothing brings a spike down', () => {
    const h = new Float32Array(GW * GH).fill(0.3)
    h[160 * GW + 250] = 1
    smooth(h, 501, 321, 10, 1)
    expect(h[160 * GW + 250]).toBeLessThan(0.8)
  })
})

describe('coast lines', () => {
  it('a raised square has a closed coast around it', () => {
    const h = new Float32Array(GW * GH).fill(0.3)
    for (let y = 100; y < 120; y++) for (let x = 100; x < 120; x++) h[y * GW + x] = 0.8
    const segs = contour(h, 0.5)
    expect(segs.length / 4).toBe(80) // 4 sides × 20 cells
    for (let i = 0; i < segs.length; i += 2) {
      expect(segs[i]).toBeGreaterThan(195)
      expect(segs[i]).toBeLessThan(245)
    }
  })
})

describe('lines', () => {
  it('simplify keeps the ends and drops points on a straight stretch', () => {
    expect(simplify([0, 0, 5, 0, 10, 0, 15, 0, 20, 5], 0.5)).toEqual([0, 0, 15, 0, 20, 5])
  })
  it('erasing in the middle cuts a line in two', () => {
    const lines = [{ id: 'a', k: 'road' as const, pts: [0, 0, 10, 0, 20, 0, 30, 0, 40, 0, 50, 0] }]
    const out = eraseLines(lines, 30, 1, 3)
    expect(out).toHaveLength(2)
    // the cut follows the brush, not just the corners
    expect(out[0].pts.slice(0, 6)).toEqual([0, 0, 10, 0, 20, 0])
    expect(out[0].pts.at(-2)).toBeGreaterThan(26)
    expect(out[0].pts.at(-2)).toBeLessThan(28)
    expect(out[1].pts.at(-2)).toBe(50)
    expect(out[1].pts[0]).toBeGreaterThan(32)
    expect(eraseLines(lines, 25, 50, 6)).toBe(lines)
    // a long straight segment is cut where the brush crosses it
    const long = eraseLines([{ id: 'b', k: 'border' as const, pts: [0, 0, 200, 0] }], 100, 0, 5)
    expect(long).toHaveLength(2)
    expect(long[0].pts).toEqual([0, 0].concat(long[0].pts.slice(2)))
    expect(long[1].pts.slice(-2)).toEqual([200, 0])
  })
  it('a river stops at the sea, and one drawn from the sea is turned around', () => {
    const h = new Float32Array(GW * GH).fill(0.3)
    for (let y = 0; y < GH; y++) for (let x = 0; x < 250; x++) h[y * GW + x] = 0.7 // land is x < 500
    const out = riverToSea([100, 300, 400, 300, 600, 300, 800, 300], h, 0.5)
    expect(out.length).toBe(6)
    expect(out[4]).toBeGreaterThan(490)
    expect(out[4]).toBeLessThan(505)
    const back = riverToSea([800, 300, 600, 300, 400, 300, 100, 300], h, 0.5)
    expect(back.slice(0, 2)).toEqual([100, 300])
    expect(riverToSea([600, 300, 800, 300], h, 0.5)).toEqual([])
  })
  it('roads snap their ends to a near place', () => {
    const pins = [{ id: 'p', x: 100, y: 100, sym: 'city' as const }]
    expect(snapToPins([95, 104, 200, 200], pins)).toEqual([100, 100, 200, 200])
  })
})

describe('on disk', () => {
  it('heights travel through 16 bits closely', () => {
    const h = generateHeights(3)
    const back = bytesToHeights(heightsToBytes(h))
    let worst = 0
    for (let i = 0; i < h.length; i++) worst = Math.max(worst, Math.abs(back[i] - h[i]))
    expect(worst).toBeLessThan(1e-4)
  })
  it('the JSON goes and comes back; a broken file still opens', () => {
    const m = emptyMap('m1', 'מפת העולם', 5)
    m.pins.push({ id: 'p', x: 1, y: 2, sym: 'port', materialId: 'mat' })
    m.labels.push({ id: 'l', k: 'sea', text: 'ים הערבה', x: 3, y: 4, size: 20, arc: 0, angle: 0 })
    m.journeys.push({ id: 'j', characterId: 'c', color: 2, mode: 'horse', stops: [{ pinId: 'p', chapterId: 'ch1' }, { pinId: 'gone' }] })
    m.scale = { km: 900, unit: 'mi', speeds: { foot: 30, horse: 50, ship: 100 } }
    const { heights: _h, biomes: _b, ...data } = m
    const back = normalizeMapData(JSON.parse(JSON.stringify(mapDataJson(data))), 'x')
    expect(back.name).toBe('מפת העולם')
    expect(back.pins).toEqual([{ id: 'p', x: 1, y: 2, sym: 'port', materialId: 'mat', name: undefined }])
    expect(back.labels[0].text).toBe('ים הערבה')
    expect(back.legacyStamps).toBeUndefined()
    // a stop at a place that is not on the map is dropped
    expect(back.journeys).toEqual([{ id: 'j', characterId: 'c', name: undefined, color: 2, mode: 'horse', stops: [{ pinId: 'p', chapterId: 'ch1' }] }])
    expect(back.scale).toEqual(m.scale)
    const broken = normalizeMapData({ pins: [{ x: 5, y: 5, sym: 'dragon' }], stamps: [['unicorn', 1, 2, 1]], sea: 9, journeys: [{ mode: 'dragon', color: 40 }] }, 'שם')
    expect(broken.name).toBe('שם')
    expect(broken.pins[0].sym).toBe('dot')
    expect(broken.legacyStamps).toBeUndefined()
    expect(broken.sea).toBe(0.8)
    expect(broken.journeys[0]).toMatchObject({ mode: 'foot', color: 5, stops: [] })
    expect(broken.scale.km).toBe(600)
  })
  it('a pin linked to a page shows the page name', () => {
    expect(pinName({ id: 'p', x: 0, y: 0, sym: 'dot', materialId: 'm', name: 'ישן' }, [{ id: 'm', name: 'ארגמן' }])).toBe('ארגמן')
    expect(pinName({ id: 'p', x: 0, y: 0, sym: 'dot', materialId: 'gone', name: 'ישן' }, [])).toBe('ישן')
  })
})

describe('round 20: environments', () => {
  it('a new world has cold in the north and several kinds of land', () => {
    const m = emptyMap('m', 'עולם', 11)
    const kinds = new Set(m.biomes)
    expect(kinds.size).toBeGreaterThan(4)
    // snow lies further north (smaller y) than desert
    const meanY = (code: number) => {
      let n = 0
      let sum = 0
      for (let i = 0; i < m.biomes.length; i++)
        if (m.biomes[i] === code) {
          n++
          sum += Math.floor(i / GW)
        }
      return n ? sum / n : NaN
    }
    expect(meanY(7)).toBeLessThan(meanY(6))
  })
  it('the brush paints an environment, and symbols follow it but not on the sea', () => {
    const h = new Float32Array(GW * GH).fill(0.6)
    for (let i = 0; i < GW * GH; i++) if (i % GW > GW / 2) h[i] = 0.3 // the east half is sea
    const b = new Uint8Array(GW * GH)
    paintBiome(b, 500, 320, 200, 6)
    expect(biomeAt(b, 500, 320)).toBe('desert')
    expect(biomeAt(b, 100, 320)).toBe('none')
    const syms = biomeSymbols(b, h, 0.5, 0.5)
    expect(syms.length).toBeGreaterThan(5)
    expect(syms.every((s) => s.k === 'desert' && s.x < 505)).toBe(true)
    // more density, more symbols
    expect(biomeSymbols(b, h, 0.5, 1).length).toBeGreaterThan(biomeSymbols(b, h, 0.5, 0).length)
  })
  it('a round 19 map keeps its forests as environments', () => {
    const b = biomesFromStamps([
      { k: 'tree', x: 100, y: 100, s: 1 },
      { k: 'dune', x: 700, y: 300, s: 1 },
      { k: 'hill', x: 400, y: 400, s: 1 }
    ])
    expect(biomeAt(b, 100, 100)).toBe('forest')
    expect(biomeAt(b, 700, 300)).toBe('desert')
    expect(biomeAt(b, 400, 400)).toBe('none')
    const m = emptyMap('m', 'x', 3)
    const { heights: _h, biomes: _b, ...data } = m
    const d = mapDocFrom({ ...data, legacyStamps: [{ k: 'pine', x: 50, y: 50, s: 1 }] }, heightsToBytes(m.heights), null)
    expect(biomeAt(d.biomes, 50, 50)).toBe('pine')
  })
})

describe('round 20: distances and journeys', () => {
  const scale = { km: 600, unit: 'km' as const, speeds: { foot: 25, horse: 45, ship: 120 } }
  it('turns map units into km, miles and days', () => {
    expect(unitsToKm(500, scale)).toBe(300)
    expect(shownDistance(300, scale)).toBe(300)
    expect(shownDistance(160.9344, { unit: 'mi' })).toBe(100)
    expect(travelDays(100, 45)).toBe(2)
    expect(travelDays(5, 45)).toBe(0.5)
    const bar = scaleBarLength(scale)
    expect([50, 100, 200]).toContain(bar.value)
    expect(bar.units).toBeCloseTo((bar.value * 1000) / 600)
    expect(direction(0, 100, 0, 0)).toBe('N')
    expect(direction(0, 0, 100, 100)).toBe('SE')
  })
  it('a journey follows a road drawn between its places', () => {
    const pins = [
      { id: 'a', x: 0, y: 0, sym: 'city' as const },
      { id: 'b', x: 100, y: 0, sym: 'city' as const },
      { id: 'c', x: 100, y: 100, sym: 'city' as const }
    ]
    const road = { id: 'r', k: 'road' as const, pts: [100, 0, 50, 40, 0, 0] }
    const legs = journeyLegs({ id: 'j', color: 0, mode: 'foot', stops: [{ pinId: 'a' }, { pinId: 'b' }, { pinId: 'c', chapterId: 'ch3' }] }, pins, [road])
    expect(legs).toHaveLength(2)
    expect(legs[0].pts).toEqual([0, 0, 50, 40, 100, 0]) // the road, turned around
    expect(legs[0].len).toBeCloseTo(2 * Math.hypot(50, 40))
    expect(legs[1].pts).toEqual([100, 0, 100, 100])
    expect(legs[1].chapterId).toBe('ch3')
    const index = new Map([
      ['ch1', 0],
      ['ch3', 2]
    ])
    const j = { id: 'j', color: 0, mode: 'foot' as const, stops: [{ pinId: 'a', chapterId: 'ch1' }, { pinId: 'b' }, { pinId: 'c', chapterId: 'ch3' }] }
    expect(stopsUpTo(j, index, 1).map((s) => s.pinId)).toEqual(['a', 'b'])
    expect(stopsUpTo(j, index, null)).toHaveLength(3)
  })
  it('finds when places first appear, and a character\'s journey in the text', () => {
    const chapters = [
      { id: 'c1', paras: ['נועה יצאה מארגמן עם שחר.', 'הדרך הייתה ארוכה.'] },
      { id: 'c2', paras: ['בינתיים, בתל־שחר, איש לא חיכה.'] },
      { id: 'c3', paras: ['נועה הגיעה לתל־שחר עייפה.', 'שם, בתל־שחר, נחה.'] },
      { id: 'c4', paras: ['נועה חזרה. בדרך נזכרה בארגמן, ובארגמן חיכו לה.'] },
      // a tie: the place she was not at before wins (she moved)
      { id: 'c5', paras: ['מארגמן המשיכה נועה אל תל־שחר.'] }
    ]
    const places = [
      { pinId: 'a', names: ['ארגמן'] },
      { pinId: 't', names: ['תל־שחר'] }
    ]
    expect(firstChapters(places.map((p) => ({ id: p.pinId, names: p.names })), chapters)).toEqual(
      new Map([
        ['a', 0],
        ['t', 1]
      ])
    )
    expect(suggestStops(['נועה'], places, chapters)).toEqual([
      { pinId: 'a', chapterId: 'c1' },
      { pinId: 't', chapterId: 'c3' },
      { pinId: 'a', chapterId: 'c4' },
      { pinId: 't', chapterId: 'c5' }
    ])
  })
})

describe('line clearance (rivers and roads cut through symbols)', () => {
  it('marks cells near a line and nothing far away', async () => {
    const { lineClearance, onClearance } = await import('../src/shared/maps')
    const mask = lineClearance([{ pts: [100, 100, 300, 100], r: 4 }])
    expect(onClearance(mask, [[200, 101]])).toBe(true)
    expect(onClearance(mask, [[200, 120]])).toBe(false)
    expect(onClearance(mask, [[500, 100]])).toBe(false)
    expect(onClearance(mask, [[200, 130], [150, 98]])).toBe(true)
  })
})
