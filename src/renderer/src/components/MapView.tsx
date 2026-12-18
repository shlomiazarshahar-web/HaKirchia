// Feature 23 (rounds 19-20): the "מפות" tab. A map of the book's world: land made by the app (or a blank
// page, or a scanned drawing underneath), hand tools (land shape, environments, places, lines, text,
// distances), places that are the book's place pages, three styles and layers. Round 20: environments
// painted with a brush, the map by chapter, characters' journeys, scale and distances, Claude's check
// against the text, and the map as a page of the exported book. Saved in the book's "מפות" folder.

import { tx } from '@shared/i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BIOMES,
  biomeCode,
  bump,
  emptyMap,
  eraseLines,
  firstChapters,
  generateBiomes,
  generateRivers,
  heightsToBytes,
  journeyLegs,
  JOURNEY_COLORS,
  mapDocFrom,
  paintBiome,
  pathLength,
  shownDistance,
  suggestStops,
  travelDays,
  TRAVEL_MODES,
  unitsToKm,
  type Biome,
  type Journey,
  type JourneyStop,
  type MapFinding,
  type TravelMode,
  LAYER_IDS,
  lineDistance,
  MAP_H,
  MAP_W,
  newId,
  newWorld,
  pinName,
  roughen,
  simplify,
  smooth,
  snapToPins,
  blankHeights,
  type LabelKind,
  type LayerId,
  type LineKind,
  type MapDoc,
  type MapInfo,
  type MapLabel,
  type MapPin,
  type MapStyle,
  type PinSym,
  type Rect
} from '@shared/maps'
import { materialsOf, namesOf } from '@shared/background'
import { api, registerFlusher } from '../api'
import { useBg } from './bgctx'
import { Icon } from './Icons'
import { OccurrenceList } from './Background'
import { LABEL_FONT, MapPainter, PALETTES, drawBiomeSymbol, drawPinSymbol, hitLabel, hitPin, journeyColor, journeyName, symbolPreview, type ChapterView, type MapSel } from '../mapdraw'
import { useBookTexts, jumpFor } from '../background'
import { callClaude, useAi, useAiJob, useAiReady } from '../ai'
import { estimateMapCheck, mapFacts, mapPassages, parseMapCheck, type NamedPlace } from '@shared/mapcheck'
import { findQuote, MODELS, usageText } from '@shared/review'
import { newMatterPage } from '@shared/publish'
import { AiSettingsDialog } from './Review'
import { EDITOR_FONTS } from '../fonts'
import { usePrefs } from '../prefs'

type Family = 'move' | 'shape' | 'biomes' | 'places' | 'lines' | 'text' | 'measure'
type ShapeTool = 'land' | 'sea' | 'raise' | 'lower' | 'ridge' | 'smooth' | 'rough'

const FAMILIES: [Family, string, string][] = [
  ['move', tx('הזזה'), tx('גרירה מזיזה את המפה, מקום או שם. לחיצה בוחרת. גלגלת: זום')],
  ['shape', tx('צורת היבשה'), tx('מברשות שמשנות את הגובה: יבשה, ים, הגבהה, הנמכה, החלקה, חוף משונן, מחיקת סמלים')],
  ['biomes', tx('סביבות'), tx('צובעים במכחול יער, מדבר, שלג, ביצה… הסמלים מתפזרים לבד. ההרים באים מהגובה, בכל סביבה')],
  ['places', tx('מקומות'), tx('עיר, כפר, מבצר, נמל… כל מקום יכול להיות דף מקום של הספר')],
  ['lines', tx('קווים'), tx('נהר, דרך, שביל וגבול. מציירים בגרירה')],
  ['text', tx('כתב'), tx('שם אזור על קשת, שם ים, והערה פרטית')],
  ['measure', tx('מרחקים'), tx('לוחצים נקודה אחרי נקודה לאורך הדרך, ורואים כמה זה וכמה ימים')]
]
const SHAPE_TOOLS: [ShapeTool, string, string][] = [
  ['land', tx('יבשה'), tx('מוסיפה יבשה מתחת למברשת. גרירה ארוכה יוצרת חצי אי')],
  ['sea', tx('ים'), tx('מוחקת יבשה: מפרצים, ימות ונהרות רחבים')],
  ['raise', tx('הגבהה'), tx('מרימה רמה. גבוה מספיק נהיה הרים בעצמו')],
  ['lower', tx('הנמכה'), tx('מורידה את הקרקע: בקעות ועמקים')],
  ['ridge', tx('רכס הרים'), tx('גרירה לאורך קו יוצרת רכס: גבוה באמצע, נמוך בקצוות')],
  ['smooth', tx('החלקה'), tx('מעגלת קו חוף משונן מדי או מיישרת שטח')],
  ['rough', tx('חוף משונן'), tx('מוסיפה פרטים קטנים לקו החוף: לשונות, מפרצונים, איים')]
]
export const BIOME_LABEL: Record<Biome, string> = {
  none: tx('בלי סביבה'),
  grass: tx('אחו'),
  forest: tx('יער'),
  pine: tx('יער מחטני'),
  jungle: tx('ג׳ונגל'),
  steppe: tx('ערבה'),
  desert: tx('מדבר'),
  snow: tx('שלג'),
  swamp: tx('ביצה')
}
const BIOME_HINT: Record<Biome, string> = {
  none: tx('מוחקת סביבה: יבשה חלקה בלי סמלים'),
  grass: tx('שדות ואחו ירוק'),
  forest: tx('יער נשיר'),
  pine: tx('לצפון קר ולמדרונות'),
  jungle: tx('יער טרופי וחם'),
  steppe: tx('ערבה יבשה, שיחים נמוכים'),
  desert: tx('חול ודיונות'),
  snow: tx('שלג וקרח'),
  swamp: tx('ביצה, קנים ומים עומדים')
}
const MODE_LABEL: Record<TravelMode, string> = { foot: tx('ברגל'), horse: tx('ברכיבה'), ship: tx('בהפלגה') }
export const SYM_LABEL: Record<PinSym, string> = {
  dot: tx('נקודה'),
  city: tx('עיר'),
  village: tx('כפר'),
  fort: tx('מבצר'),
  tower: tx('מגדל'),
  port: tx('נמל'),
  ruin: tx('חורבה'),
  cave: tx('מערה'),
  bridge: tx('גשר')
}
const LINE_TOOLS: [LineKind, string, string][] = [
  ['river', tx('נהר'), tx('מתחילים במקור וגוררים לים. הקו מתעבה לכיוון הים')],
  ['road', tx('דרך'), tx('בין שני מקומות. הקצוות נצמדים למקום קרוב')],
  ['path', tx('שביל'), tx('דרך קטנה, מנוקדת')],
  ['border', tx('גבול'), tx('גבול בין ממלכות')]
]
const LINE_LABEL: Record<LineKind, string> = { river: tx('נהר'), road: tx('דרך'), path: tx('שביל'), border: tx('גבול') }
const TEXT_TOOLS: [LabelKind, string, string][] = [
  ['region', tx('שם אזור'), tx('לממלכות ולרכסים: האותיות נפרשות על קשת')],
  ['sea', tx('שם ים'), tx('אותיות מרווחות, נטויות')],
  ['note', tx('הערה'), tx('פתק פרטי על המפה, שלא נכנס לספר המיוצא')]
]
const STYLE_LABEL: Record<MapStyle, string> = { parchment: tx('קלף'), color: tx('צבעוני'), ink: tx('דיו') }
const LAYER_LABEL: Record<LayerId, string> = {
  relief: tx('תבליט וקווי חוף'),
  image: tx('תמונת רקע'),
  biomes: tx('צבעי הסביבות'),
  features: tx('הרים, יערות וסמלים'),
  rivers: tx('נהרות'),
  roads: tx('דרכים ושבילים'),
  borders: tx('גבולות'),
  journeys: tx('מסעות'),
  labels: tx('שמות והערות'),
  pins: tx('מקומות'),
  scale: tx('סרגל מרחק')
}

interface View {
  z: number
  cx: number
  cy: number
}
const FIT: View = { z: 1, cx: MAP_W / 2, cy: MAP_H / 2 }

interface Snapshot {
  heights: Float32Array
  biomes: Uint8Array
  sea: number
  seed: number
  lines: MapDoc['lines']
  pins: MapDoc['pins']
  labels: MapDoc['labels']
  journeys: MapDoc['journeys']
}

type Op =
  | { k: 'pan'; sx: number; sy: number; v: View }
  | { k: 'brush'; last: { x: number; y: number } | null }
  | { k: 'ridge'; last: { x: number; y: number }; n: number }
  | { k: 'line'; kind: LineKind; pts: number[] }
  | { k: 'pin'; id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean }
  | { k: 'label'; id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean }
  | { k: 'vertex'; id: string; i: number }

const LAST_KEY = (bookPath: string) => `hakirchia.map.${bookPath}`

