// Feature 70: a quick note from anywhere. A keyboard shortcut that works in every program (also
// while the app is minimized) opens a small window above everything; what is written there becomes
// the first card of the book's idea pile (feature 59). The book is the one open now, or the one
// opened last, and the writer can pick another of the recent books.

import { tx } from '../shared/i18n'
import { BrowserWindow, globalShortcut, ipcMain, screen } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { MANIFEST } from '../shared/constants'
import { getSettings, updateSettings } from './settings'
import * as project from './project'
import type { Book } from '../shared/types'
import { QUICK_NOTE_DEFAULT, QUICK_NOTE_KEYS, type QuickNoteBook } from '../shared/quicknote'

type LoadPage = (w: BrowserWindow, hash: string) => Promise<void>

let note: BrowserWindow | null = null
let registered = ''
let deps: { preload: string; loadPage: LoadPage; main: () => BrowserWindow | null } | null = null

/** The shortcut in use: the writer's choice, the default, or '' (off) */
export function quickNoteKey(): string {
  const k = getSettings().quickNoteKey
  return k === undefined ? QUICK_NOTE_DEFAULT : QUICK_NOTE_KEYS.some((x) => x.key === k) ? k : QUICK_NOTE_DEFAULT
}

/** Registers the shortcut again (at start and after the writer changes it). False = another program holds it. */
function register(): boolean {
  if (registered) globalShortcut.unregister(registered)
  registered = ''
  const key = quickNoteKey()
  if (!key) return true
  try {
    if (!globalShortcut.register(key, openNote)) return false
    registered = key
    return true
  } catch {
    return false
  }
}

/** The books the note can go to: the open (last opened) book first, then the other recent ones */
function books(): QuickNoteBook[] {
  return [...getSettings().recent]
    .filter((r) => !r.archived && existsSync(join(r.path, MANIFEST)))
    .sort((a, b) => b.lastOpened - a.lastOpened)
    .slice(0, 12)
    .map((r) => ({ path: r.path, title: r.title }))
}

export function openNote(): void {
  if (!deps) return
  if (note && !note.isDestroyed()) {
    note.show()
    note.focus()
    return
  }
  // on the screen where the mouse is, a little above the middle
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const W = 480
  const H = 330
  const dark = getSettings().theme === 'dark'
  note = new BrowserWindow({
    width: W,
    height: H,
    x: Math.round(area.x + (area.width - W) / 2),
    y: Math.round(area.y + area.height / 3 - H / 2),
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    title: tx('פתק מהיר'),
    backgroundColor: dark ? '#1b2321' : '#fbfaf6',
    webPreferences: { preload: deps.preload, sandbox: false, contextIsolation: true, spellcheck: true }
  })
  const w = note
  w.once('ready-to-show', () => {
    w.show()
    w.focus()
  })
  w.on('closed', () => {
    if (note === w) note = null
  })
  void deps.loadPage(w, 'quicknote')
}

export function setupQuickNote(preload: string, loadPage: LoadPage, main: () => BrowserWindow | null): void {
  deps = { preload, loadPage, main }
  register()
  ipcMain.handle('quicknote:books', () => books())
  ipcMain.handle('quicknote:key', () => ({ key: quickNoteKey(), ok: !quickNoteKey() || registered === quickNoteKey() }))
  ipcMain.handle('quicknote:setKey', (_e, key: string) => {
    updateSettings({ quickNoteKey: key })
    return { key: quickNoteKey(), ok: register() }
  })
  ipcMain.handle('quicknote:save', async (_e, bookPath: string, title: string, text: string) => {
    try {
      if (!books().some((b) => b.path === bookPath)) throw new Error(tx('הספר לא נמצא'))
      if (!title.trim() && !text.trim()) throw new Error(tx('הפתק ריק'))
      const book: Book = await project.addIdea(bookPath, title, text)
      // the open window keeps the idea pile in memory: it gets the new list, so a later save there keeps the note
      const m = deps?.main()
      if (m && !m.isDestroyed()) m.webContents.send('book:ideas', book.path, book.ideas)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
  ipcMain.on('quicknote:close', () => {
    if (note && !note.isDestroyed()) note.close()
  })
}

/** The main window closed: the note window goes too (the app quits) */
export function closeNote(): void {
  if (note && !note.isDestroyed()) note.destroy()
}

export function stopQuickNote(): void {
  globalShortcut.unregisterAll()
}
