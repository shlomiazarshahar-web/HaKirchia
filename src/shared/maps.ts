// Feature 23 (round 19): fantasy maps. The land is made by an algorithm in the app (no image AI):
// a height grid from seeded noise, then hand tools change it. Everything on the map is data
// (heights, symbols, lines, places, names), so the style can change at any moment and a place can
// be a background page of the book. Pure functions only: the drawing is in the window
// (renderer/mapdraw.ts) and the files in the main process (main/maps.ts).

import { matchAll, type ChapterText } from './background'

export const MAPS_DIR = 'מפות'
/** The map in map units (the drawing scales it to the window) */
export const MAP_W = 1000
export const MAP_H = 640
/** The height grid: one cell is 2×2 map units */
export const GW = 500
export const GH = 320
export const CELL = MAP_W / GW

export type MapStyle = 'parchment' | 'color' | 'ink'
export const MAP_STYLES: MapStyle[] = ['parchment', 'color', 'ink']

export type LayerId = 'relief' | 'image' | 'biomes' | 'features' | 'rivers' | 'roads' | 'borders' | 'journeys' | 'labels' | 'pins' | 'scale'
export const LAYER_IDS: LayerId[] = ['relief', 'image', 'biomes', 'features', 'rivers', 'roads', 'borders', 'journeys', 'labels', 'pins', 'scale']

/**
 * Round 20: environments (biomes). Each cell of the grid has one; the land takes its colour and its
 * symbols are scattered by the app. Mountains and hills come from the height, in any environment.
 * The number stored in the grid is the index in BIOMES ('none' = plain land, no symbols).
 */
export type Biome = 'none' | 'grass' | 'forest' | 'pine' | 'jungle' | 'steppe' | 'desert' | 'snow' | 'swamp'
export const BIOMES: Biome[] = ['none', 'grass', 'forest', 'pine', 'jungle', 'steppe', 'desert', 'snow', 'swamp']
export const biomeCode = (b: Biome): number => BIOMES.indexOf(b)

/** Round 19's symbols, painted one by one; read from older files and turned into environments */
export type StampKind = 'tree' | 'pine' | 'hill' | 'swamp' | 'dune'
export const STAMP_KINDS: StampKind[] = ['tree', 'pine', 'hill', 'swamp', 'dune']
export interface Stamp {
  k: StampKind
  x: number
  y: number
  /** size factor, about 0.7–1.3 */
  s: number
}

export type LineKind = 'river' | 'road' | 'path' | 'border'
export const LINE_KINDS: LineKind[] = ['river', 'road', 'path', 'border']
export interface MapLine {
  id: string
  k: LineKind
  /** x0, y0, x1, y1… in map units */
  pts: number[]
}

/** The symbol of a place on the map */
export type PinSym = 'dot' | 'city' | 'village' | 'fort' | 'tower' | 'port' | 'ruin' | 'cave' | 'bridge'
export const PIN_SYMS: PinSym[] = ['dot', 'city', 'village', 'fort', 'tower', 'port', 'ruin', 'cave', 'bridge']
export interface MapPin {
  id: string
  x: number
  y: number
  sym: PinSym
  /** A place page of the book (its name is the pin's name, and follows a rename) */
  materialId?: string
  /** The name when the pin has no page */
  name?: string
}

/** region: a realm or a mountain range, on an arc; sea: spaced letters; note: private, not exported */
export type LabelKind = 'region' | 'sea' | 'note'
export const LABEL_KINDS: LabelKind[] = ['region', 'sea', 'note']
export interface MapLabel {
  id: string
  k: LabelKind
  text: string
  x: number
  y: number
  /** letter size in map units */
  size: number
  /** -1…1: how much the line of letters bends (0 = straight, positive = like a hill) */
  arc: number
  /** degrees */
  angle: number
  font?: string
}

export interface MapBackground {
  /** File in the maps folder */
  file: string
  /** 0…1 */
  opacity: number
}

/** How fast the characters travel, in km a day */
export type TravelMode = 'foot' | 'horse' | 'ship'
export const TRAVEL_MODES: TravelMode[] = ['foot', 'horse', 'ship']
export const DEFAULT_SPEEDS: Record<TravelMode, number> = { foot: 25, horse: 45, ship: 120 }

export interface MapScale {
  /** How wide the whole map is, in km */
  km: number
  /** Shown in km or in miles */
  unit: 'km' | 'mi'
  speeds: Record<TravelMode, number>
}
export const DEFAULT_SCALE: MapScale = { km: 600, unit: 'km', speeds: { ...DEFAULT_SPEEDS } }

/** A stop on a journey: a place on the map, and the chapter the character gets there in */
export interface JourneyStop {
  pinId: string
  chapterId?: string
}

/** Round 20: the way a character goes, from place to place, chapter by chapter */
export interface Journey {
  id: string
  /** The character's page; its name is the journey's name */
  characterId?: string
  /** The name when there is no page */
  name?: string
  /** Index in the journey colours */
  color: number
  mode: TravelMode
  stops: JourneyStop[]
}
export const JOURNEY_COLORS = 6

export interface MapDoc {
  id: string
  name: string
  seed: number
  /** Sea level, 0…1: heights under it are sea */
  sea: number
  style: MapStyle
  layers: Record<LayerId, boolean>
  /** GW × GH, 0…1 */
  heights: Float32Array
  /** GW × GH, index in BIOMES */
  biomes: Uint8Array
  /** How many environment symbols, 0…1 */
  density: number
  lines: MapLine[]
  pins: MapPin[]
  labels: MapLabel[]
  journeys: Journey[]
  scale: MapScale
  bg?: MapBackground
  /** The last check against the book's text (Claude) */
  check?: MapCheckResult
}

