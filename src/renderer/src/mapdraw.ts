// Feature 23 (round 19): drawing a map on a canvas. The same function draws the map in the window
// and (next round) the picture that goes into the exported book, so what is seen is what is printed.
// Everything is drawn in map units (1000 × 640) under a transform; only the coloured land and sea
// (from the height grid) is a raster, kept in an offscreen canvas and redrawn only where it changed.

import { tx } from '@shared/i18n'
import {
  BIOMES,
  CELL,
  GH,
  GW,
  MAP_H,
  MAP_W,
  biomeSymbols,
  contour,
  hash2,
  heightAt,
  hillsOf,
  journeyLegs,
  lineClearance,
  onClearance,
  mountainsOf,
  pinName,
  riverToSea,
  scaleBarLength,
  stopsUpTo,
  type Biome,
  type BiomeSymbol,
  type Journey,
  type LineKind,
  type MapDoc,
  type MapLine,
  type MapLabel,
  type MapPin,
  type MapStyle,
  type PinSym,
  type Rect
} from '@shared/maps'

type RGB = [number, number, number]
interface Palette {
  shallow: RGB
  deep: RGB
  low: RGB
  high: RGB
  ink: RGB
  forest: RGB
  forestDark: RGB
  river: RGB
  border: RGB
  road: RGB
  pin: RGB
  paper: RGB
  seaInk: RGB
  /** paper grain, ± per channel */
  grain: number
  /** the land's colour in each environment (round 20) */
  biome: Record<Biome, RGB>
  /** no colours and no shading (the print style) */
  flat?: boolean
}

export const PALETTES: Record<MapStyle, Palette> = {
  parchment: {
    shallow: [208, 219, 210],
    deep: [178, 198, 190],
    low: [240, 230, 201],
    high: [214, 194, 150],
    ink: [58, 62, 52],
    forest: [118, 134, 96],
    forestDark: [92, 112, 80],
    river: [84, 118, 128],
    border: [150, 62, 48],
    road: [124, 92, 60],
    pin: [162, 52, 43],
    paper: [244, 236, 214],
    seaInk: [63, 94, 99],
    grain: 2,
    // muted, like inks washed on old paper
    // each its own colour, still soft like inks washed on old paper (שלומי: not all green)
    biome: {
      none: [240, 230, 201],
      grass: [212, 224, 158],
      forest: [146, 172, 108],
      pine: [118, 148, 122],
      jungle: [104, 158, 92],
      steppe: [224, 208, 146],
      desert: [238, 196, 120],
      snow: [249, 249, 246],
      swamp: [150, 154, 116]
    }
  },
  color: {
    shallow: [170, 208, 214],
    deep: [92, 146, 176],
    low: [198, 216, 162],
    high: [176, 152, 112],
    ink: [40, 52, 46],
    forest: [66, 118, 70],
    forestDark: [44, 92, 56],
    river: [58, 112, 166],
    border: [170, 50, 50],
    road: [120, 84, 50],
    pin: [170, 40, 40],
    paper: [240, 244, 236],
    seaInk: [30, 70, 110],
    grain: 3,
    biome: {
      none: [198, 216, 162],
      grass: [178, 214, 120],
      forest: [86, 142, 72],
      pine: [70, 120, 96],
      jungle: [52, 138, 70],
      steppe: [214, 198, 120],
      desert: [236, 192, 100],
      snow: [244, 248, 250],
      swamp: [118, 128, 92]
    }
  },
  ink: {
    shallow: [251, 250, 246],
    deep: [251, 250, 246],
    low: [251, 250, 246],
    high: [251, 250, 246],
    ink: [26, 26, 24],
    forest: [251, 250, 246],
    forestDark: [251, 250, 246],
    river: [26, 26, 24],
    border: [26, 26, 24],
    road: [26, 26, 24],
    pin: [26, 26, 24],
    paper: [251, 250, 246],
    seaInk: [26, 26, 24],
    grain: 2,
    flat: true,
    biome: { none: [251, 250, 246], grass: [251, 250, 246], forest: [251, 250, 246], pine: [251, 250, 246], jungle: [251, 250, 246], steppe: [251, 250, 246], desert: [251, 250, 246], snow: [251, 250, 246], swamp: [251, 250, 246] }
  }
}