export function MapView() {
  const bg = useBg()
  const { book } = bg
  const { customFonts } = usePrefs()
  const [maps, setMaps] = useState<MapInfo[] | null>(null)
  const [mapId, setMapId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [, setTick] = useState(0)
  const rerender = () => setTick((t) => t + 1)
  const doc = useRef<MapDoc | null>(null)
  const [family, setFamily] = useState<Family>('move')
  const [shapeTool, setShapeTool] = useState<ShapeTool>('land')
  const [biomeTool, setBiomeTool] = useState<Biome>('forest')
  const [pinSym, setPinSym] = useState<PinSym>('city')
  const [lineTool, setLineTool] = useState<LineKind | 'erase'>('river')
  const [textTool, setTextTool] = useState<LabelKind>('region')
  const [size, setSize] = useState(18)
  const [strength, setStrength] = useState(0.5)
  const [sel, setSel] = useState<MapSel>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  /** A place page waiting to be put on the map with the next click */
  const [pending, setPending] = useState<string | null>(null)
  const [view, setView] = useState<View>(FIT)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [askDelete, setAskDelete] = useState(false)
  const cursorEl = useRef<HTMLDivElement>(null)
  const [canUndo, setCanUndo] = useState({ undo: false, redo: false })
  /** Round 20: the points of the distance being measured, and where the mouse is */
  const [measure, setMeasure] = useState<number[]>([])
  const hover = useRef<{ x: number; y: number } | null>(null)
  /** The map as it is at this chapter (index in book order); null = the whole book */
  const [upTo, setUpTo] = useState<number | null>(null)
  /** A journey waiting for a click on a place, to add it as a stop */
  const [addingStop, setAddingStop] = useState<string | null>(null)
  const [showCheck, setShowCheck] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const ai = useAi()
  const aiReady = useAiReady()
  const aiJob = useAiJob()
  const { texts } = useBookTexts(book, 10000)
  const chapterIndex = new Map(book.chapters.map((c, i) => [c.id, i]))
  const unitLabel = (unit: 'km' | 'mi') => (unit === 'mi' ? tx('מייל') : tx('ק״מ'))

  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const painter = useRef<MapPainter | null>(null)
  const op = useRef<Op | null>(null)
  const undo = useRef<Snapshot[]>([])
  const redo = useRef<Snapshot[]>([])
  const snapped = useRef(false)
  const bgImage = useRef<HTMLImageElement | null>(null)
  const dirty = useRef(false)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const raf = useRef(0)
  const size2 = useRef({ w: 0, h: 0, dpr: 1 })
  const space = useRef(false)
  const state = useRef({ view, sel, size, measure, chapter: null as ChapterView | null })
  state.current = { view, sel, size, measure, chapter: state.current.chapter }

  // ---------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------

  const transform = useCallback((v: View = state.current.view) => {
    const { w, h } = size2.current
    const fit = Math.min((w - 40) / MAP_W, (h - 40) / MAP_H)
    const s = Math.max(0.05, fit * v.z)
    return { s, ox: w / 2 - v.cx * s, oy: h / 2 - v.cy * s }
  }, [])

  const draw = useCallback(() => {
    raf.current = 0
    const cv = canvas.current
    const d = doc.current
    if (!cv || !d) return
    if (!painter.current) painter.current = new MapPainter()
    const { w, h, dpr } = size2.current
    const ctx = cv.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, cv.width, cv.height)
    const t = transform()
    // the sheet's shadow
    ctx.save()
    ctx.scale(dpr, dpr)
    ctx.shadowColor = 'rgba(20,40,35,0.22)'
    ctx.shadowBlur = 24
    ctx.shadowOffsetY = 6
    ctx.fillStyle = `rgb(${PALETTES[d.style].paper.join(',')})`
    ctx.fillRect(t.ox, t.oy, MAP_W * t.s, MAP_H * t.s)
    ctx.restore()
    painter.current.draw(ctx, d, {
      transform: new DOMMatrix([t.s * dpr, 0, 0, t.s * dpr, t.ox * dpr, t.oy * dpr]),
      sel: state.current.sel,
      materials: book.materials,
      bgImage: bgImage.current,
      chapter: state.current.chapter,
      unitLabel: d.scale.unit === 'mi' ? tx('מייל') : tx('ק״מ')
    })
    // the distance being measured, up to the mouse
    const ms = state.current.measure
    if (ms.length >= 2) {
      const pts = hover.current ? [...ms, hover.current.x, hover.current.y] : ms
      ctx.save()
      ctx.setTransform(t.s * dpr, 0, 0, t.s * dpr, t.ox * dpr, t.oy * dpr)
      ctx.strokeStyle = 'rgba(15,59,51,0.9)'
      ctx.lineWidth = 1.6 / Math.max(0.6, t.s)
      ctx.setLineDash([4, 3])
      ctx.beginPath()
      ctx.moveTo(pts[0], pts[1])
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = 'rgba(15,59,51,0.95)'
      for (let i = 0; i < ms.length; i += 2) {
        ctx.beginPath()
        ctx.arc(ms[i], ms[i + 1], 2.4 / Math.max(0.6, t.s), 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }
    // the line being drawn
    const o = op.current
    if (o?.k === 'line' && o.pts.length >= 4) {
      ctx.save()
      ctx.setTransform(t.s * dpr, 0, 0, t.s * dpr, t.ox * dpr, t.oy * dpr)
      ctx.strokeStyle = 'rgba(15,59,51,0.8)'
      ctx.lineWidth = 1.5
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(o.pts[0], o.pts[1])
      for (let i = 2; i < o.pts.length; i += 2) ctx.lineTo(o.pts[i], o.pts[i + 1])
      ctx.stroke()
      ctx.restore()
    }
    void w
    void h
  }, [book.materials, transform])

  const queueDraw = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(draw)
  }, [draw])

  useEffect(() => queueDraw(), [view, sel, book.materials, measure, queueDraw])

  // the map by chapter: places whose names the text has not reached yet are faint
  const placeNames = useCallback(
    (d: MapDoc) =>
      d.pins.flatMap((p) => {
        const m = p.materialId ? book.materials.find((x) => x.id === p.materialId) : undefined
        return m ? [{ id: p.id, names: namesOf(m) }] : []
      }),
    [book.materials]
  )
  const firsts = texts && doc.current ? firstChapters(placeNames(doc.current), texts.chapters) : null
  const firstsKey = firsts ? [...firsts].join(';') : ''
  useEffect(() => {
    const d = doc.current
    if (upTo === null || !d) state.current.chapter = null
    else {
      const unseen = new Set<string>()
      if (firsts) for (const p of d.pins) if (p.materialId && (firsts.get(p.id) ?? Infinity) > upTo) unseen.add(p.id)
      state.current.chapter = { index: chapterIndex, upTo, unseen }
    }
    queueDraw()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upTo, firstsKey, book.chapters, queueDraw])

  // the canvas follows the size of its box
  useEffect(() => {
    const el = wrap.current
    const cv = canvas.current
    if (!el || !cv) return
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      size2.current = { w: r.width, h: r.height, dpr }
      cv.width = Math.max(1, Math.round(r.width * dpr))
      cv.height = Math.max(1, Math.round(r.height * dpr))
      cv.style.width = `${r.width}px`
      cv.style.height = `${r.height}px`
      draw()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [draw, mapId])

  // names are drawn in the book's fonts: draw again once they are loaded
  const fontKey = [LABEL_FONT, ...((doc.current?.labels.map((l) => l.font).filter(Boolean) ?? []) as string[])].join('|')
  useEffect(() => {
    const fams = new Set(fontKey.split('|'))
    void Promise.all([...fams].flatMap((f) => [document.fonts.load(`500 20px "${f}"`, 'אב'), document.fonts.load(`700 13px "${f}"`, 'אב'), document.fonts.load(`italic 500 20px "${f}"`, 'אב')]))
      .catch(() => undefined)
      .then(() => queueDraw())
  }, [fontKey, mapId, queueDraw])

  // ---------------------------------------------------------------------------
  // Loading and saving
  // ---------------------------------------------------------------------------

  const refreshList = useCallback(async () => {
    const r = await api.listMaps(book.path)
    if (!r.ok) {
      bg.show(r.error ?? tx('לא הצלחתי לקרוא את המפות'), true)
      setMaps([])
      return [] as MapInfo[]
    }
    setMaps(r.value!)
    return r.value!
  }, [book.path, bg])

  const save = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    const d = doc.current
    if (!d || !dirty.current) return
    dirty.current = false
    const { heights, biomes, ...data } = d
    const r = await api.saveMap(book.path, data, heightsToBytes(heights), biomes)
    if (!r.ok) {
      dirty.current = true
      bg.show(r.error ?? tx('שמירת המפה נכשלה'), true)
    }
  }, [book.path, bg])

  useEffect(() => registerFlusher(save), [save])
  useEffect(
    () => () => {
      void save()
    },
    [save]
  )

  const changed = useCallback(
    (panels = true) => {
      dirty.current = true
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => void save(), 1500)
      queueDraw()
      if (panels) rerender()
    },
    [save, queueDraw]
  )

  const loadImage = useCallback(
    async (d: MapDoc) => {
      bgImage.current = null
      if (!d.bg) return
      const r = await api.readMapFile(book.path, d.bg.file)
      if (!r.ok || !r.value) return bg.show(tx('תמונת הרקע לא נמצאה בתיקיית המפות'), true)
      const url = URL.createObjectURL(new Blob([r.value as BlobPart]))
      const img = new Image()
      img.onload = () => {
        if (doc.current === d) {
          bgImage.current = img
          queueDraw()
        }
      }
      img.src = url
    },
    [book.path, bg, queueDraw]
  )

  const open = useCallback(
    async (id: string) => {
      await save()
      setLoading(true)
      const r = await api.loadMap(book.path, id)
      setLoading(false)
      if (!r.ok || !r.value) return bg.show(r.error ?? tx('לא הצלחתי לפתוח את המפה'), true)
      const { data, heights, biomes } = r.value
      const d = mapDocFrom(data, heights, biomes)
      doc.current = d
      // a round 19 map: its stamps became environments; written so on the next save
      if (data.legacyStamps?.length && !biomes) dirty.current = true
      painter.current = new MapPainter()
      undo.current = []
      redo.current = []
      setCanUndo({ undo: false, redo: false })
      setSel(null)
      setView(FIT)
      setMeasure([])
      setAddingStop(null)
      setShowCheck(false)
      setMapId(id)
      try {
        localStorage.setItem(LAST_KEY(book.path), id)
      } catch {
        /* not remembered */
      }
      void loadImage(d)
      queueDraw()
    },
    [book.path, bg, save, loadImage, queueDraw]
  )

  useEffect(() => {
    let alive = true
    void refreshList().then((list) => {
      if (!alive || !list.length) return
      let last: string | null = null
      try {
        last = localStorage.getItem(LAST_KEY(book.path))
      } catch {
        /* none */
      }
      void open(list.find((m) => m.id === last)?.id ?? list[0].id)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.path])

  const create = async (how: 'auto' | 'blank' | 'image') => {
    await save()
    const taken = new Set((maps ?? []).map((m) => m.name))
    let name = (maps ?? []).length ? tx('מפה חדשה') : tx('מפת העולם')
    for (let n = 2; taken.has(name); n++) name = `${tx('מפה חדשה')} ${n}`
    const seed = Math.floor(Math.random() * 90000) + 10
    const d = emptyMap(newId(), name, seed)
    if (how !== 'auto') {
      d.heights = blankHeights()
      d.biomes = new Uint8Array(d.biomes.length)
      d.lines = []
    }
    if (how === 'image') {
      const r = await api.addMapImage(book.path, name)
      if (!r.ok) return bg.show(r.error ?? tx('לא הצלחתי להוסיף את התמונה'), true)
      if (!r.value) return
      d.bg = { file: r.value, opacity: 1 }
    }
    const { heights, biomes, ...data } = d
    const r = await api.saveMap(book.path, data, heightsToBytes(heights), biomes)
    if (!r.ok) return bg.show(r.error ?? tx('שמירת המפה נכשלה'), true)
    await refreshList()
    await open(d.id)
    if (how === 'blank') {
      setFamily('shape')
      setShapeTool('land')
      bg.show(tx('מפה ריקה: מציירים יבשה במברשת "יבשה"'))
    }
    if (how === 'image') bg.show(tx('התמונה מתחת למפה. אפשר לשים עליה מקומות ושמות, או לצייר את קו החוף במברשת "יבשה"'))
  }

  const rename = async (id: string, name: string) => {
    setRenaming(null)
    const n = name.trim()
    const d = doc.current
    if (!n || !d || d.id !== id || n === d.name) return
    d.name = n
    dirty.current = true
    await save()
    await refreshList()
  }

  const remove = async () => {
    const d = doc.current
    setAskDelete(false)
    if (!d) return
    dirty.current = false
    const r = await api.deleteMap(book.path, d.id)
    if (!r.ok) return bg.show(r.error ?? tx('המחיקה נכשלה'), true)
    doc.current = null
    setMapId(null)
    bg.show(tx('המפה "{0}" עברה לסל המחזור', d.name))
    const list = await refreshList()
    if (list.length) void open(list[0].id)
  }

  // ---------------------------------------------------------------------------
  // Undo
  // ---------------------------------------------------------------------------

  const snapshot = (d: MapDoc): Snapshot => ({ heights: d.heights.slice(), biomes: d.biomes.slice(), sea: d.sea, seed: d.seed, lines: d.lines, pins: d.pins, labels: d.labels, journeys: d.journeys })
  /** Once per action, before its first change */
  const beginChange = () => {
    const d = doc.current
    if (!d || snapped.current) return
    snapped.current = true
    undo.current.push(snapshot(d))
    if (undo.current.length > 40) undo.current.shift()
    redo.current = []
    setCanUndo({ undo: true, redo: false })
  }
  const endAction = () => {
    snapped.current = false
  }
  const restore = (from: Snapshot[], to: Snapshot[]) => {
    const d = doc.current
    const s = from.pop()
    if (!d || !s) return
    to.push(snapshot(d))
    Object.assign(d, s)
    painter.current?.heightsChanged()
    setSel((cur) => (cur && !(cur.kind === 'pin' ? d.pins : cur.kind === 'label' ? d.labels : cur.kind === 'journey' ? d.journeys : d.lines).some((x) => x.id === cur.id) ? null : cur))
    setCanUndo({ undo: undo.current.length > 0, redo: redo.current.length > 0 })
    changed()
  }
  const doUndo = () => restore(undo.current, redo.current)
  const doRedo = () => restore(redo.current, undo.current)

  // ---------------------------------------------------------------------------
  // Pointer
  // ---------------------------------------------------------------------------

  const toMap = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect()
    const t = transform()
    return { x: (e.clientX - r.left - t.ox) / t.s, y: (e.clientY - r.top - t.oy) / t.s }
  }
  const ctx2d = () => canvas.current!.getContext('2d')!

  const hitAt = (p: { x: number; y: number }): MapSel => {
    const d = doc.current!
    const ctx = ctx2d()
    if (d.layers.pins)
      for (let i = d.pins.length - 1; i >= 0; i--) {
        const pin = d.pins[i]
        if (hitPin(ctx, pin, pinName(pin, book.materials), p.x, p.y)) return { kind: 'pin', id: pin.id }
      }
    if (d.layers.labels)
      for (let i = d.labels.length - 1; i >= 0; i--) if (hitLabel(ctx, d.labels[i], p.x, p.y)) return { kind: 'label', id: d.labels[i].id }
    const tol = 5 / transform().s + 2
    let best: string | null = null
    let bd = tol
    for (const l of d.lines) {
      const on = l.k === 'river' ? d.layers.rivers : l.k === 'border' ? d.layers.borders : d.layers.roads
      if (!on) continue
      const dist = lineDistance(l.pts, p.x, p.y)
      if (dist < bd) {
        bd = dist
        best = l.id
      }
    }
    return best ? { kind: 'line', id: best } : null
  }

  const brushAt = (p: { x: number; y: number }) => {
    const d = doc.current!
    const r = size
    let rect: Rect | null = null
    if (family === 'shape') {
      const k = strength
      if (shapeTool === 'land') rect = bump(d.heights, p.x, p.y, r, 0.05 + 0.08 * k, d.sea + 0.03 + 0.1 * k)
      else if (shapeTool === 'sea') rect = bump(d.heights, p.x, p.y, r, -(0.05 + 0.08 * k), d.sea - 0.03 - 0.1 * k)
      else if (shapeTool === 'raise') rect = bump(d.heights, p.x, p.y, r, 0.01 + 0.04 * k)
      else if (shapeTool === 'lower') rect = bump(d.heights, p.x, p.y, r, -(0.01 + 0.04 * k))
      else if (shapeTool === 'smooth') rect = smooth(d.heights, p.x, p.y, r, 0.3 + 0.6 * k)
      else if (shapeTool === 'rough') rect = roughen(d.heights, p.x, p.y, r, 0.04 + 0.12 * k, d.sea, d.seed + Math.floor(p.x * 7 + p.y))
      if (rect) {
        painter.current?.heightsChanged(rect)
        changed(false)
      }
      return
    }
    if (family === 'lines') {
      // the line eraser: cuts any river, road, path or border under the brush
      const lines = eraseLines(d.lines, p.x, p.y, r)
      if (lines !== d.lines) {
        d.lines = lines
        changed(false)
      }
      return
    }
    if (family === 'biomes') {
      const rect = paintBiome(d.biomes, p.x, p.y, r, biomeCode(biomeTool), d.seed)
      painter.current?.biomesChanged(rect)
      changed(false)
    }
  }

  const onPointerDown = (e: React.PointerEvent) => {
    const d = doc.current
    if (!d || (e.button !== 0 && e.button !== 1)) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const p = toMap(e)
    snapped.current = false
    if (e.button === 1 || space.current) {
      op.current = { k: 'pan', sx: e.clientX, sy: e.clientY, v: view }
      return
    }
    if (addingStop) {
      // a click on a place adds it to the journey; elsewhere, the map moves
      const hit = hitAt(p)
      const j = d.journeys.find((x) => x.id === addingStop)
      if (hit?.kind === 'pin' && j) {
        beginChange()
        const last = j.stops[j.stops.length - 1]
        const chapterId = upTo !== null ? book.chapters[upTo]?.id : last?.chapterId
        if (last?.pinId !== hit.id) d.journeys = d.journeys.map((x) => (x.id === j.id ? { ...x, stops: [...x.stops, { pinId: hit.id, chapterId }] } : x))
        endAction()
        changed()
        return
      }
      op.current = { k: 'pan', sx: e.clientX, sy: e.clientY, v: view }
      return
    }
    if (family === 'measure') {
      setMeasure((m) => [...m, p.x, p.y])
      return
    }
    if (family === 'move' || family === 'places' || family === 'text') {
      const hit = hitAt(p)
      if (hit && (family === 'move' || hit.kind !== 'line')) {
        setSel(hit)
        if (hit.kind === 'pin') {
          const pin = d.pins.find((x) => x.id === hit.id)!
          op.current = { k: 'pin', id: pin.id, dx: pin.x - p.x, dy: pin.y - p.y, sx: e.clientX, sy: e.clientY, moved: false }
        } else if (hit.kind === 'label') {
          const lb = d.labels.find((x) => x.id === hit.id)!
          op.current = { k: 'label', id: lb.id, dx: lb.x - p.x, dy: lb.y - p.y, sx: e.clientX, sy: e.clientY, moved: false }
        } else {
          const l = d.lines.find((x) => x.id === hit.id)!
          let vi = -1
          let vd = 6 / transform().s + 2
          for (let i = 0; i < l.pts.length; i += 2) {
            const dist = Math.hypot(l.pts[i] - p.x, l.pts[i + 1] - p.y)
            if (dist < vd) {
              vd = dist
              vi = i
            }
          }
          op.current = vi >= 0 ? { k: 'vertex', id: l.id, i: vi } : { k: 'pan', sx: e.clientX, sy: e.clientY, v: view }
        }
        return
      }
    }
    if (family === 'move') {
      setSel(null)
      op.current = { k: 'pan', sx: e.clientX, sy: e.clientY, v: view }
      return
    }
    if (family === 'places') {
      beginChange()
      const pin: MapPin = { id: newId(), x: p.x, y: p.y, sym: pinSym }
      if (pending) pin.materialId = pending
      d.pins = [...d.pins, pin]
      setPending(null)
      setSel({ kind: 'pin', id: pin.id })
      if (!pin.materialId) setFresh(pin.id)
      changed()
      endAction()
      return
    }
    if (family === 'text') {
      beginChange()
      const lb: MapLabel = {
        id: newId(),
        k: textTool,
        text: textTool === 'region' ? tx('שם האזור') : textTool === 'sea' ? tx('ים') : tx('הערה'),
        x: p.x,
        y: p.y,
        size: textTool === 'region' ? 22 : textTool === 'sea' ? 20 : 12,
        arc: textTool === 'region' ? 0.25 : 0,
        angle: 0
      }
      d.labels = [...d.labels, lb]
      setSel({ kind: 'label', id: lb.id })
      setFresh(lb.id)
      changed()
      endAction()
      return
    }
    if (family === 'lines' && lineTool !== 'erase') {
      op.current = { k: 'line', kind: lineTool, pts: [p.x, p.y] }
      return
    }
    beginChange()
    if (family === 'shape' && shapeTool === 'ridge') {
      painter.current?.heightsChanged(bump(d.heights, p.x, p.y, Math.max(5, size * 0.55), 0.18 + 0.2 * strength))
      changed(false)
      op.current = { k: 'ridge', last: p, n: 0 }
      return
    }
    op.current = { k: 'brush', last: p }
    brushAt(p)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const p = toMap(e)
    const c = cursorEl.current
    if (c) {
      // the brush circle follows the mouse without drawing the whole window again
      const r = wrap.current!.getBoundingClientRect()
      c.style.left = `${e.clientX - r.left}px`
      c.style.top = `${e.clientY - r.top}px`
      c.style.display = 'block'
    }
    if (family === 'measure' && state.current.measure.length) {
      hover.current = p
      queueDraw()
    }
    const o = op.current
    const d = doc.current
    if (!o || !d) return
    if (o.k === 'pan') {
      const t = transform(o.v)
      setView({ ...o.v, cx: o.v.cx - (e.clientX - o.sx) / t.s, cy: o.v.cy - (e.clientY - o.sy) / t.s })
      return
    }
    if (o.k === 'brush') {
      const last = o.last!
      const step = Math.max(2, size * 0.35)
      const dist = Math.hypot(p.x - last.x, p.y - last.y)
      if (dist < step) return
      // dabs along the way, so a quick stroke has no gaps
      const n = Math.floor(dist / step)
      for (let i = 1; i <= n; i++) brushAt({ x: last.x + ((p.x - last.x) * i) / n, y: last.y + ((p.y - last.y) * i) / n })
      o.last = p
      return
    }
    if (o.k === 'ridge') {
      const dist = Math.hypot(p.x - o.last.x, p.y - o.last.y)
      const step = Math.max(4, size * 0.5)
      if (dist < step) return
      const n = Math.floor(dist / step)
      for (let i = 1; i <= n; i++) {
        o.n++
        const q = { x: o.last.x + ((p.x - o.last.x) * i) / n, y: o.last.y + ((p.y - o.last.y) * i) / n }
        const r = bump(d.heights, q.x, q.y, Math.max(5, size * 0.6), (0.14 + 0.12 * Math.min(1, o.n / 4)) * (0.6 + strength * 0.8))
        painter.current?.heightsChanged(r)
      }
      o.last = p
      changed(false)
      return
    }
    if (o.k === 'line') {
      const lx = o.pts[o.pts.length - 2]
      const ly = o.pts[o.pts.length - 1]
      if (Math.hypot(p.x - lx, p.y - ly) > 3) {
        o.pts.push(p.x, p.y)
        queueDraw()
      }
      return
    }
    if (o.k === 'pin' || o.k === 'label') {
      if (!o.moved && Math.hypot(e.clientX - o.sx, e.clientY - o.sy) < 4) return
      if (!o.moved) beginChange()
      o.moved = true
      const nx = Math.max(0, Math.min(MAP_W, p.x + o.dx))
      const ny = Math.max(0, Math.min(MAP_H, p.y + o.dy))
      if (o.k === 'pin') d.pins = d.pins.map((x) => (x.id === o.id ? { ...x, x: nx, y: ny } : x))
      else d.labels = d.labels.map((x) => (x.id === o.id ? { ...x, x: nx, y: ny } : x))
      changed(false)
      return
    }
    if (o.k === 'vertex') {
      beginChange()
      d.lines = d.lines.map((l) => {
        if (l.id !== o.id) return l
        const pts = l.pts.slice()
        pts[o.i] = p.x
        pts[o.i + 1] = p.y
        return { ...l, pts }
      })
      changed(false)
    }
  }

  const onPointerUp = () => {
    const o = op.current
    const d = doc.current
    op.current = null
    if (o?.k === 'line' && d) {
      if (o.pts.length >= 4) {
        beginChange()
        let pts = simplify(o.pts, 0.9)
        if (o.kind === 'road' || o.kind === 'path') pts = snapToPins(pts, d.pins)
        const l = { id: newId(), k: o.kind, pts }
        d.lines = [...d.lines, l]
        changed()
      } else queueDraw()
    }
    if (o && o.k !== 'pan') rerender()
    endAction()
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    const d = doc.current
    if (!d) return
    const hit = hitAt(toMap(e))
    if (hit?.kind === 'pin') {
      const pin = d.pins.find((x) => x.id === hit.id)
      if (pin?.materialId && book.materials.some((m) => m.id === pin.materialId)) bg.openMaterial(pin.materialId)
    }
  }

  // zoom with the wheel, around the mouse
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const v = state.current.view
      const f = e.deltaY < 0 ? 1.15 : 1 / 1.15
      const z = Math.max(0.5, Math.min(8, v.z * f))
      const r = el.getBoundingClientRect()
      const t = transform(v)
      const mx = (e.clientX - r.left - t.ox) / t.s
      const my = (e.clientY - r.top - t.oy) / t.s
      const k = v.z / z
      setView({ z, cx: mx + (v.cx - mx) * k, cy: my + (v.cy - my) * k })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [transform, mapId])

  const zoomBy = (f: number) => setView((v) => ({ ...v, z: Math.max(0.5, Math.min(8, v.z * f)) }))

  // ---------------------------------------------------------------------------
  // Keys
  // ---------------------------------------------------------------------------

  const removeSel = () => {
    const d = doc.current
    const s = state.current.sel
    if (!d || !s) return
    beginChange()
    if (s.kind === 'pin') {
      d.pins = d.pins.filter((x) => x.id !== s.id)
      // a place taken off the map leaves the journeys that stopped there
      d.journeys = d.journeys.map((j) => (j.stops.some((st) => st.pinId === s.id) ? { ...j, stops: j.stops.filter((st) => st.pinId !== s.id) } : j))
    } else if (s.kind === 'label') d.labels = d.labels.filter((x) => x.id !== s.id)
    else if (s.kind === 'journey') d.journeys = d.journeys.filter((x) => x.id !== s.id)
    else d.lines = d.lines.filter((x) => x.id !== s.id)
    endAction()
    setSel(null)
    changed()
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keys.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null
    const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
    if (e.type === 'keyup') {
      if (e.code === 'Space') space.current = false
      return
    }
    if (typing || !doc.current) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.code === 'KeyZ' && !e.shiftKey) {
      e.preventDefault()
      doUndo()
    } else if (mod && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
      e.preventDefault()
      doRedo()
    } else if (!mod && e.code === 'BracketLeft') setSize((s) => Math.max(4, Math.round(s / 1.2)))
    else if (!mod && e.code === 'BracketRight') setSize((s) => Math.min(80, Math.round(s * 1.2)))
    else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && state.current.sel) {
      e.preventDefault()
      removeSel()
    } else if (e.key === 'Escape') {
      setSel(null)
      setPending(null)
      setAddingStop(null)
      setMeasure([])
      setFamily('move')
    } else if (e.code === 'Space') {
      space.current = true
      e.preventDefault()
    }
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', h)
    window.addEventListener('keyup', h)
    return () => {
      window.removeEventListener('keydown', h)
      window.removeEventListener('keyup', h)
    }
  }, [])

  // ---------------------------------------------------------------------------
  // Whole-map actions
  // ---------------------------------------------------------------------------

  const d = doc.current

  const set = (patch: Partial<MapDoc>, undoable = true) => {
    if (!doc.current) return
    if (undoable) beginChange()
    Object.assign(doc.current, patch)
    if (undoable) endAction()
    if ('sea' in patch || 'heights' in patch || 'style' in patch || 'layers' in patch || 'biomes' in patch) painter.current?.heightsChanged()
    changed()
  }

  const newLand = () => {
    if (!d) return
    beginChange()
    Object.assign(d, newWorld(d, Math.floor(Math.random() * 90000) + 10))
    endAction()
    painter.current?.heightsChanged()
    changed()
  }

  const regrow = () => {
    if (!d) return
    beginChange()
    d.biomes = generateBiomes(d.heights, d.sea, d.seed)
    d.lines = [...generateRivers(d.heights, d.sea, d.seed), ...d.lines.filter((l) => l.k !== 'river')]
    endAction()
    painter.current?.heightsChanged()
    changed()
  }

  const blank = () => {
    if (!d) return
    beginChange()
    Object.assign(d, { heights: blankHeights(), biomes: new Uint8Array(d.biomes.length), lines: d.lines.filter((l) => l.k !== 'river') })
    endAction()
    painter.current?.heightsChanged()
    setFamily('shape')
    setShapeTool('land')
    changed()
  }

  const chooseImage = async () => {
    if (!d) return
    const r = await api.addMapImage(book.path, d.name)
    if (!r.ok) return bg.show(r.error ?? tx('לא הצלחתי להוסיף את התמונה'), true)
    if (!r.value) return
    if (d.bg) void api.removeMapImage(book.path, d.bg.file)
    d.bg = { file: r.value, opacity: d.bg?.opacity ?? 0.7 }
    d.layers = { ...d.layers, image: true }
    changed()
    void loadImage(d)
  }
  const dropImage = () => {
    if (!d?.bg) return
    void api.removeMapImage(book.path, d.bg.file)
    d.bg = undefined
    bgImage.current = null
    changed()
  }

  const places = materialsOf(book.materials, 'place')
  const unplaced = d ? places.filter((m) => !d.pins.some((p) => p.materialId === m.id)) : []
  const characters = materialsOf(book.materials, 'character')

  // ---------------------------------------------------------------------------
  // Round 20: journeys
  // ---------------------------------------------------------------------------

  const updateJourney = (id: string, patch: Partial<Journey>, undoable = true) => {
    if (!d) return
    if (undoable) beginChange()
    d.journeys = d.journeys.map((j) => (j.id === id ? { ...j, ...patch } : j))
    if (undoable) endAction()
    changed()
  }
  const newJourney = () => {
    if (!d) return
    beginChange()
    const used = new Set(d.journeys.map((j) => j.characterId))
    const c = characters.find((m) => !used.has(m.id))
    const j: Journey = { id: newId(), characterId: c?.id, name: c ? undefined : tx('מסע'), color: d.journeys.length % JOURNEY_COLORS, mode: 'foot', stops: [] }
    d.journeys = [...d.journeys, j]
    endAction()
    setSel({ kind: 'journey', id: j.id })
    setShowCheck(false)
    setAddingStop(j.id)
    changed()
  }
  const suggestJourney = (j: Journey) => {
    if (!d) return
    const c = j.characterId ? book.materials.find((m) => m.id === j.characterId) : undefined
    if (!c) return bg.show(tx('קודם בוחרים דמות למסע'), true)
    if (!texts) return bg.show(tx('קורא את הפרקים… כדאי לנסות שוב בעוד רגע'))
    const stops = suggestStops(
      namesOf(c),
      placeNames(d).map((p) => ({ pinId: p.id, names: p.names })),
      texts.chapters
    )
    if (!stops.length) return bg.show(tx('לא מצאתי בטקסט מקומות מהמפה ליד השם "{0}". רק מקומות שיש להם דף מקום נבדקים', c.name), true)
    updateJourney(j.id, { stops })
    bg.show(stops.length === 1 ? tx('נמצאה תחנה אחת. אפשר לתקן ולהוסיף') : tx('נמצאו {0} תחנות לפי הטקסט. אפשר לתקן ולהוסיף', stops.length))
  }

  // ---------------------------------------------------------------------------
  // Round 20: Claude's check against the text
  // ---------------------------------------------------------------------------

  const checkInput = (): { facts: string; passages: string; cut: boolean } | null => {
    if (!d || !texts) return null
    const named: NamedPlace[] = d.pins.flatMap((p) => {
      const name = pinName(p, book.materials).trim()
      if (!name) return []
      const m = p.materialId ? book.materials.find((x) => x.id === p.materialId) : undefined
      return [{ pinId: p.id, name, names: m ? namesOf(m) : [name] }]
    })
    const jn = new Map(d.journeys.map((j) => [j.id, journeyName(j, book.materials)]))
    const facts = mapFacts(d, named, jn, (id) => book.chapters.find((c) => c.id === id)?.title)
    const words = [...named.flatMap((p) => p.names), ...d.labels.filter((l) => l.k !== 'note').map((l) => l.text)]
    const titled = texts.chapters.map((c) => ({ ...c, title: book.chapters.find((x) => x.id === c.id)?.title ?? '' }))
    const { text, cut } = mapPassages(titled, words)
    return { facts, passages: text, cut }
  }
  const checkData = showCheck && d && texts ? checkInput() : null
  const runCheck = async () => {
    if (!d) return
    if (!aiReady.ready) return setAiOpen(true)
    const inp = checkInput()
    if (!inp) return bg.show(tx('קורא את הפרקים… כדאי לנסות שוב בעוד רגע'))
    if (!inp.passages.trim()) return bg.show(tx('אף מקום מהמפה לא מוזכר בטקסט. כדי לבדוק, המקומות צריכים שמות כמו בספר'), true)
    const id = aiJob.start()
    const r = await callClaude((engine) => api.mapCheck(id, { facts: inp.facts, passages: inp.passages }, engine))
    aiJob.done()
    if (!r.ok || !r.value) return bg.show(r.error ?? tx('הבדיקה נכשלה'), true)
    const parsed = parseMapCheck(r.value.json, new Set(book.chapters.map((c) => c.id)))
    if (doc.current !== d) return
    d.check = { at: Date.now(), summary: parsed.summary, findings: parsed.findings, cost: r.value.usage.cost, ...(r.value.usage.sub ? { sub: true } : {}) }
    changed()
  }
  const jumpTo = (f: MapFinding) => {
    if (!f.chapterId) return
    const paras = texts?.chapters.find((c) => c.id === f.chapterId)?.paras
    const hit = texts && paras && f.quote ? findQuote(paras, f.quote) : null
    bg.goTo(f.chapterId, hit && texts ? jumpFor(texts, f.chapterId, hit) : undefined)
  }

  // ---------------------------------------------------------------------------
  // Round 20: the map in the exported book (a front or back page of the book)
  // ---------------------------------------------------------------------------

  const bookPage = d ? book.publish.matter.find((m) => m.kind === 'map' && m.mapId === d.id) : undefined
  const setInBook = async (where: 'none' | 'front' | 'back') => {
    if (!d) return
    let matter = book.publish.matter.filter((m) => !(m.kind === 'map' && m.mapId === d.id))
    if (where !== 'none') {
      const page = { ...newMatterPage('map'), where, mapId: d.id, heading: bookPage?.heading ?? '' }
      // at the end of the front pages (after the contents), or at the end of the book
      matter = where === 'front' ? [...matter.filter((m) => m.where === 'front'), page, ...matter.filter((m) => m.where === 'back')] : [...matter, page]
    }
    const r = await api.setPublish(book.path, { ...book.publish, matter, layout: where !== 'none' ? { ...book.publish.layout, matter: true } : book.publish.layout })
    if (!r.ok || !r.value) return bg.show(r.error ?? tx('השמירה נכשלה'), true)
    bg.onBook(r.value)
    if (where !== 'none') bg.show(tx('המפה תיכנס לספר המיוצא (PDF, Word, ePub) ולמצב קריאה'))
  }

  const measured = measure.length >= 4 && d ? unitsToKm(pathLength(measure), d.scale) : 0

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (maps === null) return <section className="board mapboard" />

  if (!maps.length || (!mapId && !loading))
    return (
      <section className="board mapboard">
        <div className="plan-empty map-empty">
          <Icon name="map" size={40} />
          <p>
            <strong>{tx('עוד אין מפות לספר')}</strong>
          </p>
          <p>{tx('המפה נוצרת כאן, בלי אינטרנט ובלי עלות: יבשה אוטומטית שאפשר לעצב ביד, מקומות שהם דפי המקומות של הספר, ושמות בגופני הספר.')}</p>
          <div className="map-empty-btns">
            <button className="btn" onClick={() => void create('auto')}>
              {tx('יבשה אוטומטית')}
            </button>
            <button className="btn ghost" onClick={() => void create('blank')}>
              {tx('להתחיל מדף ריק')}
            </button>
            <button className="btn ghost" onClick={() => void create('image')}>
              {tx('ממפה שציירתי (תמונה)')}
            </button>
          </div>
        </div>
      </section>
    )

  const brushFamily = family === 'shape' || family === 'biomes' || (family === 'lines' && lineTool === 'erase')
  const t = size2.current.w ? transform() : { s: 1, ox: 0, oy: 0 }
  const selPin = sel?.kind === 'pin' ? d?.pins.find((p) => p.id === sel.id) : undefined
  const selLabel = sel?.kind === 'label' ? d?.labels.find((p) => p.id === sel.id) : undefined
  const selLine = sel?.kind === 'line' ? d?.lines.find((p) => p.id === sel.id) : undefined
  const selJourney = sel?.kind === 'journey' ? d?.journeys.find((p) => p.id === sel.id) : undefined
  const fonts = [...EDITOR_FONTS, ...customFonts.map((f) => f.family).filter((f) => !EDITOR_FONTS.includes(f))]

  const updatePin = (patch: Partial<MapPin>) => {
    if (!d || !selPin) return
    beginChange()
    d.pins = d.pins.map((p) => (p.id === selPin.id ? { ...p, ...patch } : p))
    endAction()
    changed()
  }
  const updateLabel = (patch: Partial<MapLabel>, undoable = true) => {
    if (!d || !selLabel) return
    if (undoable) beginChange()
    d.labels = d.labels.map((p) => (p.id === selLabel.id ? { ...p, ...patch } : p))
    if (undoable) endAction()
    changed()
  }

  return (
    <section className="board mapboard">
      <div className="map-layout">
        <aside className="map-side">
          <section>
            <h3>{tx('מפות הספר')}</h3>
            <ul className="map-list">
              {maps.map((m) => (
                <li key={m.id}>
                  {renaming === m.id ? (
                    <input
                      className="map-rename"
                      autoFocus
                      defaultValue={m.name}
                      aria-label={tx('שם המפה')}
                      onBlur={(e) => void rename(m.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                        if (e.key === 'Escape') setRenaming(null)
                      }}
                    />
                  ) : (
                    <button className="map-item" aria-pressed={m.id === mapId} title={tx('לחיצה כפולה משנה את השם')} onClick={() => m.id !== mapId && void open(m.id)} onDoubleClick={() => m.id === mapId && setRenaming(m.id)}>
                      <Icon name="map" size={15} />
                      <span dir="auto">{m.id === mapId && d ? d.name : m.name}</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div className="map-row">
              <button className="ib" onClick={() => void create('auto')}>
                <Icon name="plus" /> {tx('מפה חדשה')}
              </button>
              <span className="grow" />
              <button className="ib icon" title={tx('שינוי שם המפה')} aria-label={tx('שינוי שם המפה')} onClick={() => mapId && setRenaming(mapId)}>
                <Icon name="rename" />
              </button>
              <button className="ib icon" title={tx('הצגת תיקיית המפות של הספר')} aria-label={tx('הצגת תיקיית המפות')} onClick={() => void api.showMapsFolder(book.path)}>
                <Icon name="folder" />
              </button>
              <button className="ib icon" title={tx('מחיקת המפה')} aria-label={tx('מחיקת המפה')} onClick={() => setAskDelete(true)}>
                <Icon name="trash" />
              </button>
            </div>
            {askDelete && d && (
              <div className="map-ask">
                <span>{tx('למחוק את "{0}"? הקובץ יעבור לסל המחזור', d.name)}</span>
                <button className="btn danger" onClick={() => void remove()}>
                  {tx('מחיקה')}
                </button>
                <button className="btn ghost" onClick={() => setAskDelete(false)}>
                  {tx('ביטול')}
                </button>
              </div>
            )}
          </section>

          {d && (
            <>
              <section>
                <h3>{tx('יבשה')}</h3>
                <button className="btn" title={tx('עולם חדש: יבשה, יערות ונהרות. המקומות, השמות, הדרכים והגבולות נשארים. אפשר לבטל ב-Ctrl+Z')} onClick={newLand}>
                  {tx('יבשה חדשה')}
                </button>
                <label className="map-slider">
                  <span>{tx('גובה פני הים')}</span>
                  <input
                    type="range"
                    min={0.3}
                    max={0.7}
                    step={0.01}
                    value={d.sea}
                    onPointerDown={beginChange}
                    onPointerUp={endAction}
                    onChange={(e) => set({ sea: parseFloat(e.target.value) }, false)}
                    aria-label={tx('גובה פני הים')}
                  />
                </label>
                <div className="map-row wrap">
                  <button className="ib" title={tx('סביבות ונהרות מחדש לפי היבשה של עכשיו (מוחק את מה שנצבע ביד). אפשר לבטל ב-Ctrl+Z')} onClick={regrow}>
                    {tx('סביבות ונהרות מחדש')}
                  </button>
                  <button className="ib" title={tx('מוחק את היבשה, היערות והנהרות. אפשר לבטל ב-Ctrl+Z')} onClick={blank}>
                    {tx('דף ריק')}
                  </button>
                </div>
              </section>

              <section>
                <h3>{tx('המפה לפי פרק')}</h3>
                <label className="map-check">
                  <input type="checkbox" checked={upTo !== null} disabled={!book.chapters.length} onChange={() => setUpTo(upTo === null ? Math.max(0, book.chapters.length - 1) : null)} />
                  {tx('להראות רק עד פרק מסוים')}
                </label>
                {upTo !== null && book.chapters.length > 0 && (
                  <>
                    <label className="map-slider">
                      <span>{tx('פרק {0}', upTo + 1)}</span>
                      <input type="range" min={0} max={book.chapters.length - 1} value={Math.min(upTo, book.chapters.length - 1)} onChange={(e) => setUpTo(+e.target.value)} aria-label={tx('עד פרק')} />
                    </label>
                    <p className="map-note" dir="auto">
                      {book.chapters[Math.min(upTo, book.chapters.length - 1)]?.title}
                    </p>
                    <p className="map-note">{tx('מקומות שעוד לא הוזכרו עד הפרק הזה חיוורים, והמסעות נעצרים בו')}</p>
                  </>
                )}
              </section>

              <section>
                <h3>{tx('מסעות')}</h3>
                {d.journeys.length > 0 && (
                  <ul className="map-list">
                    {d.journeys.map((j) => (
                      <li key={j.id}>
                        <button className="map-item" aria-pressed={sel?.kind === 'journey' && sel.id === j.id} onClick={() => (setSel({ kind: 'journey', id: j.id }), setShowCheck(false))}>
                          <span className="map-swatch" style={{ background: journeyColor(j.color) }} />
                          <span dir="auto">{journeyName(j, book.materials) || tx('מסע')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <button className="ib" title={tx('הדרך של דמות ממקום למקום, פרק אחרי פרק')} onClick={newJourney}>
                  <Icon name="plus" /> {tx('מסע חדש')}
                </button>
              </section>

              <section>
                <h3>{tx('קנה מידה')}</h3>
                <label className="map-field">
                  <span>{tx('רוחב המפה')}</span>
                  <span className="map-inline">
                    <input
                      type="number"
                      min={1}
                      value={shownDistance(d.scale.km, d.scale)}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value)
                        if (v > 0) set({ scale: { ...d.scale, km: d.scale.unit === 'mi' ? v * 1.609344 : v } }, false)
                      }}
                      aria-label={tx('רוחב המפה')}
                    />
                    <select value={d.scale.unit} onChange={(e) => set({ scale: { ...d.scale, unit: e.target.value as 'km' | 'mi' } }, false)} aria-label={tx('יחידה')}>
                      <option value="km">{tx('ק״מ')}</option>
                      <option value="mi">{tx('מייל')}</option>
                    </select>
                  </span>
                </label>
                <p className="map-note">{tx('כמה ק״מ ביום')}</p>
                <div className="map-speeds">
                  {TRAVEL_MODES.map((m) => (
                    <label key={m}>
                      <span>{MODE_LABEL[m]}</span>
                      <input type="number" min={1} value={d.scale.speeds[m]} onChange={(e) => +e.target.value > 0 && set({ scale: { ...d.scale, speeds: { ...d.scale.speeds, [m]: +e.target.value } } }, false)} aria-label={tx('{0}: ק״מ ביום', MODE_LABEL[m])} />
                    </label>
                  ))}
                </div>
              </section>

              <section>
                <h3>{tx('בדיקה מול הטקסט')}</h3>
                <p className="map-note">{tx('Claude משווה את המפה לפרקים: כיוונים, מרחקים וזמני מסע, ונוף שלא מתאים')}</p>
                <button className="ib" aria-pressed={showCheck} onClick={() => (setShowCheck(!showCheck), setSel(null))}>
                  <Icon name="spark" /> {d.check ? tx('תוצאות הבדיקה') : tx('לבדוק עם Claude…')}
                </button>
              </section>

              <section>
                <h3>{tx('בספר המיוצא')}</h3>
                <select className="map-select" value={bookPage ? bookPage.where : 'none'} onChange={(e) => void setInBook(e.target.value as 'none' | 'front' | 'back')} aria-label={tx('המפה בספר המיוצא')}>
                  <option value="none">{tx('לא בספר')}</option>
                  <option value="front">{tx('עמוד בתחילת הספר')}</option>
                  <option value="back">{tx('עמוד בסוף הספר')}</option>
                </select>
                {bookPage && <p className="map-note">{tx('המפה נכנסת כמו שהיא כאן, בלי הערות פרטיות. שכבה מוסתרת (למשל המסעות) לא נכנסת. כותרת לעמוד אפשר לתת בעמודי הפתיחה והסיום')}</p>}
              </section>

              <section>
                <h3>{tx('תמונה מתחת למפה')}</h3>
                {d.bg ? (
                  <>
                    <label className="map-slider">
                      <span>{tx('שקיפות')}</span>
                      <input type="range" min={0.1} max={1} step={0.05} value={d.bg.opacity} onChange={(e) => (d.bg!.opacity = parseFloat(e.target.value), changed())} aria-label={tx('שקיפות התמונה')} />
                    </label>
                    <div className="map-row">
                      <button className="ib" onClick={() => void chooseImage()}>
                        {tx('תמונה אחרת')}
                      </button>
                      <button className="ib" onClick={dropImage}>
                        {tx('הסרה')}
                      </button>
                    </div>
                  </>
                ) : (
                  <button className="ib" title={tx('סריקה או צילום של מפה שציירת על נייר, להעתיק ממנה או לשים עליה מקומות')} onClick={() => void chooseImage()}>
                    <Icon name="image" /> {tx('בחירת תמונה')}
                  </button>
                )}
              </section>

              <section>
                <h3>{tx('סגנון')}</h3>
                <div className="seg map-seg" role="tablist" aria-label={tx('סגנון המפה')}>
                  {(['parchment', 'color', 'ink'] as MapStyle[]).map((s) => (
                    <button key={s} role="tab" aria-selected={d.style === s} onClick={() => set({ style: s }, false)}>
                      {STYLE_LABEL[s]}
                    </button>
                  ))}
                </div>
              </section>

              <section>
                <h3>{tx('שכבות')}</h3>
                {LAYER_IDS.filter((l) => l !== 'image' || d.bg).map((l) => (
                  <label key={l} className="map-check">
                    <input type="checkbox" checked={d.layers[l]} onChange={() => set({ layers: { ...d.layers, [l]: !d.layers[l] } }, false)} />
                    {LAYER_LABEL[l]}
                  </label>
                ))}
              </section>
            </>
          )}
        </aside>

        <main className="map-main">
          <div className="map-tools" role="toolbar" aria-label={tx('כלי המפה')}>
            {FAMILIES.map(([f, label, title]) => (
              <button key={f} className="map-fam" aria-pressed={family === f} title={title} onClick={() => (setFamily(f), setPending(null), setAddingStop(null))}>
                <FamilyIcon f={f} />
                {label}
              </button>
            ))}
            <span className="grow" />
            <button className="ib icon" title={tx('ביטול (Ctrl+Z)')} aria-label={tx('ביטול')} disabled={!canUndo.undo} onClick={doUndo}>
              <Icon name="undo" />
            </button>
            <button className="ib icon" title={tx('חזרה (Ctrl+Y)')} aria-label={tx('חזרה')} disabled={!canUndo.redo} onClick={doRedo}>
              <Icon name="redo" />
            </button>
          </div>
          <div className="map-opts">
            {family === 'move' && <span className="map-hint">{tx('גוררים את המפה כדי לזוז, וגלגלת לזום. גוררים מקום או שם כדי להזיז אותו. נקודה בקו (נהר, דרך) נגררת אחרי שבוחרים אותו. Delete מוחק את מה שנבחר')}</span>}
            {family === 'shape' &&
              SHAPE_TOOLS.map(([k, label, title]) => (
                <button key={k} className="fchip" aria-pressed={shapeTool === k} title={title} onClick={() => setShapeTool(k)}>
                  {label}
                </button>
              ))}
            {family === 'biomes' &&
              [...BIOMES.filter((b) => b !== 'none'), 'none' as Biome].map((k) => (
                <button key={k} className="fchip" aria-pressed={biomeTool === k} title={BIOME_HINT[k]} onClick={() => setBiomeTool(k)}>
                  <BiomePreview k={k} />
                  {BIOME_LABEL[k]}
                </button>
              ))}
            {family === 'measure' && (
              <>
                {measured > 0 && d ? (
                  <span className="map-measure" dir="auto">
                    <b>
                      {shownDistance(measured, d.scale)} {unitLabel(d.scale.unit)}
                    </b>
                    {TRAVEL_MODES.map((m) => (
                      <span key={m}>{tx('{0}: {1} ימים', MODE_LABEL[m], travelDays(measured, d.scale.speeds[m]))}</span>
                    ))}
                  </span>
                ) : (
                  <span className="map-hint">{tx('לוחצים על המפה נקודה אחרי נקודה לאורך הדרך. Esc מתחיל מחדש')}</span>
                )}
                {measure.length > 0 && (
                  <button className="ib" onClick={() => setMeasure([])}>
                    {tx('מדידה חדשה')}
                  </button>
                )}
              </>
            )}
            {family === 'places' && (
              <>
                {(Object.keys(SYM_LABEL) as PinSym[]).map((k) => (
                  <button key={k} className="fchip" aria-pressed={pinSym === k} onClick={() => setPinSym(k)}>
                    <SymPreview sym={k} />
                    {SYM_LABEL[k]}
                  </button>
                ))}
                <span className="map-hint">{pending ? tx('לוחצים על המפה כדי לשים את "{0}"', places.find((m) => m.id === pending)?.name ?? '') : tx('לחיצה על המפה מוסיפה מקום')}</span>
              </>
            )}
            {family === 'lines' && (
              <>
                {LINE_TOOLS.map(([k, label, title]) => (
                  <button key={k} className="fchip" aria-pressed={lineTool === k} title={title} onClick={() => setLineTool(k)}>
                    {label}
                  </button>
                ))}
                <button className="fchip" aria-pressed={lineTool === 'erase'} title={tx('מוחקת חלקים של נהרות, דרכים, שבילים וגבולות, בלי לגעת ביבשה')} onClick={() => setLineTool('erase')}>
                  <Icon name="trash" />
                  {tx('מחיקה')}
                </button>
                <span className="map-hint">
                  {lineTool === 'erase'
                    ? tx('מעבירים את המברשת על קו כדי למחוק את החלק הזה. כדי למחוק קו שלם בוחרים אותו בכלי ההזזה ולוחצים Delete')
                    : tx('מציירים בגרירה. אחר כך, בכלי ההזזה, אפשר לבחור קו ולגרור נקודה בו')}
                </span>
              </>
            )}
            {family === 'text' && (
              <>
                {TEXT_TOOLS.map(([k, label, title]) => (
                  <button key={k} className="fchip" aria-pressed={textTool === k} title={title} onClick={() => setTextTool(k)}>
                    {label}
                  </button>
                ))}
                <span className="map-hint">{tx('לחיצה על המפה מוסיפה שם. גוררים כדי להזיז, ובצד משנים קשת, גודל וגופן')}</span>
              </>
            )}
          </div>
          <div
            ref={wrap}
            className={`map-canvas tool-${family}${op.current?.k === 'pan' ? ' panning' : ''}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => cursorEl.current && (cursorEl.current.style.display = 'none')}
            onDoubleClick={onDoubleClick}
          >
            <canvas ref={canvas} aria-label={d ? tx('המפה "{0}"', d.name) : undefined} />
            {brushFamily && (
              <div className="map-brush" onPointerDown={(e) => e.stopPropagation()} onPointerMove={(e) => e.stopPropagation()}>
                <label>
                  {tx('גודל')}
                  <input type="range" min={4} max={80} value={size} onChange={(e) => setSize(+e.target.value)} />
                </label>
                {family === 'shape' && (
                  <label>
                    {tx('עוצמה')}
                    <input type="range" min={0} max={1} step={0.05} value={strength} onChange={(e) => setStrength(+e.target.value)} />
                  </label>
                )}
                {family === 'biomes' && d && (
                  <label title={tx('כמה סמלים בכל הסביבות של המפה')}>
                    {tx('צפיפות הסמלים')}
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={d.density}
                      onPointerDown={beginChange}
                      onPointerUp={endAction}
                      onChange={(e) => set({ density: +e.target.value }, false)}
                    />
                  </label>
                )}
                <span className="map-hint">{tx('Ctrl+Z מבטל משיכה. המקשים [ ] משנים את הגודל')}</span>
              </div>
            )}
            {brushFamily && <div ref={cursorEl} className="map-cursor" style={{ display: 'none', width: size * 2 * t.s, height: size * 2 * t.s }} />}
            {loading && <div className="map-loading">{tx('פותח…')}</div>}
            <div className="map-zoom" role="group" aria-label={tx('זום')} onPointerDown={(e) => e.stopPropagation()}>
              <button className="ib icon" aria-label={tx('הקטנה')} onClick={() => zoomBy(1 / 1.3)}>
                <Icon name="minus" />
              </button>
              <button className="ib" title={tx('כל המפה')} onClick={() => setView(FIT)}>
                {Math.round(view.z * 100)}%
              </button>
              <button className="ib icon" aria-label={tx('הגדלה')} onClick={() => zoomBy(1.3)}>
                <Icon name="plus" />
              </button>
            </div>
          </div>
        </main>

        <aside className="map-inspect">
          {showCheck && d ? (
            <section className="map-panel">
              <h3>{tx('בדיקה מול הטקסט')}</h3>
              {!aiReady.ready ? (
                <>
                  <p className="map-note">{aiReady.why === 'key' ? tx('הבדיקה נעשית עם המפתח שלך ל־Claude, כמו הביקורת.') : tx('הבדיקה רצה על המנוי שלך ל־Claude, כמו הביקורת. צריך להתקין את Claude Code ולהתחבר פעם אחת.')}</p>
                  <button className="btn" onClick={() => setAiOpen(true)}>
                    {aiReady.why === 'key' ? tx('הגדרת מפתח…') : tx('התקנה והתחברות…')}
                  </button>
                </>
              ) : aiJob.jobId ? (
                <div className="map-checking">
                  <span className="spin" aria-hidden="true" />
                  <span>{tx('Claude משווה את המפה לטקסט… זה לוקח דקה או שתיים')}</span>
                  <button className="ib" onClick={aiJob.cancel}>
                    {tx('ביטול')}
                  </button>
                </div>
              ) : (
                <>
                  {checkData ? (
                    <p className="map-note">
                      {tx('נשלחים: {0} מקומות, {1} מסעות, והפסקאות שמזכירות אותם. עלות משוערת: כ־{2}', d.pins.filter((p) => pinName(p, book.materials).trim()).length, d.journeys.length, `$${estimateMapCheck(ai.model, checkData.facts.length + checkData.passages.length).toFixed(2)}`)}
                      {checkData.cut && ' ' + tx('(הספר ארוך: נשלחים רק הפרקים הראשונים)')}
                    </p>
                  ) : (
                    <p className="map-note">{tx('קורא את הפרקים…')}</p>
                  )}
                  <button className="btn" disabled={!checkData} onClick={() => void runCheck()} title={MODELS.find((m) => m.id === ai.model)?.label}>
                    <Icon name="spark" size={15} /> {d.check ? tx('לבדוק שוב') : tx('לבדוק')}
                  </button>
                </>
              )}
              {d.check && (
                <>
                  <p className="map-check-sum" dir="auto">
                    {d.check.summary}
                  </p>
                  <p className="map-note">{d.check.sub ? tx('נבדק ב־{0} · {1}', new Date(d.check.at).toLocaleString(), usageText(d.check)) : tx('נבדק ב־{0} · עלה {1}', new Date(d.check.at).toLocaleString(), `$${d.check.cost.toFixed(2)}`)}</p>
                  {d.check.findings.length === 0 ? (
                    <p className="map-note">{tx('לא נמצאו סתירות בין המפה לטקסט')}</p>
                  ) : (
                    <ul className="map-findings">
                      {d.check.findings.map((f, i) => (
                        <li key={i}>
                          <div className="mf-head">
                            <b dir="auto">{f.place}</b>
                            <span className={`mf-fix ${f.fix}`}>{f.fix === 'map' ? tx('לתקן במפה') : f.fix === 'text' ? tx('לתקן בטקסט') : tx('במפה או בטקסט')}</span>
                          </div>
                          <p dir="auto">{f.problem}</p>
                          {f.suggestion && (
                            <p className="mf-sugg" dir="auto">
                              {f.suggestion}
                            </p>
                          )}
                          {f.chapterId && (
                            <button className="ib mf-quote" title={tx('מעבר למקום בפרק')} onClick={() => jumpTo(f)}>
                              <span dir="auto">{f.quote ? `"${f.quote}"` : book.chapters.find((c) => c.id === f.chapterId)?.title}</span>
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              <button className="ib" onClick={() => setShowCheck(false)}>
                {tx('סגירה')}
              </button>
            </section>
          ) : selJourney && d ? (
            <JourneyPanel
              key={selJourney.id}
              journey={selJourney}
              doc={d}
              adding={addingStop === selJourney.id}
              onAdding={(on) => setAddingStop(on ? selJourney.id : null)}
              onChange={(patch, undoable) => updateJourney(selJourney.id, patch, undoable)}
              onSuggest={() => suggestJourney(selJourney)}
              onDelete={removeSel}
              unit={unitLabel(d.scale.unit)}
            />
          ) : selPin && d ? (
            <PinPanel
              key={selPin.id}
              pin={selPin}
              fresh={fresh === selPin.id}
              onChange={updatePin}
              onDelete={removeSel}
              onPage={async () => {
                const name = pinName(selPin, book.materials).trim()
                const r = await api.createMaterial(book.path, 'place', name || undefined)
                if (!r.ok || !r.value) return bg.show(r.error ?? tx('לא הצלחתי ליצור את הדף'), true)
                bg.onBook(r.value.book)
                updatePin({ materialId: r.value.value.id, name: undefined })
              }}
            />
          ) : selLabel && d ? (
            <section className="map-panel">
              <h3>{selLabel.k === 'note' ? tx('הערה על המפה') : selLabel.k === 'sea' ? tx('שם ים') : tx('שם אזור')}</h3>
              <textarea
                key={selLabel.id}
                className="map-text"
                dir="auto"
                autoFocus={fresh === selLabel.id}
                onFocus={(e) => fresh === selLabel.id && (e.target.select(), setFresh(null))}
                defaultValue={selLabel.text}
                rows={selLabel.k === 'note' ? 3 : 1}
                aria-label={tx('הטקסט')}
                onChange={(e) => updateLabel({ text: e.target.value }, false)}
                onBlur={() => changed()}
              />
              <div className="seg map-seg" role="tablist">
                {TEXT_TOOLS.map(([k, label]) => (
                  <button key={k} role="tab" aria-selected={selLabel.k === k} onClick={() => updateLabel({ k })}>
                    {label}
                  </button>
                ))}
              </div>
              <label className="map-slider">
                <span>{tx('גודל')}</span>
                <input type="range" min={8} max={72} value={selLabel.size} onPointerDown={beginChange} onPointerUp={endAction} onChange={(e) => updateLabel({ size: +e.target.value }, false)} />
              </label>
              {selLabel.k !== 'note' && (
                <label className="map-slider">
                  <span>{tx('קשת')}</span>
                  <input type="range" min={-1} max={1} step={0.05} value={selLabel.arc} onPointerDown={beginChange} onPointerUp={endAction} onChange={(e) => updateLabel({ arc: +e.target.value }, false)} />
                </label>
              )}
              <label className="map-slider">
                <span>{tx('סיבוב')}</span>
                <input type="range" min={-90} max={90} value={selLabel.angle} onPointerDown={beginChange} onPointerUp={endAction} onChange={(e) => updateLabel({ angle: +e.target.value }, false)} />
              </label>
              <label className="map-field">
                <span>{tx('גופן')}</span>
                <select value={selLabel.font ?? LABEL_FONT} onChange={(e) => updateLabel({ font: e.target.value === LABEL_FONT ? undefined : e.target.value })}>
                  {fonts.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>
              {selLabel.k === 'note' && <p className="map-note">{tx('הערה היא פתק פרטי: היא לא תיכנס למפה בספר המיוצא')}</p>}
              <button className="ib danger-text" onClick={removeSel}>
                <Icon name="trash" /> {tx('מחיקה')}
              </button>
            </section>
          ) : selLine && d ? (
            <section className="map-panel">
              <h3>{LINE_LABEL[selLine.k]}</h3>
              <div className="seg map-seg" role="tablist">
                {LINE_TOOLS.map(([k, label]) => (
                  <button key={k} role="tab" aria-selected={selLine.k === k} onClick={() => (beginChange(), (d.lines = d.lines.map((l) => (l.id === selLine.id ? { ...l, k } : l))), endAction(), changed())}>
                    {label}
                  </button>
                ))}
              </div>
              <p className="map-note">{tx('גוררים נקודה בקו כדי להזיז אותה. כלי "מחיקת סמלים" מוחק חלק מהקו')}</p>
              <button className="ib danger-text" onClick={removeSel}>
                <Icon name="trash" /> {tx('מחיקת הקו')}
              </button>
            </section>
          ) : (
            <section className="map-panel">
              <h3>{tx('מקומות מהספר')}</h3>
              {places.length === 0 ? (
                <p className="map-note">{tx('עוד אין דפי מקומות בחומרי הרקע. מקום שמוסיפים במפה יכול להפוך לדף מקום בלחיצה')}</p>
              ) : unplaced.length === 0 ? (
                <p className="map-note">{tx('כל דפי המקומות כבר על המפה')}</p>
              ) : (
                <>
                  <p className="map-note">{tx('דפי מקומות שעוד לא על המפה. לוחצים על שם, ואז על המפה')}</p>
                  <ul className="map-unplaced">
                    {unplaced.map((m) => (
                      <li key={m.id}>
                        <button
                          className="fchip"
                          aria-pressed={pending === m.id}
                          onClick={() => {
                            setPending(m.id)
                            setFamily('places')
                          }}
                        >
                          <Icon name="place" size={14} />
                          <span dir="auto">{m.name}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {d && d.pins.length > 0 && (
                <>
                  <h3>{tx('על המפה')}</h3>
                  <ul className="map-onmap">
                    {d.pins.map((p) => (
                      <li key={p.id}>
                        <button className="map-item" onClick={() => setSel({ kind: 'pin', id: p.id })}>
                          <SymPreview sym={p.sym} />
                          <span dir="auto">{pinName(p, book.materials) || tx('(ללא שם)')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
        </aside>
      </div>
      {aiOpen && <AiSettingsDialog onClose={() => setAiOpen(false)} />}
    </section>
  )
}

function JourneyPanel({
  journey: j,
  doc,
  adding,
  onAdding,
  onChange,
  onSuggest,
  onDelete,
  unit
}: {
  journey: Journey
  doc: MapDoc
  adding: boolean
  onAdding: (on: boolean) => void
  onChange: (p: Partial<Journey>, undoable?: boolean) => void
  onSuggest: () => void
  onDelete: () => void
  unit: string
}) {
  const { book } = useBg()
  const characters = materialsOf(book.materials, 'character')
  const legs = journeyLegs(j, doc.pins, doc.lines)
  const total = unitsToKm(
    legs.reduce((n, l) => n + l.len, 0),
    doc.scale
  )
  const speed = doc.scale.speeds[j.mode]
  const pinLabel = (id: string) => {
    const p = doc.pins.find((x) => x.id === id)
    return p ? pinName(p, book.materials) || tx('(ללא שם)') : '?'
  }
  const setStop = (i: number, patch: Partial<JourneyStop>) => onChange({ stops: j.stops.map((st, n) => (n === i ? { ...st, ...patch } : st)) })
  const moveStop = (i: number, by: -1 | 1) => {
    const k = i + by
    if (k < 0 || k >= j.stops.length) return
    const next = j.stops.slice()
    ;[next[i], next[k]] = [next[k], next[i]]
    onChange({ stops: next })
  }
  return (
    <section className="map-panel">
      <h3>{tx('מסע')}</h3>
      <label className="map-field">
        <span>{tx('דמות')}</span>
        <select value={j.characterId ?? ''} onChange={(e) => onChange(e.target.value ? { characterId: e.target.value, name: undefined } : { characterId: undefined, name: journeyName(j, book.materials) || tx('מסע') })}>
          <option value="">{tx('(בלי דף דמות)')}</option>
          {characters.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {!j.characterId && <input className="map-name" dir="auto" value={j.name ?? ''} placeholder={tx('שם המסע')} aria-label={tx('שם המסע')} onChange={(e) => onChange({ name: e.target.value }, false)} />}
      <div className="map-row">
        <div className="map-colors" role="group" aria-label={tx('צבע')}>
          {Array.from({ length: JOURNEY_COLORS }, (_, i) => (
            <button key={i} className="map-color" aria-pressed={j.color === i} aria-label={tx('צבע {0}', i + 1)} style={{ background: journeyColor(i) }} onClick={() => onChange({ color: i })} />
          ))}
        </div>
      </div>
      <div className="seg map-seg" role="tablist" aria-label={tx('איך נוסעים')}>
        {TRAVEL_MODES.map((m) => (
          <button key={m} role="tab" aria-selected={j.mode === m} onClick={() => onChange({ mode: m })}>
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>
      <h4>{tx('תחנות')}</h4>
      {j.stops.length === 0 ? (
        <p className="map-note">{tx('עוד אין תחנות. לוחצים על "הוספת תחנות מהמפה" ואז על המקומות לפי הסדר, או מוצאים אותן בטקסט')}</p>
      ) : (
        <ol className="map-stops">
          {j.stops.map((st, i) => {
            const leg = i > 0 ? legs.find((l) => l.to.id === st.pinId && l.from.id === j.stops[i - 1].pinId) : undefined
            const km = leg ? unitsToKm(leg.len, doc.scale) : 0
            return (
              <li key={i}>
                {leg && (
                  <span className="map-leg">
                    {shownDistance(km, doc.scale)} {unit} · {tx('{0} ימים', travelDays(km, speed))}
                  </span>
                )}
                <div className="map-stop">
                  <span className="map-stop-name" dir="auto">
                    {pinLabel(st.pinId)}
                  </span>
                  <select value={st.chapterId ?? ''} aria-label={tx('באיזה פרק')} onChange={(e) => setStop(i, { chapterId: e.target.value || undefined })}>
                    <option value="">{tx('(בלי פרק)')}</option>
                    {book.chapters.map((c, n) => (
                      <option key={c.id} value={c.id}>
                        {tx('פרק {0}', n + 1)}: {c.title}
                      </option>
                    ))}
                  </select>
                  <button className="ib icon" aria-label={tx('למעלה')} disabled={i === 0} onClick={() => moveStop(i, -1)}>
                    <Icon name="up" size={13} />
                  </button>
                  <button className="ib icon" aria-label={tx('למטה')} disabled={i === j.stops.length - 1} onClick={() => moveStop(i, 1)}>
                    <Icon name="down" size={13} />
                  </button>
                  <button className="ib icon" aria-label={tx('הסרת התחנה')} onClick={() => onChange({ stops: j.stops.filter((_, n) => n !== i) })}>
                    <Icon name="close" size={13} />
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
      )}
      {legs.length > 0 && (
        <p className="map-total">
          {tx('בסך הכול {0} {1}, כ־{2} ימים {3}', shownDistance(total, doc.scale), unit, travelDays(total, speed), MODE_LABEL[j.mode])}
        </p>
      )}
      <button className="ib" aria-pressed={adding} onClick={() => onAdding(!adding)}>
        <Icon name="plus" /> {adding ? tx('לוחצים על מקומות במפה… (לסיום: כאן)') : tx('הוספת תחנות מהמפה')}
      </button>
      <button className="ib" disabled={!j.characterId} title={j.characterId ? undefined : tx('קודם בוחרים דמות')} onClick={onSuggest}>
        <Icon name="search" /> {tx('למצוא את התחנות בטקסט')}
      </button>
      <p className="map-note">{tx('המסע נבנה מהפרקים: בכל פרק שהדמות מופיעה בו, המקום שמוזכר הכי הרבה לידה. אחר כך אפשר לתקן')}</p>
      <button className="ib danger-text" onClick={onDelete}>
        <Icon name="trash" /> {tx('מחיקת המסע')}
      </button>
    </section>
  )
}

function PinPanel({ pin, fresh, onChange, onDelete, onPage }: { pin: MapPin; fresh: boolean; onChange: (p: Partial<MapPin>) => void; onDelete: () => void; onPage: () => Promise<void> }) {
  const bg = useBg()
  const { book } = bg
  const places = materialsOf(book.materials, 'place')
  const page = pin.materialId ? book.materials.find((m) => m.id === pin.materialId) : undefined
  const name = page ? page.name : (pin.name ?? '')
  const [v, setV] = useState(name)
  useEffect(() => setV(name), [name])
  const commit = async () => {
    const n = v.trim()
    if (n === name) return
    if (page) {
      if (!n) return setV(name)
      const r = await api.updateMaterial(book.path, page.id, { name: n })
      if (!r.ok || !r.value) return bg.show(r.error ?? tx('השמירה נכשלה'), true)
      bg.onBook(r.value.book)
    } else onChange({ name: n || undefined })
  }
  const fields = page?.fields.filter((f) => f.value.trim()) ?? []
  return (
    <section className="map-panel">
      <h3>{SYM_LABEL[pin.sym]}</h3>
      <input
        className="map-name"
        dir="auto"
        value={v}
        autoFocus={fresh}
        placeholder={tx('שם המקום')}
        aria-label={tx('שם המקום')}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <div className="map-syms" role="group" aria-label={tx('הסמל')}>
        {(Object.keys(SYM_LABEL) as PinSym[]).map((k) => (
          <button key={k} className="ib icon" aria-pressed={pin.sym === k} title={SYM_LABEL[k]} aria-label={SYM_LABEL[k]} onClick={() => onChange({ sym: k })}>
            <SymPreview sym={k} />
          </button>
        ))}
      </div>
      <label className="map-field">
        <span>{tx('דף המקום')}</span>
        <select value={pin.materialId && page ? pin.materialId : ''} onChange={(e) => onChange(e.target.value ? { materialId: e.target.value, name: undefined } : { materialId: undefined, name: name || undefined })}>
          <option value="">{tx('(בלי דף)')}</option>
          {places.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {page ? (
        <>
          {fields.length > 0 && (
            <dl className="map-fields">
              {fields.map((f, i) => (
                <div key={i}>
                  <dt>{f.label}</dt>
                  <dd dir="auto">{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <button className="btn ghost" onClick={() => bg.openMaterial(page.id)}>
            <Icon name="place" size={15} /> {tx('פתיחת דף המקום')}
          </button>
          <h4>{tx('איפה המקום מופיע')}</h4>
          <OccurrenceList names={namesOf(page)} compact />
        </>
      ) : (
        <button className="btn ghost" disabled={!name.trim()} title={name.trim() ? undefined : tx('קודם נותנים למקום שם')} onClick={() => void onPage()}>
          <Icon name="plus" size={15} /> {tx('יצירת דף מקום')}
        </button>
      )}
      <button className="ib danger-text" onClick={onDelete}>
        <Icon name="trash" /> {tx('מחיקה מהמפה')}
      </button>
      {page && <p className="map-note">{tx('מחיקה מהמפה לא מוחקת את דף המקום')}</p>}
    </section>
  )
}

function SymPreview({ sym }: { sym: PinSym }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (ref.current) symbolPreview(ref.current, (ctx, pal) => drawPinSymbol(ctx, sym, 0, 0, pal))
  }, [sym])
  return <canvas ref={ref} className="map-sym" aria-hidden="true" />
}

function BiomePreview({ k }: { k: Biome }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!ref.current) return
    symbolPreview(ref.current, (ctx, pal) => {
      // the environment's colour behind its symbol
      ctx.fillStyle = `rgb(${pal.biome[k].join(',')})`
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'
      ctx.lineWidth = 0.6
      ctx.beginPath()
      ctx.arc(0, 0, 7.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      if (k === 'none') {
        ctx.strokeStyle = 'rgba(120,40,30,0.8)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(-5, 5)
        ctx.lineTo(5, -5)
        ctx.stroke()
      } else drawBiomeSymbol(ctx, k, 0, 3, 0.85, pal)
    })
  }, [k])
  return <canvas ref={ref} className="map-sym" aria-hidden="true" />
}

function FamilyIcon({ f }: { f: Family }) {
  const name = f === 'move' ? 'grip' : f === 'shape' ? 'pen' : f === 'biomes' ? 'seed' : f === 'places' ? 'place' : f === 'lines' ? 'lines' : f === 'measure' ? 'ruler' : 'rename'
  return <Icon name={name} size={15} />
}