/** Round 20: what Claude found when comparing the map with the text */
export interface MapFinding {
  /** The place (or journey) it is about */
  place: string
  chapterId?: string
  /** Exact words from the chapter, to jump to */
  quote: string
  problem: string
  suggestion: string
  /** Which side should probably change */
  fix: 'map' | 'text' | 'either'
}
export interface MapCheckResult {
  at: number
  summary: string
  findings: MapFinding[]
  /** Dollars */
  cost: number
  /** Feature 80: ran on the writer's subscription */
  sub?: boolean
}

/** A map as listed (the files are read whole only when opened) */
export interface MapInfo {
  id: string
  name: string
}

export const DEFAULT_LAYERS: Record<LayerId, boolean> = { relief: true, image: true, biomes: true, features: true, rivers: true, roads: true, borders: true, journeys: true, labels: true, pins: true, scale: true }

// ---------------------------------------------------------------------------
// Noise (the same seed gives the same world on every computer)
// ---------------------------------------------------------------------------

export function hash2(ix: number, iy: number, s: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(s + 1, 2246822519)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

function noise(x: number, y: number, s: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const a = hash2(xi, yi, s)
  const b = hash2(xi + 1, yi, s)
  const c = hash2(xi, yi + 1, s)
  const d = hash2(xi + 1, yi + 1, s)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

export function fbm(x: number, y: number, s: number, octaves = 5): number {
  let a = 0.5
  let f = 1
  let sum = 0
  let n = 0
  for (let o = 0; o < octaves; o++) {
    sum += a * noise(x * f, y * f, s + o * 17)
    n += a
    a *= 0.5
    f *= 2.03
  }
  return sum / n
}

/** A small seeded random generator (mulberry32) */
export function rng(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t = (t + 0x6d2b79f5) >>> 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

export const newId = (): string => Math.random().toString(36).slice(2, 10)

// ---------------------------------------------------------------------------
// Heights
// ---------------------------------------------------------------------------

/** An island world: about 44% land at sea level 0.5, the rest sea around it */
export function generateHeights(seed: number): Float32Array {
  const raw = new Float32Array(GW * GH)
  for (let y = 0; y < GH; y++)
    for (let x = 0; x < GW; x++) {
      const dx = (x / GW - 0.5) * 2
      const dy = (y / GH - 0.5) * 2
      const d = dx * dx * 0.9 + dy * dy * 1.25
      raw[y * GW + x] = fbm(x / 75, y / 75, seed) + fbm(x / 24, y / 24, seed + 99) * 0.22 - d * 0.5
    }
  // spread the values by their quantiles, so every seed has a similar amount of land and high mountains
  const smp: number[] = []
  for (let i = 0; i < raw.length; i += 7) smp.push(raw[i])
  smp.sort((p, q) => p - q)
  const q = (t: number) => smp[Math.floor(t * (smp.length - 1))]
  const lo = q(0.02)
  const mid = q(0.56)
  const hi = q(0.995)
  const h = new Float32Array(GW * GH)
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i]
    h[i] = r >= mid ? 0.5 + 0.5 * Math.min(1, (r - mid) / (hi - mid)) : 0.5 - 0.5 * Math.min(1, (mid - r) / (mid - lo))
  }
  return h
}

/** Height at a point in map units (bilinear) */
export function heightAt(h: Float32Array, x: number, y: number): number {
  const fx = Math.min(GW - 1.001, Math.max(0, x / CELL - 0.5))
  const fy = Math.min(GH - 1.001, Math.max(0, y / CELL - 0.5))
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const i = y0 * GW + x0
  const top = h[i] + (h[i + 1] - h[i]) * tx
  const bot = h[i + GW] + (h[i + GW + 1] - h[i + GW]) * tx
  return top + (bot - top) * ty
}

export interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}
/** The grid cells a brush touches, for redrawing only that part */
function cellRect(cx: number, cy: number, r: number): Rect {
  return { x0: Math.max(0, Math.floor(cx - r)), y0: Math.max(0, Math.floor(cy - r)), x1: Math.min(GW - 1, Math.ceil(cx + r)), y1: Math.min(GH - 1, Math.ceil(cy + r)) }
}

/**
 * Raises (amt > 0) or lowers the land under a round brush (map units); returns the changed cells.
 * With limit, raising stops at that height (lowering: does not go under it), so painting land
 * does not build mountains and painting sea does not dig trenches.
 */
export function bump(h: Float32Array, x: number, y: number, radius: number, amt: number, limit?: number): Rect {
  const gx = x / CELL
  const gy = y / CELL
  const rad = Math.max(1, radius / CELL)
  const r = cellRect(gx, gy, rad)
  for (let j = r.y0; j <= r.y1; j++)
    for (let i = r.x0; i <= r.x1; i++) {
      const d = Math.hypot(i - gx, j - gy) / rad
      if (d >= 1) continue
      const k = j * GW + i
      const w = (1 - d) * (1 - d)
      let v = h[k] + amt * w
      if (limit !== undefined) v = amt > 0 ? Math.min(Math.max(h[k], limit), v) : Math.max(Math.min(h[k], limit), v)
      h[k] = Math.max(0, Math.min(1, v))
    }
  return r
}

/** Smooths the land under the brush: jagged coasts become round, bumps flatten */
export function smooth(h: Float32Array, x: number, y: number, radius: number, k: number): Rect {
  const gx = x / CELL
  const gy = y / CELL
  const rad = Math.max(1.5, radius / CELL)
  const r = cellRect(gx, gy, rad)
  const src = h.slice()
  for (let j = Math.max(1, r.y0); j <= Math.min(GH - 2, r.y1); j++)
    for (let i = Math.max(1, r.x0); i <= Math.min(GW - 2, r.x1); i++) {
      const d = Math.hypot(i - gx, j - gy) / rad
      if (d >= 1) continue
      const c = j * GW + i
      let sum = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += src[c + dy * GW + dx]
      const avg = sum / 9
      h[c] = src[c] + (avg - src[c]) * k * (1 - d)
    }
  return r
}

