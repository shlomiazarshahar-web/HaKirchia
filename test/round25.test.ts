// v3.4 "נוחות": 70 quick note, 77 the book on the phone, 78 writing time
import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, existsSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import JSZip from 'jszip'
import type { PMNode } from '../src/shared/types'
import { addTimeToLog, FIRST_KEY_MS, keyTime, mergeLog, minutesOf, normalizeLog, summarize, WRITING_GAP_MS } from '../src/shared/writinglog'
import { normalizePhoneCopy, PHONE_DIR } from '../src/shared/phonecopy'

const userData = mkdtempSync(join(tmpdir(), 'hk25-ud-'))
vi.mock('electron', () => ({
  app: { getPath: () => userData },
  shell: { trashItem: async () => undefined },
  BrowserWindow: class {},
  ipcMain: { handle: () => undefined, on: () => undefined }
}))
const project = await import('../src/main/project')
const writingLog = await import('../src/main/writinglog')
const phone = await import('../src/main/phonecopy')

const doc = (...paras: string[]): PMNode => ({ type: 'doc', content: paras.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) })

describe('writing time (78)', () => {
  it('counts the time between keys, but not long pauses', () => {
    expect(keyTime(0, 1000)).toBe(FIRST_KEY_MS)
    expect(keyTime(1000, 4000)).toBe(3000)
    expect(keyTime(1000, 1000 + WRITING_GAP_MS + 1)).toBe(FIRST_KEY_MS)
    expect(keyTime(5000, 4000)).toBe(0)
  })
  it('adds seconds to the day, keeps them through saving, and sums them', () => {
    let log = addTimeToLog({}, '2026-12-18', 90)
    log = addTimeToLog(log, '2026-12-18', 30)
    expect(log['2026-12-18']).toEqual({ net: 0, added: 0, secs: 120 })
    log = mergeLog(log, { '2026-12-18': { net: 10, added: 10 }, '2026-12-17': { net: 0, added: 0, secs: 600 } })
    expect(log['2026-12-18']).toEqual({ net: 10, added: 10, secs: 120 })
    expect(normalizeLog({ days: log })).toEqual(log)
    expect(summarize(log, '2026-12-01', '2026-12-31').secs).toBe(720)
    // a day with only writing time (editing) is still a writing day
    expect(summarize(log, '2026-12-17', '2026-12-17').days).toBe(1)
    expect(minutesOf(89)).toBe(1)
  })
  it('writes the time to the book\'s statistics file', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hk25-'))
    const book = await project.createBook(root, 'ספר')
    writingLog.recordTime(book.path, 125, '2026-12-18')
    await writingLog.flush()
    expect((await writingLog.getLog(book.path))['2026-12-18'].secs).toBe(125)
  })
})

describe('quick note (70)', () => {
  it('puts the note first in the idea pile', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hk25-'))
    const book = await project.createBook(root, 'ספר')
    await project.setPlan(book.path, { ideas: [{ id: 'a', title: 'ישן', text: '', at: 1 }] })
    const after = await project.addIdea(book.path, ' סצנה בגשם ', 'נועה פוגשת את אבא')
    expect(after.ideas.map((x) => x.title)).toEqual(['סצנה בגשם', 'ישן'])
    expect(after.ideas[0].text).toBe('נועה פוגשת את אבא')
  })
})

describe('the book on the phone (77)', () => {
  it('normalizes the settings (at least one file type to turn on)', () => {
    expect(normalizePhoneCopy(undefined)).toEqual({ on: false, epub: true, pdf: false, folder: '' })
    expect(normalizePhoneCopy({ on: true, epub: false, pdf: false }).on).toBe(false)
    expect(normalizePhoneCopy({ on: true, pdf: true, folder: 'G:\\x' })).toEqual({ on: true, epub: true, pdf: true, folder: 'G:\\x' })
  })
  it('writes an ePub into the book\'s phone folder and reports it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hk25-'))
    let book = await project.createBook(root, 'הספר שלי')
    await project.saveChapter(book.path, book.chapters[0].id, doc('פרק ראשון', 'נועה הלכה הביתה.'))
    book = await project.setPhoneCopy(book.path, { on: true, epub: true, pdf: false, folder: '' })
    expect(book.phoneCopy.on).toBe(true)
    await phone.run(book.path)
    const out = join(book.path, PHONE_DIR, 'הספר שלי.epub')
    expect(existsSync(out)).toBe(true)
    const zip = await JSZip.loadAsync(readFileSync(out))
    const texts = await Promise.all(Object.keys(zip.files).filter((f) => f.endsWith('.xhtml')).map((f) => zip.file(f)!.async('string')))
    expect(texts.join('')).toContain('נועה הלכה הביתה.')
    const st = await phone.status(book.path)
    expect(st.files.map((f) => f.format)).toEqual(['epub'])
    expect(st.running).toBe(false)
  })
})
