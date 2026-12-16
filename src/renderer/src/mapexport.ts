// Round 20: maps as pages of the book. Before an export the window draws each map that is a page of
// the book (the main process cannot draw) and saves its picture next to the map; the reading view
// draws them for itself.
import { tx } from '@shared/i18n'
import { useEffect, useState } from 'react'
import type { Book } from '@shared/types'
import { mapDocFrom, type MapDoc } from '@shared/maps'
import { api } from './api'
import { mapPicture } from './mapdraw'

const mapPageIds = (book: Book): string[] => (book.publish.layout.matter ? [...new Set(book.publish.matter.flatMap((m) => (m.kind === 'map' && m.mapId ? [m.mapId] : [])))] : [])

async function backgroundImage(bookPath: string, d: MapDoc): Promise<HTMLImageElement | null> {
  if (!d.bg || !d.layers.image) return null
  const r = await api.readMapFile(bookPath, d.bg.file)
  if (!r.ok || !r.value) return null
  const img = new Image()
  img.src = URL.createObjectURL(new Blob([r.value as BlobPart]))
  await img.decode().catch(() => undefined)
  return img
}

/** The picture of one map (JPEG bytes), or null when the map is gone */
async function drawMap(book: Book, id: string): Promise<Uint8Array | null> {
  const r = await api.loadMap(book.path, id)
  if (!r.ok || !r.value) return null
  const d = mapDocFrom(r.value.data, r.value.heights, r.value.biomes)
  return mapPicture(d, book.materials, d.scale.unit === 'mi' ? tx('מייל') : tx('ק״מ'), await backgroundImage(book.path, d))
}

/** Draws the book's map pages and saves their pictures, for the export */
export async function saveBookMaps(book: Book): Promise<void> {
  for (const id of mapPageIds(book)) {
    const jpg = await drawMap(book, id)
    if (jpg) await api.saveMapPicture(book.path, id, jpg)
  }
}

/** The reading view's pictures of the map pages (map id → address) */
export function useMapImages(book: Book): Record<string, string> | undefined {
  const ids = mapPageIds(book).join(',')
  const [urls, setUrls] = useState<Record<string, string> | undefined>(undefined)
  useEffect(() => {
    if (!ids) return setUrls(undefined)
    let alive = true
    const made: string[] = []
    void (async () => {
      const out: Record<string, string> = {}
      for (const id of ids.split(',')) {
        const jpg = await drawMap(book, id).catch(() => null)
        if (!jpg) continue
        const u = URL.createObjectURL(new Blob([jpg as BlobPart], { type: 'image/jpeg' }))
        made.push(u)
        out[id] = u
      }
      if (alive) setUrls(out)
    })()
    return () => {
      alive = false
      made.forEach((u) => URL.revokeObjectURL(u))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.path, ids])
  return urls
}