/** Adds small detail where land meets sea: tongues of land, little bays and islets */
export function roughen(h: Float32Array, x: number, y: number, radius: number, amt: number, sea: number, seed: number): Rect {
  const gx = x / CELL
  const gy = y / CELL
  const rad = Math.max(1, radius / CELL)
  const r = cellRect(gx, gy, rad)
  for (let j = r.y0; j <= r.y1; j++)
    for (let i = r.x0; i <= r.x1; i++) {
      const d = Math.hypot(i - gx, j - gy) / rad
      if (d >= 1) continue
      const k = j * GW + i
      const near = Math.max(0, 1 - Math.abs(h[k] - sea) / 0.08)
      if (near <= 0) continue
      const n = fbm(i / 5, j / 5, seed + 777, 3) - 0.5
      h[k] = Math.max(0, Math.min(1, h[k] + n * amt * near * (1 - d)))
    }
  return r
}

/** A sea-only map (the "start from a blank page" choice) */
export function blankHeights(): Float32Array {
  return new Float32Array(GW * GH).fill(0.3)
}

// ---------------------------------------------------------------------------
// What a new world starts with: forests, hills and rivers (all editable afterwards)
// ---------------------------------------------------------------------------

/** A world's environments: cold in the north, hot in the south, wet and dry by seeded noise */
export function generateBiomes(h: Float32Array, sea: number, seed: number): Uint8Array {
  const out = new Uint8Array(GW * GH)
  const temp = new Float32Array(GW * GH)
  const wet = new Float32Array(GW * GH)
  const land: number[] = []
  for (let y = 0; y < GH; y++)
    for (let x = 0; x < GW; x++) {
      const i = y * GW + x
      const up = (h[i] - sea) / (1 - sea)
      temp[i] = y / GH + (fbm(x / 90, y / 90, seed + 211, 3) - 0.5) * 0.55 - Math.max(0, up) * 0.35
      wet[i] = fbm(x / 55, y / 55, seed + 307, 4)
      if (h[i] >= sea) land.push(i)
    }
  if (!land.length) return out
  // by rank among the land cells, so every world has some of everything
  const rank = (v: Float32Array) => {
    const smp = land.filter((_, n) => n % 5 === 0).map((i) => v[i])
    smp.sort((p, q) => p - q)
    return (x: number) => {
      let lo = 0
      let hi = smp.length
      while (lo < hi) {
        const m = (lo + hi) >> 1
        if (smp[m] < x) lo = m + 1
        else hi = m
      }
      return lo / smp.length
    }
  }
  const tr = rank(temp)
  const wr = rank(wet)
  const C = (b: Biome) => BIOMES.indexOf(b)
  for (const i of land) {
    const t = tr(temp[i])
    const w = wr(wet[i])
    const up = (h[i] - sea) / (1 - sea)
    let b: Biome
    if (t < 0.12) b = 'snow'
    else if (t < 0.33) b = w > 0.45 ? 'pine' : 'grass'
    else if (t < 0.72) b = w > 0.8 && up < 0.12 ? 'swamp' : w > 0.52 ? 'forest' : w > 0.25 ? 'grass' : 'steppe'
    else b = w > 0.68 ? 'jungle' : w > 0.42 ? 'steppe' : 'desert'
    out[i] = C(b)
  }
  return out
}

/** The cells a brush paints get the environment; the edge is uneven, like a drawn border */
export function paintBiome(b: Uint8Array, x: number, y: number, radius: number, code: number, seed = 0): Rect {
  const gx = x / CELL
  const gy = y / CELL
  const rad = Math.max(1, radius / CELL)
  const r = cellRect(gx, gy, rad)
  for (let j = r.y0; j <= r.y1; j++)
    for (let i = r.x0; i <= r.x1; i++) {
      const d = Math.hypot(i - gx, j - gy) / rad
      if (d < 1 - 0.35 * fbm(i / 4, j / 4, seed + 901, 2)) b[j * GW + i] = code
    }
  return r
}

export function biomeAt(b: Uint8Array, x: number, y: number): Biome {
  const i = Math.min(GW - 1, Math.max(0, Math.floor(x / CELL)))
  const j = Math.min(GH - 1, Math.max(0, Math.floor(y / CELL)))
  return BIOMES[b[j * GW + i]] ?? 'none'
}

/** Round 19's stamps become environments painted around them (hills now come from the height) */
export function biomesFromStamps(stamps: Stamp[]): Uint8Array {
  const out = new Uint8Array(GW * GH)
  const to: Partial<Record<StampKind, Biome>> = { tree: 'forest', pine: 'pine', swamp: 'swamp', dune: 'desert' }
  for (const s of stamps) {
    const k = to[s.k]
    if (k) paintBiome(out, s.x, s.y, 7, BIOMES.indexOf(k))
  }
  return out
}

/** How far apart the symbols of each environment are, in map units (at density 0.5) */
const BIOME_GAP: Record<Biome, number> = { none: 0, grass: 15, forest: 6.5, pine: 6.5, jungle: 7, steppe: 17, desert: 19, snow: 21, swamp: 11 }

export interface BiomeSymbol {
  k: Biome
  x: number
  y: number
  s: number
}

