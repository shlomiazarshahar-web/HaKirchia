// Feature 23 (round 19): the map data and the land tools.
import { describe, expect, it } from 'vitest'
import {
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
    expect(m.stamps.length).toBeGreaterThan(50)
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
    expect(out[0].pts).toEqual([0, 0, 10, 0, 20, 0])
    expect(out[1].pts).toEqual([40, 0, 50, 0])
    expect(eraseLines(lines, 25, 50, 6)).toBe(lines)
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
    const { heights: _h, ...data } = m
    const back = normalizeMapData(JSON.parse(JSON.stringify(mapDataJson(data))), 'x')
    expect(back.name).toBe('מפת העולם')
    expect(back.pins).toEqual([{ id: 'p', x: 1, y: 2, sym: 'port', materialId: 'mat', name: undefined }])
    expect(back.labels[0].text).toBe('ים הערבה')
    expect(back.stamps.length).toBe(m.stamps.length)
    const broken = normalizeMapData({ pins: [{ x: 5, y: 5, sym: 'dragon' }], stamps: [['unicorn', 1, 2, 1]], sea: 9 }, 'שם')
    expect(broken.name).toBe('שם')
    expect(broken.pins[0].sym).toBe('dot')
    expect(broken.stamps).toEqual([])
    expect(broken.sea).toBe(0.8)
  })
  it('a pin linked to a page shows the page name', () => {
    expect(pinName({ id: 'p', x: 0, y: 0, sym: 'dot', materialId: 'm', name: 'ישן' }, [{ id: 'm', name: 'ארגמן' }])).toBe('ארגמן')
    expect(pinName({ id: 'p', x: 0, y: 0, sym: 'dot', materialId: 'gone', name: 'ישן' }, [])).toBe('ישן')
  })
})
