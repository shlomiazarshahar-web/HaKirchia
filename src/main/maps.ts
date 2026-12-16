// Feature 23 (round 19): the book's maps on disk. Each map is one file in the book's "מפות" folder,
// named after the map: JSON with the places, names, symbols and lines, and the height grid packed
// (16-bit, deflated, base64). A background image (a scan of a map drawn on paper) is copied next to it.
// The folder is part of the book, so it goes into the daily backup and to other computers with it.

import { tx } from '../shared/i18n'
import { promises as fs, existsSync } from 'fs'
import { join, extname } from 'path'
import { deflateSync, inflateSync } from 'zlib'
import { shell } from 'electron'
import { MAPS_DIR, normalizeMapData, mapDataJson, type MapData, type MapInfo } from '../shared/maps'
import { safeName } from './project'

const dirOf = (bookPath: string) => join(bookPath, MAPS_DIR)
const EXT = '.json'

/** One file operation at a time per book (saves come quickly while drawing) */
const queues = new Map<string, Promise<unknown>>()
function serial<T>(bookPath: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(bookPath) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  queues.set(
    bookPath,
    next.catch(() => undefined)
  )
  return next
}

interface Entry {
  info: MapInfo
  file: string
}

async function scan(bookPath: string): Promise<Entry[]> {
  let names: string[] = []
  try {
    names = await fs.readdir(dirOf(bookPath))
  } catch {
    return []
  }
  const out: Entry[] = []
  for (const n of names.filter((x) => x.toLowerCase().endsWith(EXT)).sort((a, b) => a.localeCompare(b, 'he'))) {
    try {
      const raw = JSON.parse(await fs.readFile(join(dirOf(bookPath), n), 'utf8')) as Record<string, unknown>
      if (raw.format !== 'hakirchia-map' || typeof raw.id !== 'string') continue
      out.push({ info: { id: raw.id, name: typeof raw.name === 'string' && raw.name ? raw.name : n.slice(0, -EXT.length) }, file: n })
    } catch {
      /* not a map file */
    }
  }
  return out
}

export const listMaps = (bookPath: string): Promise<MapInfo[]> => serial(bookPath, async () => (await scan(bookPath)).map((e) => e.info))

async function find(bookPath: string, id: string): Promise<Entry | undefined> {
  return (await scan(bookPath)).find((e) => e.info.id === id)
}

export function loadMap(bookPath: string, id: string): Promise<{ data: MapData; heights: Uint8Array | null; biomes: Uint8Array | null }> {
  return serial(bookPath, async () => {
    const e = await find(bookPath, id)
    if (!e) throw new Error(tx('המפה לא נמצאה בתיקייה "{0}"', MAPS_DIR))
    const raw = JSON.parse(await fs.readFile(join(dirOf(bookPath), e.file), 'utf8')) as Record<string, unknown>
    let heights: Uint8Array | null = null
    if (typeof raw.heights === 'string') {
      try {
        heights = new Uint8Array(inflateSync(Buffer.from(raw.heights, 'base64')))
      } catch {
        heights = null
      }
    }
    let biomes: Uint8Array | null = null
    if (typeof raw.biomes === 'string') {
      try {
        biomes = new Uint8Array(inflateSync(Buffer.from(raw.biomes, 'base64')))
      } catch {
        biomes = null
      }
    }
    return { data: normalizeMapData(raw, e.info.name), heights, biomes }
  })
}

function freeFile(base: string, taken: Set<string>): string {
  const stem = safeName(base)
  for (let n = 1; ; n++) {
    const f = `${n === 1 ? stem : `${stem} (${n})`}${EXT}`
    if (!taken.has(f.toLowerCase())) return f
  }
}