/** The symbols the environments scatter (they follow every change of the land and of the painting) */
export function biomeSymbols(b: Uint8Array, h: Float32Array, sea: number, density: number): BiomeSymbol[] {
  const out: BiomeSymbol[] = []
  const step = 6
  const dens = 0.25 + Math.max(0, Math.min(1, density)) * 1.5
  const mount = sea + (1 - sea) * 0.6
  for (let y = 8; y < MAP_H - 6; y += step * 0.9)
    for (let x = 8; x < MAP_W - 6; x += step) {
      const row = Math.round(y / (step * 0.9))
      const jx = x + (row % 2) * step * 0.5 + (hash2(x, y, 61) - 0.5) * step * 0.8
      const jy = y + (hash2(x, y, 62) - 0.5) * step * 0.7
      const k = biomeAt(b, jx, jy)
      if (k === 'none') continue
      const gap = BIOME_GAP[k]
      if (hash2(x, y, 63) > Math.min(1, ((step * step) / (gap * gap)) * dens)) continue
      const v = heightAt(h, jx, jy)
      if (v < sea + 0.006 || v > mount - 0.01) continue
      out.push({ k, x: jx, y: jy, s: 0.8 + hash2(x, y, 64) * 0.4 })
    }
  return out
}

/** Rivers from high ground down to the sea, following the steepest way */
export function generateRivers(h: Float32Array, sea: number, seed: number, max = 7): MapLine[] {
  const out: MapLine[] = []
  const used = new Set<string>()
  const src: { x: number; y: number; r: number }[] = []
  for (let y = 20; y < MAP_H - 20; y += 26)
    for (let x = 20; x < MAP_W - 20; x += 26) {
      const jx = x + Math.floor(hash2(x, y, 11) * 20)
      const jy = y + Math.floor(hash2(x, y, 12) * 20)
      if (heightAt(h, jx, jy) > sea + (1 - sea) * 0.5) src.push({ x: jx, y: jy, r: hash2(x, y, seed) })
    }
  src.sort((a, b) => a.r - b.r)
  for (const st of src) {
    if (out.length >= max) break
    let x = st.x
    let y = st.y
    const pts = [{ x, y }]
    let ok = false
    let slack = 0
    for (let n = 0; n < 500; n++) {
      let bx = 0
      let by = 0
      let bh = 9
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4
        const nx = Math.round(x + Math.cos(a) * 5)
        const ny = Math.round(y + Math.sin(a) * 5)
        if (nx < 0 || ny < 0 || nx >= MAP_W || ny >= MAP_H) continue
        if (used.has((nx >> 2) + ',' + (ny >> 2)) && pts.length < 3) continue
        const v = heightAt(h, nx, ny)
        if (v < bh) {
          bh = v
          bx = nx
          by = ny
        }
      }
      if (bh === 9) break
      if (bh >= heightAt(h, x, y)) {
        slack++
        if (slack > 6) break
      }
      x = bx
      y = by
      pts.push({ x, y })
      if (bh < sea) {
        ok = true
        break
      }
    }
    if (ok && pts.length > 14) {
      pts.forEach((p) => used.add((p.x >> 2) + ',' + (p.y >> 2)))
      out.push({ id: newId(), k: 'river', pts: simplify(pts.flatMap((p) => [p.x, p.y]), 0.8) })
    }
  }
  return out
}

/** Hills where the land is fairly high, below the mountains (they follow every change of the heights) */
export function hillsOf(h: Float32Array, sea: number): { x: number; y: number; s: number }[] {
  const out: { x: number; y: number; s: number }[] = []
  for (let y = 12; y < MAP_H; y += 19)
    for (let x = 12; x < MAP_W; x += 23) {
      const jx = x + (hash2(x, y, 41) - 0.5) * 12
      const jy = y + (hash2(x, y, 42) - 0.5) * 10
      const land = (heightAt(h, jx, jy) - sea) / (1 - sea)
      if (land < 0.4 || land > 0.57 || hash2(x, y, 43) < 0.5) continue
      out.push({ x: jx, y: jy, s: 0.8 + hash2(x, y, 44) * 0.4 })
    }
  return out
}

/** Mountain symbols drawn where the land is high (they follow every change of the heights) */
export function mountainsOf(h: Float32Array, sea: number): { x: number; y: number; sz: number }[] {
  const out: { x: number; y: number; sz: number }[] = []
  const th = sea + (1 - sea) * 0.6
  for (let y = 10; y < MAP_H; y += 17)
    for (let x = 10; x < MAP_W; x += 21) {
      const jx = x + (hash2(x, y, 31) - 0.5) * 16
      const jy = y + (hash2(x, y, 32) - 0.5) * 12
      const v = heightAt(h, jx, jy)
      if (v > th) out.push({ x: jx, y: jy, sz: Math.min(17, 7 + (v - th) * 55) })
    }
  return out
}

export const r1 = (n: number) => Math.round(n * 10) / 10

/** Drops points that add nothing to a drawn line (Ramer–Douglas–Peucker), flat x,y list */
export function simplify(pts: number[], tol: number): number[] {
  const n = pts.length / 2
  if (n < 3) return pts.map(r1)
  const keep = new Uint8Array(n)
  keep[0] = keep[n - 1] = 1
  const stack: [number, number][] = [[0, n - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const ax = pts[a * 2]
    const ay = pts[a * 2 + 1]
    const bx = pts[b * 2]
    const by = pts[b * 2 + 1]
    const len = Math.hypot(bx - ax, by - ay) || 1
    let far = -1
    let fd = tol
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i * 2 + 1]) - (ax - pts[i * 2]) * (by - ay)) / len
      if (d > fd) {
        fd = d
        far = i
      }
    }
    if (far >= 0) {
      keep[far] = 1
      stack.push([a, far], [far, b])
    }
  }
  const out: number[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(r1(pts[i * 2]), r1(pts[i * 2 + 1]))
  return out
}

/** A new world on a map: heights, environments and rivers. Places, names, roads, borders and journeys stay */
export function newWorld(doc: MapDoc, seed: number): MapDoc {
  const heights = generateHeights(seed)
  const keep = doc.lines.filter((l) => l.k !== 'river')
  return { ...doc, seed, heights, biomes: generateBiomes(heights, doc.sea, seed), lines: [...generateRivers(heights, doc.sea, seed), ...keep] }
}

