// Feature 23 (round 19): drawing a map on a canvas. The same function draws the map in the window
// and (next round) the picture that goes into the exported book, so what is seen is what is printed.
// Everything is drawn in map units (1000 × 640) under a transform; only the coloured land and sea
// (from the height grid) is a raster, kept in an offscreen canvas and redrawn only where it changed.

import { tx } from '@shared/i18n'
import {
  CELL,
  GH,
  GW,
  MAP_H,
  MAP_W,
  contour,
  hash2,
  heightAt,
  mountainsOf,
  pinName,
  riverToSea,
  type LineKind,
  type MapDoc,
  type MapLabel,
  type MapPin,
  type MapStyle,
  type PinSym,
  type Rect,
  type StampKind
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
    grain: 5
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
    grain: 3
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
    flat: true
  }
}

const rgb = (c: RGB, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`

export const LABEL_FONT = 'Frank Ruhl Libre'

/** What is selected, to draw it marked */
export type MapSel = { kind: 'pin' | 'label' | 'line'; id: string } | null

export interface DrawOptions {
  /** map units → canvas pixels */
  transform: DOMMatrix
  sel?: MapSel
  /** Leaves out private notes and selection marks */
  forExport?: boolean
  materials: { id: string; name: string }[]
  bgImage?: HTMLImageElement | null
}

/**
 * Keeps what is costly between frames: the coloured raster of the land and the coast lines.
 * Call heightsChanged() after the heights (or the sea level or style) change.
 */
export class MapPainter {
  private base: HTMLCanvasElement
  private baseKey = ''
  private dirty: Rect | 'all' | null = 'all'
  private coast: Path2D | null = null
  private echo: Path2D | null = null
  private mountains: { x: number; y: number; sz: number }[] = []

  constructor() {
    this.base = document.createElement('canvas')
    this.base.width = MAP_W
    this.base.height = MAP_H
  }

  /** Only the cells in rect changed (a brush); without rect, everything */
  heightsChanged(rect?: Rect): void {
    this.coast = null
    if (!rect || this.dirty === 'all') {
      this.dirty = 'all'
      return
    }
    this.dirty = this.dirty ? { x0: Math.min(this.dirty.x0, rect.x0), y0: Math.min(this.dirty.y0, rect.y0), x1: Math.max(this.dirty.x1, rect.x1), y1: Math.max(this.dirty.y1, rect.y1) } : rect
  }

  private buildBase(doc: MapDoc, pal: Palette): void {
    const key = `${doc.style}|${doc.sea}|${doc.layers.relief}`
    let area: Rect
    if (key !== this.baseKey || this.dirty === 'all') area = { x0: 0, y0: 0, x1: GW - 1, y1: GH - 1 }
    else if (this.dirty) area = this.dirty
    else return
    this.baseKey = key
    this.dirty = null
    // in map pixels, with a margin for the shading
    const px0 = Math.max(0, area.x0 * CELL - 4)
    const py0 = Math.max(0, area.y0 * CELL - 4)
    const px1 = Math.min(MAP_W, (area.x1 + 1) * CELL + 4)
    const py1 = Math.min(MAP_H, (area.y1 + 1) * CELL + 4)
    const w = px1 - px0
    const hgt = py1 - py0
    if (w <= 0 || hgt <= 0) return
    const ctx = this.base.getContext('2d')!
    const img = ctx.createImageData(w, hgt)
    const d = img.data
    const h = doc.heights
    const s = doc.sea
    const relief = doc.layers.relief
    const c: number[] = [0, 0, 0]
    for (let y = py0; y < py1; y++)
      for (let x = px0; x < px1; x++) {
        const v = heightAt(h, x + 0.5, y + 0.5)
        if (v < s) {
          const t = Math.min(1, (s - v) / 0.3)
          for (let k = 0; k < 3; k++) c[k] = pal.shallow[k] + (pal.deep[k] - pal.shallow[k]) * t
        } else {
          const t = Math.min(1, (v - s) / (1 - s))
          for (let k = 0; k < 3; k++) c[k] = pal.low[k] + (pal.high[k] - pal.low[k]) * t
          if (relief && !pal.flat) {
            // light from the north-west
            const sh = Math.max(-0.16, Math.min(0.05, (heightAt(h, x - 2, y - 2) - heightAt(h, x + 2, y + 2)) * 5))
            for (let k = 0; k < 3; k++) c[k] *= 1 + sh
          }
        }
        const n = (hash2(x >> 1, y >> 1, 3) - 0.5) * 2 * pal.grain
        const i = ((y - py0) * w + (x - px0)) * 4
        d[i] = c[0] + n
        d[i + 1] = c[1] + n
        d[i + 2] = c[2] + n
        d[i + 3] = 255
      }
    ctx.putImageData(img, px0, py0)
  }

  private buildLines(doc: MapDoc): void {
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
    if (L.rivers) for (const l of doc.lines) if (l.k === 'river') this.line(ctx, l.k, riverToSea(l.pts, doc.heights, doc.sea), pal)
    if (L.borders) for (const l of doc.lines) if (l.k === 'border') this.line(ctx, l.k, l.pts, pal)
    if (L.roads) for (const l of doc.lines) if (l.k === 'road' || l.k === 'path') this.line(ctx, l.k, l.pts, pal)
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
    if (L.features) this.features(ctx, doc, pal)
    this.decorations(ctx, pal)
    if (L.labels) for (const lb of doc.labels) if (!(o.forExport && lb.k === 'note')) drawLabel(ctx, lb, pal, !o.forExport && o.sel?.kind === 'label' && o.sel.id === lb.id)
    if (L.pins) for (const p of doc.pins) drawPin(ctx, p, pinName(p, o.materials), pal, !o.forExport && o.sel?.kind === 'pin' && o.sel.id === p.id)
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

  private features(ctx: CanvasRenderingContext2D, doc: MapDoc, pal: Palette): void {
    type Item = { y: number; draw: () => void }
    const items: Item[] = []
    const s = doc.sea
    for (const st of doc.stamps) {
      // symbols left in the sea by a later change of the coast are not drawn (they come back with the land)
      const v = heightAt(doc.heights, st.x, st.y)
      if (st.k !== 'swamp' && v < s + 0.004) continue
      items.push({ y: st.y, draw: () => drawStamp(ctx, st.k, st.x, st.y, st.s, pal) })
    }
    for (const m of this.mountains) items.push({ y: m.y, draw: () => drawMountain(ctx, m.x, m.y, m.sz, pal) })
    items.sort((a, b) => a.y - b.y)
    for (const it of items) it.draw()
  }

  private decorations(ctx: CanvasRenderingContext2D, pal: Palette): void {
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

export function drawStamp(ctx: CanvasRenderingContext2D, k: StampKind, x: number, y: number, s: number, pal: Palette): void {
  ctx.setLineDash([])
  ctx.strokeStyle = rgb(pal.ink, 0.75)
  ctx.lineWidth = 0.8
  if (k === 'tree') {
    ctx.beginPath()
    ctx.moveTo(x, y + 1)
    ctx.lineTo(x, y + 4 * s)
    ctx.stroke()
    ctx.fillStyle = rgb(pal.forest, 0.95)
    ctx.beginPath()
    ctx.arc(x, y - 1.5 * s, 3.4 * s, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  } else if (k === 'pine') {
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
  } else if (k === 'hill') {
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
  } else if (k === 'swamp') {
    ctx.strokeStyle = rgb(pal.seaInk, 0.8)
    ctx.lineWidth = 0.7
    ctx.beginPath()
    ctx.moveTo(x - 5 * s, y)
    ctx.lineTo(x + 5 * s, y)
    for (const dx of [-3, 0, 3]) {
      ctx.moveTo(x + dx * s, y - 0.5)
      ctx.lineTo(x + dx * s + (dx / 3) * 0.8, y - (dx === 0 ? 4.5 : 3.2) * s)
    }
    ctx.stroke()
  } else {
    // dunes
    ctx.strokeStyle = rgb(pal.road, 0.8)
    ctx.lineWidth = 0.8
    ctx.beginPath()
    ctx.moveTo(x - 6 * s, y)
    ctx.quadraticCurveTo(x - 2 * s, y - 4 * s, x + 2 * s, y - 1 * s)
    ctx.moveTo(x - 1 * s, y + 3 * s)
    ctx.quadraticCurveTo(x + 3 * s, y - 1 * s, x + 7 * s, y + 2 * s)
    ctx.stroke()
  }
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
