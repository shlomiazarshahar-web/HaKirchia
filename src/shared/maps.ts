// Feature 23 (round 19): fantasy maps. The land is made by an algorithm in the app (no image AI):
// a height grid from seeded noise, then hand tools change it. Everything on the map is data
// (heights, symbols, lines, places, names), so the style can change at any moment and a place can
// be a background page of the book. Pure functions only: the drawing is in the window
// (renderer/mapdraw.ts) and the files in the main process (main/maps.ts).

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

export type LayerId = 'relief' | 'image' | 'features' | 'rivers' | 'roads' | 'borders' | 'labels' | 'pins'
export const LAYER_IDS: LayerId[] = ['relief', 'image', 'features', 'rivers', 'roads', 'borders', 'labels', 'pins']

/** Symbols scattered by the stamp brushes (mountains come from the heights themselves) */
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
  stamps: Stamp[]
  lines: MapLine[]
  pins: MapPin[]
  labels: MapLabel[]
  bg?: MapBackground
}

/** A map as listed (the files are read whole only when opened) */
export interface MapInfo {
  id: string
  name: string
}

export const DEFAULT_LAYERS: Record<LayerId, boolean> = { relief: true, image: true, features: true, rivers: true, roads: true, borders: true, labels: true, pins: true }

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

export function generateStamps(h: Float32Array, sea: number, seed: number): Stamp[] {
  const out: Stamp[] = []
  for (let y = 8; y < MAP_H; y += 10)
    for (let x = 8; x < MAP_W; x += 9) {
      const jx = x + (hash2(x, y, seed + 21) - 0.5) * 7
      const jy = y + (hash2(x, y, seed + 22) - 0.5) * 7
      const v = heightAt(h, jx, jy)
      const land = (v - sea) / (1 - sea)
      if (land < 0.04 || land > 0.55) continue
      if (fbm(jx / 56, jy / 56, seed + 500) <= 0.56) continue
      const s = 0.8 + hash2(x, y, seed + 23) * 0.4
      out.push({ k: land > 0.3 ? 'pine' : 'tree', x: r1(jx), y: r1(jy), s: r2(s) })
    }
  for (let y = 12; y < MAP_H; y += 19)
    for (let x = 12; x < MAP_W; x += 23) {
      const jx = x + (hash2(x, y, seed + 41) - 0.5) * 12
      const jy = y + (hash2(x, y, seed + 42) - 0.5) * 10
      const land = (heightAt(h, jx, jy) - sea) / (1 - sea)
      if (land < 0.38 || land > 0.56 || hash2(x, y, seed + 43) < 0.55) continue
      out.push({ k: 'hill', x: r1(jx), y: r1(jy), s: r2(0.8 + hash2(x, y, seed + 44) * 0.4) })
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
const r2 = (n: number) => Math.round(n * 100) / 100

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

/** A new world on a map: heights, forests, hills and rivers. Places, names, roads and borders stay */
export function newWorld(doc: MapDoc, seed: number): MapDoc {
  const heights = generateHeights(seed)
  const keep = doc.lines.filter((l) => l.k !== 'river')
  return { ...doc, seed, heights, stamps: generateStamps(heights, doc.sea, seed), lines: [...generateRivers(heights, doc.sea, seed), ...keep] }
}

export function emptyMap(id: string, name: string, seed: number): MapDoc {
  const base: MapDoc = { id, name, seed, sea: 0.5, style: 'parchment', layers: { ...DEFAULT_LAYERS }, heights: blankHeights(), stamps: [], lines: [], pins: [], labels: [] }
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
  for (const l of lines) {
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
    if (pieces.length === 1 && pieces[0].length === l.pts.length) out.push(l)
    else pieces.forEach((p, n) => out.push({ ...l, id: n === 0 ? l.id : newId(), pts: p }))
  }
  return changed ? out : lines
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

/** What the file holds besides the heights */
export type MapData = Omit<MapDoc, 'heights'>

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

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
  const bgRaw = raw.bg as Record<string, unknown> | undefined
  return {
    id: str(raw.id) ?? newId(),
    name: str(raw.name) || fallbackName,
    seed: num(raw.seed, 1),
    sea: Math.max(0.2, Math.min(0.8, num(raw.sea, 0.5))),
    style: MAP_STYLES.includes(raw.style as MapStyle) ? (raw.style as MapStyle) : 'parchment',
    layers,
    stamps,
    lines,
    pins,
    labels,
    bg: bgRaw && typeof bgRaw.file === 'string' ? { file: bgRaw.file, opacity: Math.max(0, Math.min(1, num(bgRaw.opacity, 0.7))) } : undefined
  }
}

/** The JSON written to the file (without the heights) */
export function mapDataJson(d: MapData): Record<string, unknown> {
  return {
    format: 'hakirchia-map',
    v: 1,
    id: d.id,
    name: d.name,
    seed: d.seed,
    sea: d.sea,
    style: d.style,
    layers: d.layers,
    stamps: d.stamps.map((s) => [s.k, r1(s.x), r1(s.y), r2(s.s)]),
    lines: d.lines.map((l) => ({ id: l.id, k: l.k, pts: l.pts.map(r1) })),
    pins: d.pins.map((p) => ({ id: p.id, x: r1(p.x), y: r1(p.y), sym: p.sym, materialId: p.materialId, name: p.name })),
    labels: d.labels,
    bg: d.bg
  }
}