const rgb = (c: RGB, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`

export const LABEL_FONT = 'Frank Ruhl Libre'

/** What is selected, to draw it marked */
export type MapSel = { kind: 'pin' | 'label' | 'line' | 'journey'; id: string } | null

/** Round 20: the map as it is up to a chapter */
export interface ChapterView {
  /** Chapter id → index in book order */
  index: Map<string, number>
  /** The chosen chapter's index */
  upTo: number
  /** Places the text has not reached yet (drawn faint, without their names) */
  unseen: Set<string>
}

export interface DrawOptions {
  /** map units → canvas pixels */
  transform: DOMMatrix
  sel?: MapSel
  /** Leaves out private notes and selection marks */
  forExport?: boolean
  materials: { id: string; name: string }[]
  bgImage?: HTMLImageElement | null
  chapter?: ChapterView | null
  /** Unit names for the scale bar, in the interface language */
  unitLabel?: string
}

export const JOURNEY_RGB: RGB[] = [
  [158, 48, 36],
  [40, 82, 146],
  [116, 56, 136],
  [34, 112, 76],
  [196, 112, 24],
  [24, 118, 132]
]
export const journeyColor = (i: number, a = 1) => rgb(JOURNEY_RGB[((i % JOURNEY_RGB.length) + JOURNEY_RGB.length) % JOURNEY_RGB.length], a)

/** The name of a journey: its character's page, or its own */
export const journeyName = (j: Journey, materials: { id: string; name: string }[]): string => (j.characterId ? materials.find((m) => m.id === j.characterId)?.name : undefined) ?? j.name ?? ''

/**
 * Keeps what is costly between frames: the coloured raster of the land, the coast lines and the
 * symbols. Call heightsChanged() after the heights (or the sea level or style) change, and
 * biomesChanged() after the environments are painted. `res` is raster pixels per map unit (export: more).
 */
export class MapPainter {
  private base: HTMLCanvasElement
  private baseKey = ''
  private dirty: Rect | 'all' | null = 'all'
  private coast: Path2D | null = null
  private echo: Path2D | null = null
  private mountains: { x: number; y: number; sz: number }[] = []
  private hills: { x: number; y: number; s: number }[] = []
  private symbols: BiomeSymbol[] | null = null
  private symbolKey = ''

  constructor(private res = 1) {
    this.base = document.createElement('canvas')
    this.base.width = MAP_W * res
    this.base.height = MAP_H * res
  }

  private grow(rect?: Rect): void {
    if (!rect || this.dirty === 'all') {
      this.dirty = 'all'
      return
    }
    this.dirty = this.dirty ? { x0: Math.min(this.dirty.x0, rect.x0), y0: Math.min(this.dirty.y0, rect.y0), x1: Math.max(this.dirty.x1, rect.x1), y1: Math.max(this.dirty.y1, rect.y1) } : rect
  }

  /** Only the cells in rect changed (a brush); without rect, everything */
  heightsChanged(rect?: Rect): void {
    this.coast = null
    this.symbols = null
    this.grow(rect)
  }

  /** The environments under rect were painted */
  biomesChanged(rect?: Rect): void {
    this.symbols = null
    this.grow(rect)
  }

  private buildBase(doc: MapDoc, pal: Palette): void {
    const key = `${doc.style}|${doc.sea}|${doc.layers.relief}|${doc.layers.biomes}`
    let area: Rect
    if (key !== this.baseKey || this.dirty === 'all') area = { x0: 0, y0: 0, x1: GW - 1, y1: GH - 1 }
    else if (this.dirty) area = this.dirty
    else return
    this.baseKey = key
    this.dirty = null
    const R = this.res
    // in raster pixels, with a margin for the shading and the blending of environments
    const px0 = Math.max(0, (area.x0 - 2) * CELL * R)
    const py0 = Math.max(0, (area.y0 - 2) * CELL * R)
    const px1 = Math.min(MAP_W * R, (area.x1 + 3) * CELL * R)
    const py1 = Math.min(MAP_H * R, (area.y1 + 3) * CELL * R)
    const w = px1 - px0
    const hgt = py1 - py0
    if (w <= 0 || hgt <= 0) return
    const ctx = this.base.getContext('2d')!
    const img = ctx.createImageData(w, hgt)
    const d = img.data
    const h = doc.heights
    const bio = doc.biomes
    const s = doc.sea
    const relief = doc.layers.relief
    const useBiomes = doc.layers.biomes && !pal.flat
    const table = BIOMES.map((b) => pal.biome[b])
    const c: number[] = [0, 0, 0]
    const lc: number[] = [0, 0, 0]
    for (let y = py0; y < py1; y++)
      for (let x = px0; x < px1; x++) {
        const mx = (x + 0.5) / R
        const my = (y + 0.5) / R
        const v = heightAt(h, mx, my)
        if (v < s) {
          const t = Math.min(1, (s - v) / 0.3)
          for (let k = 0; k < 3; k++) c[k] = pal.shallow[k] + (pal.deep[k] - pal.shallow[k]) * t
        } else {
          if (useBiomes) {
            // the four nearest cells' colours, blended, so the edges of an environment are soft
            const fx = Math.min(GW - 1.001, Math.max(0, mx / CELL - 0.5))
            const fy = Math.min(GH - 1.001, Math.max(0, my / CELL - 0.5))
            const x0 = Math.floor(fx)
            const y0 = Math.floor(fy)
            const tx0 = fx - x0
            const ty0 = fy - y0
            const i = y0 * GW + x0
            const a = table[bio[i]] ?? pal.low
            const b = table[bio[i + 1]] ?? pal.low
            const cc = table[bio[i + GW]] ?? pal.low
            const dd = table[bio[i + GW + 1]] ?? pal.low
            for (let k = 0; k < 3; k++) {
              const top = a[k] + (b[k] - a[k]) * tx0
              const bot = cc[k] + (dd[k] - cc[k]) * tx0
              lc[k] = top + (bot - top) * ty0
            }
          } else for (let k = 0; k < 3; k++) lc[k] = pal.low[k]
          // high land turns towards the colour of bare rock, whatever grows below
          const t = Math.min(1, (v - s) / (1 - s))
          const up = Math.min(1, Math.pow(t * 1.2, 2.2)) * 0.8
          for (let k = 0; k < 3; k++) c[k] = lc[k] + (pal.high[k] - lc[k]) * up
          if (relief && !pal.flat) {
            // light from the north-west
            // soft on low land, so the environments' colours stay clean; stronger in the hills and mountains
            const sh = Math.max(-0.16, Math.min(0.05, (heightAt(h, mx - 2, my - 2) - heightAt(h, mx + 2, my + 2)) * 5)) * (0.3 + 0.7 * Math.min(1, t * 2))
            for (let k = 0; k < 3; k++) c[k] *= 1 + sh
          }
        }
        const n = (hash2(Math.floor(mx / 2), Math.floor(my / 2), 3) - 0.5) * 2 * pal.grain
        const i = ((y - py0) * w + (x - px0)) * 4
        d[i] = c[0] + n
        d[i + 1] = c[1] + n
        d[i + 2] = c[2] + n
        d[i + 3] = 255
      }
    ctx.putImageData(img, px0, py0)
  }

  private buildLines(doc: MapDoc): void {
    const key = `${doc.density}|${doc.sea}`
    if (!this.symbols || key !== this.symbolKey) {
      this.symbols = biomeSymbols(doc.biomes, doc.heights, doc.sea, doc.density)
      this.symbolKey = key
    }
    if (this.coast) return
    const toPath = (segs: number[]) => {
      const p = new Path2D()
      for (let i = 0; i < segs.length; i += 4) {
        p.moveTo(segs[i], segs[i + 1])
        p.lineTo(segs[i + 2], segs[i + 3])
      }
      return p
    }
    this.coast = toPath(contour(doc.heights, doc.sea))
    const e: number[] = []
    contour(doc.heights, doc.sea - 0.016, e)
    contour(doc.heights, doc.sea - 0.045, e)
    this.echo = toPath(e)
    this.mountains = mountainsOf(doc.heights, doc.sea)
    this.hills = hillsOf(doc.heights, doc.sea)
  }

  draw(ctx: CanvasRenderingContext2D, doc: MapDoc, o: DrawOptions): void {
    const pal = PALETTES[doc.style]
    const L = doc.layers
    this.buildBase(doc, pal)
    this.buildLines(doc)
    ctx.save()
    ctx.setTransform(o.transform)
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(this.base, 0, 0, MAP_W, MAP_H)
    if (L.image && o.bgImage && doc.bg) {
      ctx.globalAlpha = doc.bg.opacity
      ctx.drawImage(o.bgImage, 0, 0, MAP_W, MAP_H)
      ctx.globalAlpha = 1
    }
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    // the sea echoes the coast, then the coast itself
    if (L.relief && this.echo) {
      ctx.strokeStyle = rgb(pal.seaInk, pal.flat ? 0.45 : 0.28)
      ctx.lineWidth = 0.7
      ctx.stroke(this.echo)
    }
    if (this.coast) {
      ctx.strokeStyle = rgb(pal.ink, 0.95)
      ctx.lineWidth = 1.3
      ctx.stroke(this.coast)
    }
    // the symbols first, then the rivers and roads through the gaps left for them
    const rivers = L.rivers ? doc.lines.filter((l) => l.k === 'river').map((l) => riverToSea(l.pts, doc.heights, doc.sea)) : []
    const roads = L.roads ? doc.lines.filter((l) => l.k === 'road' || l.k === 'path') : []
    if (L.features) this.features(ctx, doc, pal, rivers, roads)
    for (const pts of rivers) this.line(ctx, 'river', pts, pal)
    if (L.borders) for (const l of doc.lines) if (l.k === 'border') this.line(ctx, l.k, l.pts, pal)
    for (const l of roads) this.line(ctx, l.k, l.pts, pal)
    if (o.sel?.kind === 'line' && !o.forExport) {
      const l = doc.lines.find((x) => x.id === o.sel!.id)
      if (l) {
        ctx.save()
        ctx.strokeStyle = 'rgba(15,59,51,0.35)'
        ctx.lineWidth = 7
        ctx.setLineDash([])
        polyline(ctx, l.pts)
        ctx.stroke()
        ctx.restore()
      }
    }
    if (L.journeys && doc.journeys.length) this.journeys(ctx, doc, o)
    this.decorations(ctx, doc, pal, o)
    if (L.labels) for (const lb of doc.labels) if (!(o.forExport && lb.k === 'note')) drawLabel(ctx, lb, pal, !o.forExport && o.sel?.kind === 'label' && o.sel.id === lb.id)
    if (L.pins)
      for (const p of doc.pins) {
        const faint = !!o.chapter?.unseen.has(p.id)
        if (faint) ctx.globalAlpha = 0.28
        drawPin(ctx, p, faint ? '' : pinName(p, o.materials), pal, !o.forExport && o.sel?.kind === 'pin' && o.sel.id === p.id)
        ctx.globalAlpha = 1
      }
    ctx.restore()
  }

  private journeys(ctx: CanvasRenderingContext2D, doc: MapDoc, o: DrawOptions): void {
    const shown: Journey[] = []
    doc.journeys.forEach((j, n) => {
      const stops = o.chapter ? stopsUpTo(j, o.chapter.index, o.chapter.upTo) : j.stops
      const legs = journeyLegs({ ...j, stops }, doc.pins, doc.lines)
      if (!legs.length) return
      shown.push(j)
      const selected = !o.forExport && o.sel?.kind === 'journey' && o.sel.id === j.id
      // a little apart from each other, so two journeys on the same road are both seen
      const off = (n % 3) - 1
      ctx.save()
      ctx.translate(off * 1.6, off * 1.6)
      if (selected) {
        ctx.strokeStyle = 'rgba(15,59,51,0.25)'
        ctx.lineWidth = 8
        ctx.setLineDash([])
        for (const l of legs) {
          smoothLine(ctx, l.pts)
          ctx.stroke()
        }
      }
      ctx.strokeStyle = journeyColor(j.color, 0.9)
      ctx.lineWidth = 2.1
      ctx.setLineDash([6, 3.5])
      for (const l of legs) {
        smoothLine(ctx, l.pts)
        ctx.stroke()
      }
      ctx.setLineDash([])
      // the stops, and an arrow at the last one
      ctx.fillStyle = journeyColor(j.color)
      ctx.strokeStyle = rgb(PALETTES[doc.style].paper)
      ctx.lineWidth = 1
      for (const l of legs) {
        ctx.beginPath()
        ctx.arc(l.from.x, l.from.y, 2.6, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      const last = legs[legs.length - 1]
      const n2 = last.pts.length
      const ax = last.pts[n2 - 2]
      const ay = last.pts[n2 - 1]
      let bx = last.pts[n2 - 4]
      let by = last.pts[n2 - 3]
      // the arrow points along the last few units of the way
      for (let k = n2 - 4; k >= 0; k -= 2) {
        bx = last.pts[k]
        by = last.pts[k + 1]
        if (Math.hypot(ax - bx, ay - by) > 8) break
      }
      const ang = Math.atan2(ay - by, ax - bx)
      const tipX = ax - Math.cos(ang) * 6
      const tipY = ay - Math.sin(ang) * 6
      ctx.beginPath()
      ctx.moveTo(tipX, tipY)
      ctx.lineTo(tipX - Math.cos(ang - 0.45) * 8, tipY - Math.sin(ang - 0.45) * 8)
      ctx.lineTo(tipX - Math.cos(ang + 0.45) * 8, tipY - Math.sin(ang + 0.45) * 8)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    })
    if (!shown.length) return
    // the legend: who goes where
    const pal = PALETTES[doc.style]
    ctx.save()
    ctx.font = `600 12px "${LABEL_FONT}", serif`
    const names = shown.map((j) => journeyName(j, o.materials) || tx('מסע'))
    const w = Math.max(...names.map((n) => ctx.measureText(n).width)) + 44
    const h = shown.length * 17 + 12
    const x = MAP_W - 24 - w
    const y = 24
    ctx.fillStyle = rgb(pal.paper, 0.88)
    ctx.strokeStyle = rgb(pal.ink, 0.6)
    ctx.lineWidth = 0.8
    ctx.fillRect(x, y, w, h)
    ctx.strokeRect(x, y, w, h)
    const rtl = document.documentElement.dir === 'rtl'
    shown.forEach((j, i) => {
      const ly = y + 14 + i * 17
      const lx0 = rtl ? x + w - 34 : x + 8
      ctx.strokeStyle = journeyColor(j.color)
      ctx.lineWidth = 2.1
      ctx.setLineDash([6, 3.5])
      ctx.beginPath()
      ctx.moveTo(lx0, ly)
      ctx.lineTo(lx0 + 26, ly)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = rgb(pal.ink)
      ctx.textBaseline = 'middle'
      ctx.textAlign = rtl ? 'right' : 'left'
      ctx.direction = isRtl(names[i]) ? 'rtl' : 'ltr'
      ctx.fillText(names[i], rtl ? lx0 - 6 : lx0 + 32, ly + 1)
    })
    ctx.restore()
  }
  private line(ctx: CanvasRenderingContext2D, k: LineKind, pts: number[], pal: Palette): void {
    if (pts.length < 4) return
    ctx.setLineDash([])
    if (k === 'river') {
      // thin at the source, wide at the mouth
      ctx.strokeStyle = rgb(pal.river, 0.95)
      const n = pts.length / 2
      for (let i = 1; i < n; i++) {
        ctx.lineWidth = 0.7 + 1.9 * (i / n)
        ctx.beginPath()
        const ax = i > 1 ? (pts[(i - 2) * 2] + pts[(i - 1) * 2]) / 2 : pts[0]
        const ay = i > 1 ? (pts[(i - 2) * 2 + 1] + pts[(i - 1) * 2 + 1]) / 2 : pts[1]
        const bx = pts[(i - 1) * 2]
        const by = pts[(i - 1) * 2 + 1]
        const cx = i < n - 1 ? (pts[(i - 1) * 2] + pts[i * 2]) / 2 : pts[i * 2]
        const cy = i < n - 1 ? (pts[(i - 1) * 2 + 1] + pts[i * 2 + 1]) / 2 : pts[i * 2 + 1]
        ctx.moveTo(ax, ay)
        ctx.quadraticCurveTo(bx, by, cx, cy)
        if (i === n - 1) ctx.lineTo(pts[i * 2], pts[i * 2 + 1])
        ctx.stroke()
      }
      return
    }
    if (k === 'road') {
      ctx.strokeStyle = rgb(pal.road, 0.85)
      ctx.lineWidth = 1.5
      ctx.setLineDash([5, 4])
    } else if (k === 'path') {
      ctx.strokeStyle = rgb(pal.road, 0.8)
      ctx.lineWidth = 1.3
      ctx.setLineDash([0.1, 3.4])
    } else {
      ctx.strokeStyle = rgb(pal.border, 0.75)
      ctx.lineWidth = 1.7
      ctx.setLineDash([7, 3, 0.1, 3])
    }
    smoothLine(ctx, pts)
    ctx.stroke()
    ctx.setLineDash([])
  }

  private clearKey: unknown[] = []
  private clear: Uint8Array | null = null

  private features(ctx: CanvasRenderingContext2D, doc: MapDoc, pal: Palette, rivers: number[][], roads: MapLine[]): void {
    // where rivers and roads run, nothing grows over them (kept until the lines or the land change)
    const key = [doc.lines, doc.heights, doc.sea, rivers.length, roads.length, this.coast]
    if (!this.clear || key.some((k, i) => k !== this.clearKey[i])) {
      this.clear = lineClearance([...rivers.map((pts) => ({ pts, r: 4 })), ...roads.map((l) => ({ pts: l.pts, r: 3.5 }))])
      this.clearKey = key
    }
    const m0 = this.clear
    type Item = { y: number; draw: () => void }
    const items: Item[] = []
    for (const st of this.symbols ?? []) if (!onClearance(m0, [[st.x, st.y], [st.x, st.y - 3.5 * st.s], [st.x - 2.5, st.y - 1.5], [st.x + 2.5, st.y - 1.5]])) items.push({ y: st.y, draw: () => drawBiomeSymbol(ctx, st.k, st.x, st.y, st.s, pal) })
    for (const h of this.hills) if (!onClearance(m0, [[h.x, h.y], [h.x - 5 * h.s, h.y], [h.x + 4 * h.s, h.y], [h.x, h.y - 4 * h.s]])) items.push({ y: h.y, draw: () => drawHill(ctx, h.x, h.y, h.s, pal) })
    for (const m of this.mountains)
      if (!onClearance(m0, [[m.x, m.y], [m.x - m.sz * 0.8, m.y], [m.x + m.sz * 0.7, m.y], [m.x - m.sz * 0.1, m.y - m.sz], [m.x - m.sz * 0.4, m.y - m.sz * 0.5], [m.x + m.sz * 0.4, m.y - m.sz * 0.5]]))
        items.push({ y: m.y, draw: () => drawMountain(ctx, m.x, m.y, m.sz, pal) })
    items.sort((a, b) => a.y - b.y)
    for (const it of items) it.draw()
  }

  private decorations(ctx: CanvasRenderingContext2D, doc: MapDoc, pal: Palette, o: DrawOptions): void {
    if (doc.layers.scale) drawScaleBar(ctx, doc, pal, o.unitLabel ?? tx('ק״מ'))
    // compass
    ctx.strokeStyle = rgb(pal.ink, 0.85)
    ctx.fillStyle = rgb(pal.ink, 0.85)
    ctx.lineWidth = 1
    const cx = 70
    const cy = 560
    ctx.beginPath()
    ctx.arc(cx, cy, 24, 0, Math.PI * 2)
    ctx.stroke()
    ;[
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0]
    ].forEach(([dx, dy], i) => {
      ctx.beginPath()
      ctx.moveTo(cx + dx * 34, cy + dy * 34)
      ctx.lineTo(cx + dy * 6, cy - dx * 6)
      ctx.lineTo(cx - dy * 6, cy + dx * 6)
      ctx.closePath()
      if (i === 0) ctx.fill()
      else ctx.stroke()
    })
    ctx.font = `600 13px "${LABEL_FONT}", serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(tx('צ'), cx, cy - 40)
    // frame
    ctx.strokeStyle = rgb(pal.ink, 0.9)
    ctx.lineWidth = 3
    ctx.strokeRect(6, 6, MAP_W - 12, MAP_H - 12)
    ctx.lineWidth = 0.8
    ctx.strokeRect(12, 12, MAP_W - 24, MAP_H - 24)
    if (!pal.flat) {
      // old paper: darker towards the edges
      const g = ctx.createRadialGradient(MAP_W / 2, MAP_H / 2, MAP_H * 0.45, MAP_W / 2, MAP_H / 2, MAP_W * 0.62)
      g.addColorStop(0, 'rgba(110,80,40,0)')
      g.addColorStop(1, 'rgba(110,80,40,0.16)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, MAP_W, MAP_H)
    }
  }
}