/** Writes the map; the file follows the map's name when it changes */
export function saveMap(bookPath: string, data: MapData, heights: Uint8Array, biomes: Uint8Array): Promise<MapInfo> {
  return serial(bookPath, async () => {
    await fs.mkdir(dirOf(bookPath), { recursive: true })
    const all = await scan(bookPath)
    const mine = all.find((e) => e.info.id === data.id)
    let file = mine?.file
    const wanted = safeName(data.name)
    if (!file || file.slice(0, -EXT.length) !== wanted) {
      const taken = new Set(all.filter((e) => e !== mine).map((e) => e.file.toLowerCase()))
      const next = freeFile(data.name, taken)
      if (file && file !== next) await fs.rename(join(dirOf(bookPath), file), join(dirOf(bookPath), next)).catch(() => undefined)
      file = next
    }
    const json = { ...mapDataJson(data), heights: deflateSync(Buffer.from(heights)).toString('base64'), biomes: deflateSync(Buffer.from(biomes)).toString('base64') }
    const target = join(dirOf(bookPath), file)
    const tmp = target + '.tmp'
    await fs.writeFile(tmp, JSON.stringify(json), 'utf8')
    await fs.rename(tmp, target)
    return { id: data.id, name: data.name }
  })
}

/** The map file (and its background image) go to the Recycle Bin */
export function deleteMap(bookPath: string, id: string): Promise<void> {
  return serial(bookPath, async () => {
    const e = await find(bookPath, id)
    if (!e) return
    const full = join(dirOf(bookPath), e.file)
    try {
      const raw = JSON.parse(await fs.readFile(full, 'utf8')) as { bg?: { file?: string } }
      const img = raw.bg?.file ? join(dirOf(bookPath), raw.bg.file) : null
      if (img && existsSync(img)) await shell.trashItem(img).catch(() => undefined)
    } catch {
      /* the map itself still goes */
    }
    await shell.trashItem(full)
  })
}

/** Copies an image into the maps folder, to show under the map */
export function addMapImage(bookPath: string, mapName: string, source: string): Promise<string> {
  return serial(bookPath, async () => {
    await fs.mkdir(dirOf(bookPath), { recursive: true })
    const ext = extname(source).toLowerCase() || '.png'
    const taken = new Set((await fs.readdir(dirOf(bookPath))).map((n) => n.toLowerCase()))
    const stem = `${safeName(mapName)} - ${tx('רקע')}`
    let name = stem + ext
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n})${ext}`
    await fs.copyFile(source, join(dirOf(bookPath), name))
    return name
  })
}

export async function readMapFile(bookPath: string, file: string): Promise<Uint8Array> {
  if (file.includes('/') || file.includes('\\') || file.includes('..')) throw new Error('bad name')
  return new Uint8Array(await fs.readFile(join(dirOf(bookPath), file)))
}

export function removeMapImage(bookPath: string, file: string): Promise<void> {
  return serial(bookPath, async () => {
    if (file.includes('/') || file.includes('\\') || file.includes('..')) return
    const f = join(dirOf(bookPath), file)
    if (existsSync(f)) await shell.trashItem(f).catch(() => undefined)
  })
}

export const showMapsFolder = async (bookPath: string) => {
  await fs.mkdir(dirOf(bookPath), { recursive: true })
  await shell.openPath(dirOf(bookPath))
}

/** Round 20: the picture of a map that goes into the exported book, next to the map's file */
export const pictureName = (mapFile: string) => `${mapFile.slice(0, -EXT.length)} - ${tx('לספר')}.jpg`

export function saveMapPicture(bookPath: string, id: string, jpg: Uint8Array): Promise<void> {
  return serial(bookPath, async () => {
    const e = await find(bookPath, id)
    if (!e) throw new Error(tx('המפה לא נמצאה בתיקייה "{0}"', MAPS_DIR))
    await fs.writeFile(join(dirOf(bookPath), pictureName(e.file)), jpg)
  })
}

/** The book's pictures of these maps, as JPEG bytes (a map without a picture or file is left out) */
export async function readMapPictures(bookPath: string, ids: string[]): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>()
  if (!ids.length) return out
  for (const e of await scan(bookPath)) {
    if (!ids.includes(e.info.id)) continue
    try {
      out.set(e.info.id, new Uint8Array(await fs.readFile(join(dirOf(bookPath), pictureName(e.file)))))
    } catch {
      /* not drawn yet */
    }
  }
  return out
}