export function emptyMap(id: string, name: string, seed: number): MapDoc {
  const base: MapDoc = {
    id,
    name,
    seed,
    sea: 0.5,
    style: 'parchment',
    layers: { ...DEFAULT_LAYERS },
    heights: blankHeights(),
    biomes: new Uint8Array(GW * GH),
    density: 0.5,
    lines: [],
    pins: [],
    labels: [],
    journeys: [],
    scale: { ...DEFAULT_SCALE, speeds: { ...DEFAULT_SPEEDS } }
  }
  return newWorld(base, seed)
}

// ---------------------------------------------------------------------------
// Contours (the coast and the lines that echo it in the sea), as segments in map units
// ---------------------------------------------------------------------------

/** Marching squares over the height grid: x0,y0,x1,y1 for every piece of the line at `level` */
export function contour(h: Float32Array, level: number, out: number[] = []): number[] {
  const lerp = (a: number, b: number) => (level - a) / (b - a)
  for (let j = 0; j < GH - 1; j++)
    for (let i = 0; i < GW - 1; i++) {
      const k = j * GW + i
      const a = h[k]
      const b = h[k + 1]
      const c = h[k + GW + 1]
      const d = h[k + GW]
      const idx = (a >= level ? 8 : 0) | (b >= level ? 4 : 0) | (c >= level ? 2 : 0) | (d >= level ? 1 : 0)
      if (idx === 0 || idx === 15) continue
      // cell corners in map units: a (i,j) b (i+1,j) c (i+1,j+1) d (i,j+1), at the cell centres
      const X = (i + 0.5) * CELL
      const Y = (j + 0.5) * CELL
      const top = () => [X + lerp(a, b) * CELL, Y]
      const right = () => [X + CELL, Y + lerp(b, c) * CELL]
      const bottom = () => [X + lerp(d, c) * CELL, Y + CELL]
      const left = () => [X, Y + lerp(a, d) * CELL]
      const seg = (p: number[], q: number[]) => out.push(p[0], p[1], q[0], q[1])
      switch (idx) {
        case 1:
        case 14:
          seg(left(), bottom())
          break
        case 2:
        case 13:
          seg(bottom(), right())
          break
        case 3:
        case 12:
          seg(left(), right())
          break
        case 4:
        case 11:
          seg(top(), right())
          break
        case 6:
        case 9:
          seg(top(), bottom())
          break
        case 7:
        case 8:
          seg(left(), top())
          break
        case 5:
          seg(left(), top())
          seg(bottom(), right())
          break
        case 10:
          seg(top(), right())
          seg(left(), bottom())
          break
      }
    }
  return out
}

// ---------------------------------------------------------------------------
// Editing helpers
// ---------------------------------------------------------------------------

/** Removes the points of lines inside a circle; a line cut in the middle becomes two */
export function eraseLines(lines: MapLine[], x: number, y: number, r: number): MapLine[] {
  const out: MapLine[] = []
  let changed = false
  for (const l0 of lines) {
    const l = { ...l0, pts: denseNear(l0.pts, x, y, r) }
    let piece: number[] = []
    const pieces: number[][] = []
    for (let i = 0; i < l.pts.length; i += 2) {
      if (Math.hypot(l.pts[i] - x, l.pts[i + 1] - y) < r) {
        changed = true
        if (piece.length >= 4) pieces.push(piece)
        piece = []
      } else piece.push(l.pts[i], l.pts[i + 1])
    }
    if (piece.length >= 4) pieces.push(piece)
    if (pieces.length === 1 && pieces[0].length === l.pts.length) out.push(l0)
    else pieces.forEach((p, n) => out.push({ ...l, id: n === 0 ? l.id : newId(), pts: p }))
  }
  return changed ? out : lines
}

/** Adds points every unit along the segments that pass within r of (x, y), so the eraser also cuts a long straight segment between two far points */
function denseNear(pts: number[], x: number, y: number, r: number): number[] {
  const out: number[] = [pts[0], pts[1]]
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const ax = pts[i]
    const ay = pts[i + 1]
    const bx = pts[i + 2]
    const by = pts[i + 3]
    if (lineDistance([ax, ay, bx, by], x, y) < r) {
      const n = Math.ceil(Math.hypot(bx - ax, by - ay))
      for (let s = 1; s < n; s++) out.push(ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n)
    }
    out.push(bx, by)
  }
  return out
}

/** Distance from a point to a line, in map units */
export function lineDistance(pts: number[], x: number, y: number): number {
  let best = Infinity
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const ax = pts[i]
    const ay = pts[i + 1]
    const bx = pts[i + 2]
    const by = pts[i + 3]
    const l2 = (bx - ax) ** 2 + (by - ay) ** 2
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2)) : 0
    best = Math.min(best, Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay))))
  }
  return best
}

/**
 * A river ends where it reaches the sea (the line drawn on, or a sea level raised later, is not shown).
 * A river drawn from the sea inland is turned around, so it widens towards its mouth.
 */
export function riverToSea(pts: number[], h: Float32Array, sea: number): number[] {
  const n = pts.length / 2
  if (n < 2) return pts
  const wet = (i: number) => heightAt(h, pts[i * 2], pts[i * 2 + 1]) < sea
  let p = pts
  if (wet(0) && !wet(n - 1)) {
    p = []
    for (let i = n - 1; i >= 0; i--) p.push(pts[i * 2], pts[i * 2 + 1])
  }
  const isWet = (i: number) => heightAt(h, p[i * 2], p[i * 2 + 1]) < sea
  let start = 0
  while (start < n && isWet(start)) start++
  if (start >= n) return []
  const out: number[] = []
  if (start > 0) out.push(...coast(p, start - 1, start, h, sea))
  for (let i = start; i < n; i++) {
    if (isWet(i)) {
      out.push(...coast(p, i - 1, i, h, sea))
      break
    }
    out.push(p[i * 2], p[i * 2 + 1])
  }
  return out
}