function polyline(ctx: CanvasRenderingContext2D, pts: number[]): void {
  ctx.beginPath()
  ctx.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
}

/** A line through the points, rounded between them */
function smoothLine(ctx: CanvasRenderingContext2D, pts: number[]): void {
  const n = pts.length / 2
  ctx.beginPath()
  ctx.moveTo(pts[0], pts[1])
  if (n === 2) {
    ctx.lineTo(pts[2], pts[3])
    return
  }
  for (let i = 1; i < n - 1; i++) {
    const mx = (pts[i * 2] + pts[i * 2 + 2]) / 2
    const my = (pts[i * 2 + 1] + pts[i * 2 + 3]) / 2
    ctx.quadraticCurveTo(pts[i * 2], pts[i * 2 + 1], mx, my)
  }
  ctx.lineTo(pts[(n - 1) * 2], pts[(n - 1) * 2 + 1])
}

function drawMountain(ctx: CanvasRenderingContext2D, x: number, y: number, z: number, pal: Palette): void {
  ctx.setLineDash([])
  ctx.fillStyle = rgb(pal.low)
  ctx.strokeStyle = rgb(pal.ink, 0.9)
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.moveTo(x - z, y)
  ctx.lineTo(x - z * 0.1, y - z * 1.05)
  ctx.lineTo(x + z * 0.9, y)
  ctx.closePath()
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(x - z, y)
  ctx.lineTo(x - z * 0.1, y - z * 1.05)
  ctx.lineTo(x + z * 0.9, y)
  ctx.stroke()
  // shaded side
  ctx.lineWidth = 0.6
  ctx.strokeStyle = rgb(pal.ink, 0.55)
  for (let k = 1; k <= 3; k++) {
    const t = k / 4
    ctx.beginPath()
    ctx.moveTo(x - z * 0.1 + z * t * 0.5, y - z * 1.05 * (1 - t * 0.5))
    ctx.lineTo(x - z * 0.1 + z * t * 0.85, y)
    ctx.stroke()
  }
}

