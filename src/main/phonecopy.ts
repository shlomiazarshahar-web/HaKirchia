// Feature 77: the book on the phone. After changes to a book whose phone copy is on, and a few
// quiet minutes, the whole book is exported again (ePub and/or PDF) into the chosen folder, over
// the previous copy. With the folder in Google Drive, the phone always has the latest version.
// The copy is written to a temporary name first, so a half-written file never replaces a good one.

import type { BrowserWindow } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import * as project from './project'
import * as exporter from './export'
import { getSettings } from './settings'
import { PHONE_DIR, PHONE_QUIET_MS, type PhoneCopy, type PhoneStatus } from '../shared/phonecopy'

type LoadPage = (w: BrowserWindow, hash: string) => Promise<void>

let deps: { preload: string; loadPage: LoadPage } | null = null
const timers = new Map<string, { timer: ReturnType<typeof setTimeout>; at: number }>()
const running = new Map<string, Promise<void>>()
const errors = new Map<string, string>()

export const phoneFolder = (bookPath: string, p: PhoneCopy): string => p.folder || join(bookPath, PHONE_DIR)

const mtime = async (f: string): Promise<number> => {
  try {
    return (await fs.stat(f)).mtimeMs
  } catch {
    return 0
  }
}

/** Something in the book changed: the copy is made once the writer has been quiet for a while */
export function bookChanged(bookPath: string, delay = PHONE_QUIET_MS): void {
  const prev = timers.get(bookPath)
  if (prev) clearTimeout(prev.timer)
  const timer = setTimeout(() => {
    timers.delete(bookPath)
    void project
      .readPhoneCopy(bookPath)
      .then(({ phone }) => (phone.on ? run(bookPath) : undefined))
      .catch(() => undefined)
  }, delay)
  timers.set(bookPath, { timer, at: Date.now() + delay })
}

/** Makes the copies now (the "update now" button, or after the quiet minutes) */
export function run(bookPath: string): Promise<void> {
  const cur = running.get(bookPath)
  if (cur) return cur
  const pending = timers.get(bookPath)
  if (pending) {
    clearTimeout(pending.timer)
    timers.delete(bookPath)
  }
  const job = (async () => {
    try {
      const { title, phone } = await project.readPhoneCopy(bookPath)
      const dir = phoneFolder(bookPath, phone)
      await fs.mkdir(dir, { recursive: true })
      const formats: ('epub' | 'pdf')[] = [...(phone.epub ? (['epub'] as const) : []), ...(phone.pdf ? (['pdf'] as const) : [])]
      for (const f of formats) {
        const out = exporter.exportPath(dir, title, f)
        const tmp = `${out}.${process.pid}.partial`
        try {
          if (f === 'epub') await exporter.exportEpub(bookPath, tmp)
          else if (deps) await exporter.exportPdf(bookPath, tmp, deps.preload, deps.loadPage)
          await fs.rename(tmp, out)
        } finally {
          await fs.rm(tmp, { force: true }).catch(() => undefined)
        }
      }
      errors.delete(bookPath)
    } catch (e) {
      errors.set(bookPath, e instanceof Error ? e.message : String(e))
      throw e
    } finally {
      running.delete(bookPath)
    }
  })()
  running.set(bookPath, job)
  return job
}

export async function status(bookPath: string): Promise<PhoneStatus> {
  const { title, phone } = await project.readPhoneCopy(bookPath)
  const folder = phoneFolder(bookPath, phone)
  const files: PhoneStatus['files'] = []
  for (const f of ['epub', 'pdf'] as const) {
    const path = exporter.exportPath(folder, title, f)
    const at = await mtime(path)
    if (at) files.push({ format: f, path, at })
  }
  return { folder, files, running: running.has(bookPath), dueAt: timers.get(bookPath)?.at ?? 0, error: errors.get(bookPath) ?? '' }
}

/**
 * At start: a book whose copy is older than its newest chapter (the app closed during the quiet
 * minutes, or the book was edited on another computer) gets a copy soon.
 */
async function catchUp(): Promise<void> {
  for (const r of getSettings().recent) {
    if (r.archived) continue
    try {
      const { title, phone, chapterFiles } = await project.readPhoneCopy(r.path)
      if (!phone.on) continue
      const dir = phoneFolder(r.path, phone)
      const copies = await Promise.all([...(phone.epub ? ['epub' as const] : []), ...(phone.pdf ? ['pdf' as const] : [])].map((f) => mtime(exporter.exportPath(dir, title, f))))
      const oldest = Math.min(...copies)
      const newest = Math.max(0, ...(await Promise.all(chapterFiles.map(mtime))))
      if (!oldest || newest > oldest) bookChanged(r.path, 60_000)
    } catch {
      /* the book is not reachable now */
    }
  }
}

export function setupPhoneCopy(preload: string, loadPage: LoadPage): void {
  deps = { preload, loadPage }
  setTimeout(() => void catchUp(), 20_000)
}