/** The point between two points of a line where it crosses the coast (by halving) */
function coast(p: number[], a: number, b: number, h: Float32Array, sea: number): [number, number] {
  let ax = p[a * 2]
  let ay = p[a * 2 + 1]
  let bx = p[b * 2]
  let by = p[b * 2 + 1]
  const aWet = heightAt(h, ax, ay) < sea
  for (let k = 0; k < 12; k++) {
    const mx = (ax + bx) / 2
    const my = (ay + by) / 2
    if (heightAt(h, mx, my) < sea === aWet) {
      ax = mx
      ay = my
    } else {
      bx = mx
      by = my
    }
  }
  return [(ax + bx) / 2, (ay + by) / 2]
}

/** Roads and paths start and end on a place when drawn close to one */
export function snapToPins(pts: number[], pins: MapPin[], within = 14): number[] {
  const out = pts.slice()
  for (const at of [0, out.length - 2]) {
    let best: MapPin | null = null
    let bd = within
    for (const p of pins) {
      const d = Math.hypot(p.x - out[at], p.y - out[at + 1])
      if (d < bd) {
        bd = d
        best = p
      }
    }
    if (best) {
      out[at] = best.x
      out[at + 1] = best.y
    }
  }
  return out
}

/** The name shown for a place: its page's name when it has one */
export function pinName(pin: MapPin, materials: { id: string; name: string }[]): string {
  if (pin.materialId) {
    const m = materials.find((x) => x.id === pin.materialId)
    if (m) return m.name
  }
  return pin.name ?? ''
}

// ---------------------------------------------------------------------------
// On disk: the heights travel as 16-bit numbers; the rest as JSON
// ---------------------------------------------------------------------------

export function heightsToBytes(h: Float32Array): Uint8Array {
  const u = new Uint16Array(h.length)
  for (let i = 0; i < h.length; i++) u[i] = Math.round(Math.max(0, Math.min(1, h[i])) * 65535)
  return new Uint8Array(u.buffer)
}

export function bytesToHeights(b: Uint8Array): Float32Array {
  const copy = new Uint8Array(b) // aligned
  const u = new Uint16Array(copy.buffer, 0, Math.floor(copy.length / 2))
  const h = new Float32Array(GW * GH).fill(0.3)
  for (let i = 0; i < Math.min(h.length, u.length); i++) h[i] = u[i] / 65535
  return h
}

/** What the file holds besides the heights and the environments (round 19 files: stamps instead) */
export type MapData = Omit<MapDoc, 'heights' | 'biomes'> & { legacyStamps?: Stamp[] }

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Reads a map file's JSON leniently (an older or hand-edited file still opens) */
export function normalizeMapData(raw: Record<string, unknown>, fallbackName: string): MapData {
  const layers = { ...DEFAULT_LAYERS }
  const rl = raw.layers as Record<string, unknown> | undefined
  if (rl) for (const k of LAYER_IDS) if (typeof rl[k] === 'boolean') layers[k] = rl[k] as boolean
  const arr = (v: unknown) => (Array.isArray(v) ? v : [])
  const stamps: Stamp[] = arr(raw.stamps).flatMap((s: unknown) => {
    // stored compactly as [kind, x, y, size]
    if (!Array.isArray(s) || !STAMP_KINDS.includes(s[0])) return []
    return [{ k: s[0] as StampKind, x: num(s[1], 0), y: num(s[2], 0), s: num(s[3], 1) }]
  })
  const lines: MapLine[] = arr(raw.lines).flatMap((l: Record<string, unknown>) =>
    l && LINE_KINDS.includes(l.k as LineKind) && Array.isArray(l.pts) && l.pts.length >= 4 ? [{ id: str(l.id) ?? newId(), k: l.k as LineKind, pts: (l.pts as unknown[]).map((n) => num(n, 0)) }] : []
  )
  const pins: MapPin[] = arr(raw.pins).flatMap((p: Record<string, unknown>) =>
    p && typeof p.x === 'number' ? [{ id: str(p.id) ?? newId(), x: num(p.x, 0), y: num(p.y, 0), sym: PIN_SYMS.includes(p.sym as PinSym) ? (p.sym as PinSym) : 'dot', materialId: str(p.materialId), name: str(p.name) }] : []
  )
  const labels: MapLabel[] = arr(raw.labels).flatMap((l: Record<string, unknown>) =>
    l && typeof l.text === 'string'
      ? [{ id: str(l.id) ?? newId(), k: LABEL_KINDS.includes(l.k as LabelKind) ? (l.k as LabelKind) : 'region', text: l.text, x: num(l.x, 500), y: num(l.y, 320), size: num(l.size, 20), arc: num(l.arc, 0), angle: num(l.angle, 0), font: str(l.font) }]
      : []
  )
  const pinIds = new Set(pins.map((p) => p.id))
  const journeys: Journey[] = arr(raw.journeys).flatMap((j: Record<string, unknown>) =>
    j && typeof j === 'object'
      ? [
          {
            id: str(j.id) ?? newId(),
            characterId: str(j.characterId),
            name: str(j.name),
            color: Math.round(clamp(num(j.color, 0), 0, JOURNEY_COLORS - 1)),
            mode: TRAVEL_MODES.includes(j.mode as TravelMode) ? (j.mode as TravelMode) : 'foot',
            stops: arr(j.stops).flatMap((st: Record<string, unknown>) => (st && typeof st.pinId === 'string' && pinIds.has(st.pinId) ? [{ pinId: st.pinId, chapterId: str(st.chapterId) }] : []))
          }
        ]
      : []
  )
  const sc = (raw.scale ?? {}) as Record<string, unknown>
  const sp = (sc.speeds ?? {}) as Record<string, unknown>
  const scale: MapScale = {
    km: clamp(num(sc.km, DEFAULT_SCALE.km), 1, 100000),
    unit: sc.unit === 'mi' ? 'mi' : 'km',
    speeds: { foot: clamp(num(sp.foot, DEFAULT_SPEEDS.foot), 1, 2000), horse: clamp(num(sp.horse, DEFAULT_SPEEDS.horse), 1, 2000), ship: clamp(num(sp.ship, DEFAULT_SPEEDS.ship), 1, 2000) }
  }
  const ck = raw.check as Record<string, unknown> | undefined
  const check: MapCheckResult | undefined =
    ck && typeof ck === 'object'
      ? {
          at: num(ck.at, 0),
          summary: str(ck.summary) ?? '',
          cost: num(ck.cost, 0),
          ...(ck.sub === true ? { sub: true } : {}),
          findings: arr(ck.findings).flatMap((f: Record<string, unknown>) =>
            f && typeof f.problem === 'string'
              ? [{ place: str(f.place) ?? '', chapterId: str(f.chapterId), quote: str(f.quote) ?? '', problem: f.problem, suggestion: str(f.suggestion) ?? '', fix: f.fix === 'map' || f.fix === 'text' ? f.fix : 'either' }]
              : []
          )
        }
      : undefined
  const bgRaw = raw.bg as Record<string, unknown> | undefined
  return {
    id: str(raw.id) ?? newId(),
    name: str(raw.name) || fallbackName,
    seed: num(raw.seed, 1),
    sea: Math.max(0.2, Math.min(0.8, num(raw.sea, 0.5))),
    style: MAP_STYLES.includes(raw.style as MapStyle) ? (raw.style as MapStyle) : 'parchment',
    layers,
    density: clamp(num(raw.density, 0.5), 0, 1),
    lines,
    pins,
    labels,
    journeys,
    scale,
    bg: bgRaw && typeof bgRaw.file === 'string' ? { file: bgRaw.file, opacity: Math.max(0, Math.min(1, num(bgRaw.opacity, 0.7))) } : undefined,
    ...(check ? { check } : {}),
    ...(stamps.length ? { legacyStamps: stamps } : {})
  }
}