function drawHill(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, pal: Palette): void {
  ctx.setLineDash([])
  ctx.strokeStyle = rgb(pal.ink, 0.8)
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(x - 7 * s, y)
  ctx.quadraticCurveTo(x - 1 * s, y - 7 * s, x + 6 * s, y)
  ctx.stroke()
  ctx.lineWidth = 0.6
  ctx.beginPath()
  ctx.moveTo(x + 1.5 * s, y - 2.8 * s)
  ctx.quadraticCurveTo(x + 3.5 * s, y - 1.5 * s, x + 4 * s, y)
  ctx.stroke()
}

/** The symbol of an environment, standing on its point (round 20) */
export function drawBiomeSymbol(ctx: CanvasRenderingContext2D, k: Biome, x: number, y: number, s: number, pal: Palette): void {
  ctx.setLineDash([])
  ctx.strokeStyle = rgb(pal.ink, 0.75)
  ctx.lineWidth = 0.8
  switch (k) {
    case 'forest':
      ctx.beginPath()
      ctx.moveTo(x, y + 1)
      ctx.lineTo(x, y + 4 * s)
      ctx.stroke()
      ctx.fillStyle = rgb(pal.forest, 0.95)
      ctx.beginPath()
      ctx.arc(x, y - 1.5 * s, 3.4 * s, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      break
    case 'pine':
      ctx.fillStyle = rgb(pal.forestDark, 0.95)
      ctx.beginPath()
      ctx.moveTo(x, y - 7 * s)
      ctx.lineTo(x + 3.2 * s, y + 1.5 * s)
      ctx.lineTo(x - 3.2 * s, y + 1.5 * s)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x, y + 1.5 * s)
      ctx.lineTo(x, y + 3.5 * s)
      ctx.stroke()
      break
    case 'jungle': {
      // a palm: a bent trunk and drooping fronds
      const tx0 = x + 1.2 * s
      const ty0 = y - 5.5 * s
      ctx.beginPath()
      ctx.moveTo(x - 0.6 * s, y + 3 * s)
      ctx.quadraticCurveTo(x - 0.4 * s, y - 2 * s, tx0, ty0)
      ctx.stroke()
      ctx.strokeStyle = rgb(pal.flat ? pal.ink : pal.forestDark, 0.95)
      ctx.lineWidth = 1.1
      ctx.beginPath()
      for (const [dx, dy] of [
        [-4.6, 0.6],
        [-2.6, -2.2],
        [2.8, -2.4],
        [4.8, 0.8],
        [0.2, -3.4]
      ]) {
        ctx.moveTo(tx0, ty0)
        ctx.quadraticCurveTo(tx0 + dx * 0.55 * s, ty0 + (dy - 1.6) * s, tx0 + dx * s, ty0 + (dy + 1.6) * s)
      }
      ctx.stroke()
      break
    }
    case 'grass':
      // a tuft of grass
      ctx.strokeStyle = rgb(pal.ink, 0.5)
      ctx.lineWidth = 0.7
      ctx.beginPath()
      ctx.moveTo(x - 0.6 * s, y)
      ctx.quadraticCurveTo(x - 1.2 * s, y - 2 * s, x - 2.6 * s, y - 3.2 * s)
      ctx.moveTo(x, y)
      ctx.lineTo(x + 0.2 * s, y - 4.2 * s)
      ctx.moveTo(x + 0.6 * s, y)
      ctx.quadraticCurveTo(x + 1.2 * s, y - 2 * s, x + 2.6 * s, y - 3.2 * s)
      ctx.stroke()
      break
    case 'steppe':
      // a low bush on a line of ground
      ctx.strokeStyle = rgb(pal.ink, 0.5)
      ctx.lineWidth = 0.7
      ctx.beginPath()
      ctx.moveTo(x - 3.5 * s, y)
      ctx.lineTo(x + 3.5 * s, y)
      ctx.moveTo(x - 1.8 * s, y)
      ctx.quadraticCurveTo(x - 1.6 * s, y - 2.4 * s, x, y - 2.4 * s)
      ctx.quadraticCurveTo(x + 1.6 * s, y - 2.4 * s, x + 1.8 * s, y)
      ctx.stroke()
      break
    case 'desert': {
      // a dune: a curved crest with its shaded side, and a few grains of sand
      const crest = (c: CanvasRenderingContext2D) => {
        c.moveTo(x - 7 * s, y + 1 * s)
        c.quadraticCurveTo(x - 2 * s, y - 4.4 * s, x + 6 * s, y + 1 * s)
      }
      if (!pal.flat) {
        ctx.fillStyle = rgb(pal.road, 0.22)
        ctx.beginPath()
        ctx.moveTo(x - 1.6 * s, y - 1.7 * s)
        ctx.quadraticCurveTo(x + 2.4 * s, y - 1.3 * s, x + 6 * s, y + 1 * s)
        ctx.quadraticCurveTo(x + 1.5 * s, y + 0.4 * s, x - 1.6 * s, y - 1.7 * s)
        ctx.fill()
      }
      ctx.strokeStyle = rgb(pal.flat ? pal.ink : pal.road, 0.85)
      ctx.lineWidth = 0.9
      ctx.beginPath()
      crest(ctx)
      ctx.stroke()
      ctx.fillStyle = rgb(pal.flat ? pal.ink : pal.road, 0.6)
      for (const [dx, dy] of [
        [-4, 2.6],
        [-1, 3.1],
        [2.4, 2.8]
      ]) {
        ctx.beginPath()
        ctx.arc(x + dx * s, y + dy * s, 0.35, 0, Math.PI * 2)
        ctx.fill()
      }
      break
    }
    case 'snow':
      // a small snowflake
      ctx.strokeStyle = rgb(pal.seaInk, 0.5)
      ctx.lineWidth = 0.6
      ctx.beginPath()
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3 + Math.PI / 2
        ctx.moveTo(x - Math.cos(a) * 2.4 * s, y - 2 - Math.sin(a) * 2.4 * s)
        ctx.lineTo(x + Math.cos(a) * 2.4 * s, y - 2 + Math.sin(a) * 2.4 * s)
      }
      ctx.stroke()
      break
    case 'swamp':
      // still water and reeds with a cattail
      ctx.strokeStyle = rgb(pal.seaInk, 0.7)
      ctx.lineWidth = 0.8
      ctx.beginPath()
      ctx.moveTo(x - 5 * s, y)
      ctx.lineTo(x - 1.2 * s, y)
      ctx.moveTo(x + 0.4 * s, y)
      ctx.lineTo(x + 4.6 * s, y)
      ctx.moveTo(x - 2.8 * s, y + 2 * s)
      ctx.lineTo(x + 2.2 * s, y + 2 * s)
      ctx.stroke()
      ctx.strokeStyle = rgb(pal.ink, 0.7)
      ctx.lineWidth = 0.7
      ctx.beginPath()
      ctx.moveTo(x - 1.4 * s, y - 0.4)
      ctx.quadraticCurveTo(x - 1.6 * s, y - 3 * s, x - 3 * s, y - 4.6 * s)
      ctx.moveTo(x - 0.4 * s, y - 0.4)
      ctx.lineTo(x - 0.2 * s, y - 6.2 * s)
      ctx.moveTo(x + 0.6 * s, y - 0.4)
      ctx.quadraticCurveTo(x + 1 * s, y - 2.6 * s, x + 2.4 * s, y - 4 * s)
      ctx.stroke()
      ctx.fillStyle = rgb(pal.flat ? pal.ink : pal.road, 0.9)
      ctx.beginPath()
      ctx.ellipse(x - 0.2 * s, y - 5.4 * s, 0.75 * s, 1.5 * s, 0, 0, Math.PI * 2)
      ctx.fill()
      break
    case 'none':
      break
  }
}

