// Spell checking (Hebrew + English, Hunspell dictionaries built into Electron) with a personal
// dictionary for names and invented words, and the right-click menu with suggestions.
import { getLocale, tx } from '../shared/i18n'
import { app, type BrowserWindow } from 'electron'
import { promises as fs, readFileSync } from 'fs'
import { join } from 'path'
import type { CtxMenu, CtxMenuItem, SpellStatus } from '../shared/types'
import { pageForName, type PageName } from '../shared/background'
import { getSettings, updateSettings } from './settings'

// feature 39: a Russian interface also checks Russian
const LANGS = [...(getLocale() === 'ru' ? ['ru'] : []), 'he', 'he-IL', 'en-US']
const dictFile = () => join(app.getPath('userData'), 'מילון אישי.txt')
const failed = new Set<string>()
let words: string[] = []
// The word under the mouse at the last right-click, sent by the window (Windows does not select it)
let ctxWord = { word: '', at: 0 }
export function noteContextWord(word: string): void {
  ctxWord = { word: word.trim(), at: Date.now() }
}
// The open book's background pages and their names, sent by the window (feature 81: open a page from its name)
let pages: PageName[] = []
export function setContextPages(list: PageName[]): void {
  pages = Array.isArray(list) ? list : []
}

function loadWords(): string[] {
  try {
    return readFileSync(dictFile(), 'utf8')
      .split(/\r?\n/)
      .map((w) => w.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}
let writing = Promise.resolve()
function saveWords(): void {
  const text = words.join('\r\n') + '\r\n'
  // round 16: kept in the settings too, so other computers that share the app state get the words
  updateSettings({ dictionary: words })
  writing = writing.then(() => fs.writeFile(dictFile(), text, 'utf8')).catch(() => undefined)
}

export function setupSpellcheck(win: BrowserWindow): void {
  const ses = win.webContents.session
  const available = ses.availableSpellCheckerLanguages
  const langs = available.length ? LANGS.filter((l) => available.includes(l)) : ['he', 'en-US']
  const pick = [...new Set(langs.map((l) => (l === 'he-IL' && langs.includes('he') ? 'he' : l)))]
  try {
    ses.setSpellCheckerLanguages(pick)
  } catch {
    /* a language that this version does not know */
  }
  ses.setSpellCheckerEnabled(getSettings().spellcheck !== false)
  ses.on('spellcheck-dictionary-download-failure', (_e, lang) => failed.add(lang))
  ses.on('spellcheck-dictionary-download-success', (_e, lang) => failed.delete(lang))

  // The personal dictionary lives in a plain text file (one word per line) so it is easy to back up
  const fromFile = loadWords()
  const shared = getSettings().dictionary
  words = Array.isArray(shared) ? [...shared] : fromFile
  if (!Array.isArray(shared) && words.length) updateSettings({ dictionary: words })
  for (const w of words) ses.addWordToSpellCheckerDictionary(w)
  if (Array.isArray(shared) && shared.join('\n') !== fromFile.join('\n')) saveWords()

  win.webContents.on('context-menu', (_e, p) => {
    const items: Item[] = []
    const sep = (): void => {
      if (items.length && items[items.length - 1] !== 'sep') items.push('sep')
    }
    if (p.misspelledWord) {
      const sugg = p.dictionarySuggestions.slice(0, 7)
      if (sugg.length) for (const s of sugg) items.push({ label: s, icon: 'spell', bold: true, run: () => win.webContents.replaceMisspelling(s) })
      else items.push({ label: tx('אין הצעות'), icon: 'spell', enabled: false })
      items.push({ label: tx('הוספת "{0}" למילון האישי', p.misspelledWord), icon: 'dict-add', run: () => addWord(win, p.misspelledWord) })
      sep()
    }
    // Synonyms (feature 43): for one word, selected or under the mouse
    if (p.isEditable) {
      const selWord = p.selectionText.trim()
      const word = selWord && !/\s/.test(selWord) ? selWord : !selWord && Date.now() - ctxWord.at < 1500 ? ctxWord.word : ''
      if (word && word.length <= 30) {
        items.push({ label: tx('מילים נרדפות ל"{0}"…', word), icon: 'swap', accel: 'Shift+F7', run: () => win.webContents.send('context:synonyms') })
        sep()
      }
    }
    // Feature 81: the marked words (or the word under the mouse) are a character's name: open its page
    {
      const marked = p.selectionText.trim()
      const name = marked || (Date.now() - ctxWord.at < 1500 ? ctxWord.word : '')
      const page = name && !name.includes('\n') ? pageForName(pages, name) : null
      if (page) {
        const label = page.names[0]
        items.push({
          label: page.kind === 'character' ? tx('פתיחת דף הדמות "{0}"', label) : page.kind === 'place' ? tx('פתיחת דף המקום "{0}"', label) : tx('פתיחת הדף "{0}"', label),
          icon: page.kind === 'character' ? 'person' : page.kind === 'place' ? 'place' : page.kind === 'world' ? 'world' : 'research',
          run: () => win.webContents.send('context:background', `open:${page.id}`, '')
        })
        sep()
      }
    }
    const f = p.editFlags
    const wc = win.webContents
    if (p.isEditable) {
      items.push(
        { label: tx('גזירה'), icon: 'cut', accel: 'Ctrl+X', enabled: f.canCut, run: () => wc.cut() },
        { label: tx('העתקה'), icon: 'copy', accel: 'Ctrl+C', enabled: f.canCopy, run: () => wc.copy() },
        { label: tx('הדבקה'), icon: 'paste', accel: 'Ctrl+V', enabled: f.canPaste, run: () => wc.paste() },
        'sep',
        { label: tx('בחירת הכול'), icon: 'select-all', accel: 'Ctrl+A', run: () => wc.selectAll() }
      )
    } else if (p.selectionText) items.push({ label: tx('העתקה'), icon: 'copy', accel: 'Ctrl+C', run: () => wc.copy() })
    // Background materials (round 7): a page or a glossary entry from the selected words
    const sel = p.selectionText.trim().replace(/\s+/g, ' ')
    if (sel && sel.length <= 80 && !p.selectionText.includes('\n')) {
      const short = sel.length > 28 ? sel.slice(0, 27) + '…' : sel
      const send = (kind: string) => () => win.webContents.send('context:background', kind, sel)
      sep()
      items.push(
        {
          label: tx('דף רקע חדש: "{0}"', short),
          icon: 'page-add',
          sub: [
            { label: tx('דמות'), icon: 'person', run: send('character') },
            { label: tx('מקום'), icon: 'place', run: send('place') },
            { label: tx('דף עולם'), icon: 'world', run: send('world') },
            { label: tx('דף מחקר'), icon: 'research', run: send('research') }
          ]
        },
        p.isEditable
          ? { label: tx('הוספה למילון המונחים'), icon: 'glossary', run: send('term') }
          : { label: tx('הוספה למילון המונחים (כמונח במקור)'), icon: 'glossary', run: send('original') }
      )
    }
    // Feature 65: a hint planted here, or the payoff of one (any length of marked words, in a chapter)
    if (p.isEditable && p.selectionText.trim()) {
      const quote = p.selectionText.replace(/\s+/g, ' ').trim().slice(0, 400)
      const send = (kind: string) => () => win.webContents.send('context:background', kind, quote)
      sep()
      items.push({ label: tx('שתילת רמז כאן'), icon: 'seed', run: send('setup') }, { label: tx('התשלום של רמז…'), icon: 'spark', run: send('payoff') })
    }
    while (items[items.length - 1] === 'sep') items.pop()
    if (items.length) showMenu(win, items, p.x, p.y)
  })
}

// ---------------------------------------------------------------------------
// Round 3.3: the right-click menu is drawn by the window itself, in the app's design (right-aligned,
// icons, dark mode). Main builds the items and keeps what each does; the window shows them and sends
// back the id of the one picked.
// ---------------------------------------------------------------------------

interface Action {
  label: string
  icon?: string
  accel?: string
  bold?: boolean
  enabled?: boolean
  run?: () => void
  sub?: Action[]
}
type Item = Action | 'sep'

let actions = new Map<string, () => void>()
function toSpec(list: Item[], prefix: string): CtxMenuItem[] {
  return list.map((it, i) => {
    if (it === 'sep') return { sep: true }
    const id = `${prefix}${i}`
    if (it.run && it.enabled !== false) actions.set(id, it.run)
    return { id, label: it.label, icon: it.icon, accel: it.accel, bold: it.bold, disabled: it.enabled === false, sub: it.sub ? toSpec(it.sub, `${id}.`) : undefined }
  })
}
function showMenu(win: BrowserWindow, items: Item[], x: number, y: number): void {
  actions = new Map()
  const spec: CtxMenu = { x, y, items: toSpec(items, 'm') }
  win.webContents.send('ctxmenu:show', spec)
}
/** The window reports which item was picked (or '' when the menu closed) */
export function pickMenu(id: string): void {
  const run = actions.get(id)
  actions = new Map()
  run?.()
}

/** From the right-click menu: add the word, and refresh the red line under it. */
export function addWord(win: BrowserWindow, word: string): void {
  addWordQuiet(win, word)
  win.webContents.replaceMisspelling(word.trim())
}

export function removeWord(win: BrowserWindow, word: string): void {
  words = words.filter((w) => w !== word)
  win.webContents.session.removeWordFromSpellCheckerDictionary(word)
  saveWords()
}

export function addWordQuiet(win: BrowserWindow, word: string): void {
  const w = word.trim()
  if (!w || words.includes(w)) return
  words = [...words, w].sort((a, b) => a.localeCompare(b, 'he'))
  win.webContents.session.addWordToSpellCheckerDictionary(w)
  saveWords()
}

export function setSpellEnabled(win: BrowserWindow, on: boolean): void {
  updateSettings({ spellcheck: on })
  win.webContents.session.setSpellCheckerEnabled(on)
}

/** Round 16: words another computer added (or removed) since the shared app state was read last */
export function refreshDictionary(win: BrowserWindow): void {
  const shared = getSettings().dictionary
  if (!Array.isArray(shared) || shared.join('\n') === words.join('\n')) return
  const ses = win.webContents.session
  for (const w of words) if (!shared.includes(w)) ses.removeWordFromSpellCheckerDictionary(w)
  for (const w of shared) if (!words.includes(w)) ses.addWordToSpellCheckerDictionary(w)
  words = [...shared]
  saveWords()
}

export function spellStatus(win: BrowserWindow): SpellStatus {
  const ses = win.webContents.session
  const languages = ses.getSpellCheckerLanguages()
  return {
    enabled: ses.isSpellCheckerEnabled(),
    languages,
    hebrewMissing: !languages.some((l) => l.startsWith('he')) || [...failed].some((l) => l.startsWith('he')),
    words
  }
}