/** The JSON written to the file (without the heights and the environments) */
export function mapDataJson(d: MapData): Record<string, unknown> {
  return {
    format: 'hakirchia-map',
    v: 2,
    id: d.id,
    name: d.name,
    seed: d.seed,
    sea: d.sea,
    style: d.style,
    layers: d.layers,
    density: d.density,
    lines: d.lines.map((l) => ({ id: l.id, k: l.k, pts: l.pts.map(r1) })),
    pins: d.pins.map((p) => ({ id: p.id, x: r1(p.x), y: r1(p.y), sym: p.sym, materialId: p.materialId, name: p.name })),
    labels: d.labels,
    journeys: d.journeys,
    scale: d.scale,
    bg: d.bg,
    check: d.check
  }
}

// ---------------------------------------------------------------------------
// Round 20: distances, journeys and the map by chapter
// ---------------------------------------------------------------------------

export const KM_PER_MILE = 1.609344

/** Map units → km */
export const unitsToKm = (units: number, scale: Pick<MapScale, 'km'>): number => (units * scale.km) / MAP_W

/** A distance in the map's own unit (km or miles), rounded sensibly */
export function shownDistance(km: number, scale: Pick<MapScale, 'unit'>): number {
  const v = scale.unit === 'mi' ? km / KM_PER_MILE : km
  return v < 10 ? Math.round(v * 10) / 10 : Math.round(v)
}

/** Days on the way, rounded to half a day (at least half) */
export function travelDays(km: number, speed: number): number {
  return Math.max(0.5, Math.round((km / Math.max(1, speed)) * 2) / 2)
}

export function pathLength(pts: number[]): number {
  let n = 0
  for (let i = 0; i + 3 < pts.length; i += 2) n += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1])
  return n
}

/** A round length for the scale bar: 1, 2 or 5 times a power of ten, about a fifth of the map */
export function scaleBarLength(scale: Pick<MapScale, 'km' | 'unit'>): { value: number; units: number } {
  const perUnit = (scale.km / MAP_W) / (scale.unit === 'mi' ? KM_PER_MILE : 1)
  const want = 180 * perUnit
  const p = Math.pow(10, Math.floor(Math.log10(want)))
  const value = [1, 2, 5, 10].map((m) => m * p).reduce((best, v) => (Math.abs(v - want) < Math.abs(best - want) ? v : best), p)
  return { value, units: value / perUnit }
}

export interface JourneyLeg {
  from: MapPin
  to: MapPin
  /** The way between them: a road or path drawn between the two places, or a straight line */
  pts: number[]
  /** Map units */
  len: number
  chapterId?: string
}

/** The legs of a journey. A road or path that ends at both places is followed */
export function journeyLegs(j: Journey, pins: MapPin[], lines: MapLine[]): JourneyLeg[] {
  const byId = new Map(pins.map((p) => [p.id, p]))
  const out: JourneyLeg[] = []
  for (let i = 1; i < j.stops.length; i++) {
    const a = byId.get(j.stops[i - 1].pinId)
    const b = byId.get(j.stops[i].pinId)
    if (!a || !b || a === b) continue
    const near = (x: number, y: number, p: MapPin) => Math.hypot(x - p.x, y - p.y) < 3
    let pts = [a.x, a.y, b.x, b.y]
    for (const l of lines) {
      if (l.k !== 'road' && l.k !== 'path') continue
      const n = l.pts.length
      if (near(l.pts[0], l.pts[1], a) && near(l.pts[n - 2], l.pts[n - 1], b)) {
        pts = l.pts.slice()
        break
      }
      if (near(l.pts[0], l.pts[1], b) && near(l.pts[n - 2], l.pts[n - 1], a)) {
        pts = []
        for (let k = n - 2; k >= 0; k -= 2) pts.push(l.pts[k], l.pts[k + 1])
        break
      }
    }
    out.push({ from: a, to: b, pts, len: pathLength(pts), chapterId: j.stops[i].chapterId })
  }
  return out
}