/** The scale bar: four parts, light and dark, and the length under its end */
function drawScaleBar(ctx: CanvasRenderingContext2D, doc: MapDoc, pal: Palette, unit: string): void {
  const { value, units } = scaleBarLength(doc.scale)
  const x1 = MAP_W - 44
  const x0 = x1 - units
  const y = MAP_H - 44
  ctx.save()
  ctx.setLineDash([])
  ctx.strokeStyle = rgb(pal.ink, 0.9)
  ctx.lineWidth = 0.8
  for (let i = 0; i < 4; i++) {
    const a = x0 + (units * i) / 4
    ctx.fillStyle = i % 2 ? rgb(pal.paper) : rgb(pal.ink, 0.85)
    ctx.fillRect(a, y, units / 4, 4)
    ctx.strokeRect(a, y, units / 4, 4)
  }
  ctx.fillStyle = rgb(pal.ink, 0.9)
  ctx.font = `500 11px "${LABEL_FONT}", serif`
  ctx.textBaseline = 'top'
  ctx.textAlign = 'center'
  ctx.direction = 'ltr'
  ctx.fillText('0', x0, y + 7)
  ctx.fillText(String(value), x1, y + 7)
  ctx.fillText(String(value / 2), (x0 + x1) / 2, y + 7)
  ctx.direction = isRtl(unit) ? 'rtl' : 'ltr'
  ctx.fillText(unit, (x0 + x1) / 2, y + 19)
  ctx.restore()
}

// ---------------------------------------------------------------------------
// Places and names
// ---------------------------------------------------------------------------

const PIN_LABEL_SIZE = 13

/** The symbol of a place, centred on its point */
export function drawPinSymbol(ctx: CanvasRenderingContext2D, sym: PinSym, x: number, y: number, pal: Palette): void {
  const ink = rgb(pal.ink, 0.95)
  const paper = rgb(pal.paper)
  const red = rgb(pal.pin)
  ctx.setLineDash([])
  ctx.lineWidth = 1.2
  ctx.strokeStyle = ink
  ctx.fillStyle = paper
  ctx.beginPath()
  switch (sym) {
    case 'dot':
      ctx.arc(x, y, 4.2, 0, Math.PI * 2)
      ctx.fillStyle = red
      ctx.fill()
      ctx.lineWidth = 1.4
      ctx.strokeStyle = paper
      ctx.stroke()
      break
    case 'city':
      ctx.arc(x, y, 6.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x, y, 3.3, 0, Math.PI * 2)
      ctx.fillStyle = red
      ctx.fill()
      break
    case 'village':
      ctx.moveTo(x - 4.5, y + 4)
      ctx.lineTo(x - 4.5, y - 1)
      ctx.lineTo(x, y - 5.5)
      ctx.lineTo(x + 4.5, y - 1)
      ctx.lineTo(x + 4.5, y + 4)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      break
    case 'fort': {
      const w = 6
      ctx.moveTo(x - w, y + 5)
      ctx.lineTo(x - w, y - 5)
      for (let i = 0; i < 3; i++) {
        const bx = x - w + i * 4
        ctx.lineTo(bx + 2, y - 5)
        ctx.lineTo(bx + 2, y - 3)
        ctx.lineTo(bx + 4, y - 3)
        ctx.lineTo(bx + 4, y - 5)
      }
      ctx.lineTo(x + w, y + 5)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x, y + 5, 2, Math.PI, 0)
      ctx.fillStyle = ink
      ctx.fill()
      break
    }
    case 'tower':
      ctx.moveTo(x - 3, y + 6)
      ctx.lineTo(x - 3, y - 6)
      ctx.lineTo(x - 1.5, y - 6)
      ctx.lineTo(x - 1.5, y - 4.5)
      ctx.lineTo(x + 0, y - 4.5)
      ctx.lineTo(x + 0, y - 6)
      ctx.lineTo(x + 1.5, y - 6)
      ctx.lineTo(x + 1.5, y - 4.5)
      ctx.lineTo(x + 3, y - 4.5)
      ctx.lineTo(x + 3, y + 6)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      break
    case 'port':
      ctx.lineWidth = 1.4
      ctx.arc(x, y - 4.5, 1.8, 0, Math.PI * 2)
      ctx.moveTo(x, y - 2.7)
      ctx.lineTo(x, y + 5)
      ctx.moveTo(x - 3, y - 0.5)
      ctx.lineTo(x + 3, y - 0.5)
      ctx.moveTo(x - 5, y + 1.5)
      ctx.quadraticCurveTo(x - 4, y + 5.5, x, y + 5.5)
      ctx.quadraticCurveTo(x + 4, y + 5.5, x + 5, y + 1.5)
      ctx.stroke()
      break
    case 'ruin':
      ctx.moveTo(x - 5, y + 5)
      ctx.lineTo(x + 5, y + 5)
      ctx.moveTo(x - 3.5, y + 5)
      ctx.lineTo(x - 3.5, y - 4)
      ctx.lineTo(x - 1.5, y - 2.5)
      ctx.lineTo(x - 1.5, y + 5)
      ctx.moveTo(x + 2, y + 5)
      ctx.lineTo(x + 2, y - 1)
      ctx.lineTo(x + 3.8, y + 0.5)
      ctx.lineTo(x + 3.8, y + 5)
      ctx.stroke()
      break
    case 'cave':
      ctx.moveTo(x - 6, y + 4)
      ctx.quadraticCurveTo(x, y - 9, x + 6, y + 4)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x - 2.5, y + 4)
      ctx.quadraticCurveTo(x, y - 2.5, x + 2.5, y + 4)
      ctx.closePath()
      ctx.fillStyle = ink
      ctx.fill()
      break
    case 'bridge':
      ctx.lineWidth = 1.4
      ctx.moveTo(x - 7, y + 1)
      ctx.quadraticCurveTo(x, y - 6, x + 7, y + 1)
      ctx.moveTo(x - 7, y + 4)
      ctx.quadraticCurveTo(x, y - 3, x + 7, y + 4)
      ctx.stroke()
      break
  }
}