/** The stops reached by a chapter (index in book order); stops without a chapter always count */
export function stopsUpTo(j: Journey, chapterIndex: Map<string, number>, upTo: number | null): JourneyStop[] {
  if (upTo === null) return j.stops
  const out: JourneyStop[] = []
  for (const st of j.stops) {
    const at = st.chapterId ? chapterIndex.get(st.chapterId) : undefined
    if (at !== undefined && at > upTo) break
    out.push(st)
  }
  return out
}

/** For each place with names: the first chapter (index in book order) its name appears in */
export function firstChapters(places: { id: string; names: string[] }[], chapters: ChapterText[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const p of places) {
    const names = p.names.map((n) => n.trim()).filter(Boolean)
    if (!names.length) continue
    const at = chapters.findIndex((c) => c.paras.some((t) => matchAll(t, names).length > 0))
    if (at >= 0) out.set(p.id, at)
  }
  return out
}

/**
 * A character's journey as the text tells it: in each chapter the character appears in, the place
 * named most often near the character's name (two paragraphs either way). Consecutive repeats are one stop.
 */
export function suggestStops(character: string[], places: { pinId: string; names: string[] }[], chapters: ChapterText[]): JourneyStop[] {
  const who = character.map((n) => n.trim()).filter(Boolean)
  const where = places.map((p) => ({ ...p, names: p.names.map((n) => n.trim()).filter(Boolean) })).filter((p) => p.names.length)
  if (!who.length || !where.length) return []
  const out: JourneyStop[] = []
  for (const ch of chapters) {
    const near = new Set<number>()
    ch.paras.forEach((t, i) => {
      if (matchAll(t, who).length) for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < ch.paras.length) near.add(k)
    })
    if (!near.size) continue
    let best: { pinId: string; n: number; first: number } | null = null
    for (const p of where) {
      let n = 0
      let first = Infinity
      for (const i of near) {
        const m = matchAll(ch.paras[i], p.names).length
        if (m) {
          n += m
          first = Math.min(first, i)
        }
      }
      // on a tie, the place the character was not at before (they moved), then the one named first
      const prev = out[out.length - 1]?.pinId
      const better = (b: { pinId: string; n: number; first: number }) => {
        if (n !== b.n) return n > b.n
        if ((b.pinId === prev) !== (p.pinId === prev)) return b.pinId === prev
        return first < b.first
      }
      if (n && (!best || better(best))) best = { pinId: p.pinId, n, first }
    }
    if (best && out[out.length - 1]?.pinId !== best.pinId) out.push({ pinId: best.pinId, chapterId: ch.id })
  }
  return out
}

/** The compass direction from one point to another, as one of 8 (north is up) */
export function direction(ax: number, ay: number, bx: number, by: number): 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW' {
  const a = Math.atan2(-(by - ay), bx - ax) // 0 = east, counter-clockwise
  const k = Math.round(a / (Math.PI / 4))
  return (['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'] as const)[((k % 8) + 8) % 8]
}

/** A map as read from its file: round 19 files have stamps instead of environments */
export function mapDocFrom(data: MapData, heights: Uint8Array | null, biomes: Uint8Array | null): MapDoc {
  const { legacyStamps, ...rest } = data
  const h = heights ? bytesToHeights(heights) : generateHeights(data.seed)
  let b: Uint8Array
  if (biomes && biomes.length === GW * GH) b = new Uint8Array(biomes)
  else if (legacyStamps?.length) b = biomesFromStamps(legacyStamps)
  else b = new Uint8Array(GW * GH)
  return { ...rest, heights: h, biomes: b }
}

/**
 * Where rivers and roads run (round 20, from שלומי's test): a grid of cells, 1 where a line passes
 * within `r` map units. Trees, hills and mountains are not drawn there, so the line crosses the land.
 */
export function lineClearance(lines: { pts: number[]; r: number }[]): Uint8Array {
  const out = new Uint8Array(GW * GH)
  for (const { pts, r } of lines) {
    const rc = r / CELL
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const ax = pts[i]
      const ay = pts[i + 1]
      const len = Math.hypot(pts[i + 2] - ax, pts[i + 3] - ay)
      const steps = Math.max(1, Math.ceil(len))
      for (let s = 0; s <= steps; s++) {
        const gx = (ax + ((pts[i + 2] - ax) * s) / steps) / CELL
        const gy = (ay + ((pts[i + 3] - ay) * s) / steps) / CELL
        for (let j = Math.max(0, Math.floor(gy - rc)); j <= Math.min(GH - 1, Math.ceil(gy + rc)); j++)
          for (let k = Math.max(0, Math.floor(gx - rc)); k <= Math.min(GW - 1, Math.ceil(gx + rc)); k++) if (Math.hypot(k + 0.5 - gx, j + 0.5 - gy) <= rc) out[j * GW + k] = 1
      }
    }
  }
  return out
}

/** Is any of the points on a cleared cell? */
export function onClearance(mask: Uint8Array, pts: [number, number][]): boolean {
  for (const [x, y] of pts) {
    const k = Math.floor(x / CELL)
    const j = Math.floor(y / CELL)
    if (k >= 0 && j >= 0 && k < GW && j < GH && mask[j * GW + k]) return true
  }
  return false
}