function drawPin(ctx: CanvasRenderingContext2D, p: MapPin, name: string, pal: Palette, selected: boolean): void {
  if (selected) {
    ctx.save()
    ctx.fillStyle = 'rgba(15,59,51,0.18)'
    ctx.strokeStyle = 'rgba(15,59,51,0.9)'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.arc(p.x, p.y, 11, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }
  drawPinSymbol(ctx, p.sym, p.x, p.y, pal)
  if (!name) return
  ctx.font = `700 ${PIN_LABEL_SIZE}px "${LABEL_FONT}", serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.direction = isRtl(name) ? 'rtl' : 'ltr'
  ctx.lineWidth = 3
  ctx.strokeStyle = rgb(pal.paper, 0.9)
  ctx.lineJoin = 'round'
  ctx.strokeText(name, p.x, p.y + 9)
  ctx.fillStyle = rgb(pal.ink)
  ctx.fillText(name, p.x, p.y + 9)
  ctx.direction = 'inherit'
}

export const isRtl = (s: string) => /[֐-׿יִ-ﭏ؀-ۿ]/.test(s)

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
const graphemes = (s: string) => (segmenter ? [...segmenter.segment(s)].map((g) => g.segment) : [...s])

function labelFont(lb: MapLabel): string {
  const fam = `"${lb.font || LABEL_FONT}", serif`
  return lb.k === 'sea' ? `italic 500 ${lb.size}px ${fam}` : lb.k === 'note' ? `400 ${lb.size}px ${fam}` : `500 ${lb.size}px ${fam}`
}

/** Letters, their widths and the arc they sit on (the same numbers draw the name and find it under the mouse) */
function labelLayout(ctx: CanvasRenderingContext2D, lb: MapLabel): { glyphs: string[]; widths: number[]; spacing: number; total: number; theta: number; radius: number } {
  ctx.font = labelFont(lb)
  const spacing = lb.k === 'sea' ? lb.size * 0.35 : lb.k === 'region' ? lb.size * 0.15 : 0
  let glyphs = graphemes(lb.text)
  if (isRtl(lb.text)) glyphs = glyphs.reverse()
  const widths = glyphs.map((g) => ctx.measureText(g).width + spacing)
  const total = widths.reduce((a, b) => a + b, 0) - spacing
  const theta = Math.max(-1, Math.min(1, lb.arc)) * 1.6
  const radius = Math.abs(theta) > 0.02 ? total / Math.abs(theta) : Infinity
  return { glyphs, widths, spacing, total, theta, radius }
}

export function drawLabel(ctx: CanvasRenderingContext2D, lb: MapLabel, pal: Palette, selected: boolean): void {
  if (!lb.text.trim()) return
  ctx.save()
  ctx.translate(lb.x, lb.y)
  ctx.rotate((lb.angle * Math.PI) / 180)
  const { glyphs, widths, spacing, total, theta, radius } = labelLayout(ctx, lb)
  if (lb.k === 'note') {
    ctx.fillStyle = 'rgba(255,236,160,0.92)'
    ctx.strokeStyle = 'rgba(150,120,40,0.6)'
    ctx.lineWidth = 0.8
    ctx.fillRect(-total / 2 - 5, -lb.size * 0.8, total + 10, lb.size * 1.6)
    ctx.strokeRect(-total / 2 - 5, -lb.size * 0.8, total + 10, lb.size * 1.6)
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.direction = 'ltr' // the letters are placed one by one, in visual order
  ctx.fillStyle = lb.k === 'sea' ? rgb(pal.seaInk, 0.85) : lb.k === 'note' ? 'rgba(60,50,20,1)' : rgb(pal.ink, 0.8)
  let at = -total / 2
  for (let i = 0; i < glyphs.length; i++) {
    const mid = at + (widths[i] - spacing) / 2
    ctx.save()
    if (Number.isFinite(radius)) {
      const phi = mid / radius
      const sign = theta > 0 ? 1 : -1
      ctx.translate(radius * Math.sin(phi), sign * radius * (1 - Math.cos(phi)))
      ctx.rotate(sign * phi)
    } else ctx.translate(mid, 0)
    if (lb.k !== 'note') {
      // a soft edge of paper around the letters, so forests and mountains do not hide them
      ctx.lineWidth = Math.max(2, lb.size * 0.16)
      ctx.lineJoin = 'round'
      ctx.strokeStyle = rgb(pal.paper, 0.7)
      ctx.strokeText(glyphs[i], 0, 0)
    }
    ctx.fillText(glyphs[i], 0, 0)
    ctx.restore()
    at += widths[i]
  }
  if (selected) {
    const sag = Number.isFinite(radius) ? radius * (1 - Math.cos(theta / 2)) : 0
    ctx.strokeStyle = 'rgba(15,59,51,0.9)'
    ctx.setLineDash([4, 3])
    ctx.lineWidth = 1
    const top = theta < 0 ? -lb.size * 0.75 - sag : -lb.size * 0.75
    const bottom = theta > 0 ? lb.size * 0.75 + sag : lb.size * 0.75
    ctx.strokeRect(-total / 2 - 6, top, total + 12, bottom - top)
  }
  ctx.restore()
}

/** Is a point (map units) on the label? */
export function hitLabel(ctx: CanvasRenderingContext2D, lb: MapLabel, x: number, y: number): boolean {
  const { total, theta, radius } = labelLayout(ctx, lb)
  const a = (-lb.angle * Math.PI) / 180
  const dx = x - lb.x
  const dy = y - lb.y
  const lx = dx * Math.cos(a) - dy * Math.sin(a)
  const ly = dx * Math.sin(a) + dy * Math.cos(a)
  const sag = Number.isFinite(radius) ? radius * (1 - Math.cos(theta / 2)) : 0
  const top = theta < 0 ? -lb.size * 0.8 - sag : -lb.size * 0.8
  const bottom = theta > 0 ? lb.size * 0.8 + sag : lb.size * 0.8
  return Math.abs(lx) <= total / 2 + 6 && ly >= top && ly <= bottom
}

/** Is a point on the place (its symbol or its name)? */
export function hitPin(ctx: CanvasRenderingContext2D, p: MapPin, name: string, x: number, y: number): boolean {
  if (Math.hypot(p.x - x, p.y - y) < 9) return true
  if (!name) return false
  ctx.font = `700 ${PIN_LABEL_SIZE}px "${LABEL_FONT}", serif`
  const w = ctx.measureText(name).width
  return Math.abs(x - p.x) <= w / 2 + 2 && y >= p.y + 8 && y <= p.y + 9 + PIN_LABEL_SIZE * 1.2
}

/** For the symbol buttons: a symbol drawn into a small canvas */
export function symbolPreview(canvas: HTMLCanvasElement, draw: (ctx: CanvasRenderingContext2D, pal: Palette) => void, style: MapStyle = 'parchment'): void {
  const dpr = window.devicePixelRatio || 1
  const size = 22
  canvas.width = size * dpr
  canvas.height = size * dpr
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(dpr * 1.25, 0, 0, dpr * 1.25, (size * dpr) / 2, (size * dpr) / 2)
  ctx.clearRect(-20, -20, 40, 40)
  draw(ctx, PALETTES[style])
}

/** Waits for the fonts the map's names use (the canvas draws nothing in a font that is not loaded yet) */
export async function loadMapFonts(doc: MapDoc): Promise<void> {
  const fams = new Set([LABEL_FONT, ...doc.labels.map((l) => l.font).filter((f): f is string => !!f)])
  await Promise.all([...fams].flatMap((f) => [document.fonts.load(`500 20px "${f}"`, 'אב'), document.fonts.load(`700 13px "${f}"`, 'אב'), document.fonts.load(`italic 500 20px "${f}"`, 'אב')])).catch(() => undefined)
}

/** Round 20: the map as a JPEG for the exported book, 2400 pixels wide (300 dpi across 20 cm); private notes and marks left out */
export async function mapPicture(doc: MapDoc, materials: { id: string; name: string }[], unitLabel: string, bgImage?: HTMLImageElement | null): Promise<Uint8Array> {
  await loadMapFonts(doc)
  const k = 2.4
  const cv = document.createElement('canvas')
  cv.width = Math.round(MAP_W * k)
  cv.height = Math.round(MAP_H * k)
  const ctx = cv.getContext('2d')!
  ctx.fillStyle = rgb(PALETTES[doc.style].paper)
  ctx.fillRect(0, 0, cv.width, cv.height)
  new MapPainter(2).draw(ctx, doc, { transform: new DOMMatrix([k, 0, 0, k, 0, 0]), forExport: true, materials, unitLabel, bgImage })
  const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/jpeg', 0.9))
  if (!blob) throw new Error(tx('לא הצלחתי לצייר את המפה'))
  return new Uint8Array(await blob.arrayBuffer())
}
