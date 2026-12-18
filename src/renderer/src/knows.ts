// Round 3.3 "Claude מכיר את הספר", the window's side: the continuity bible of the open book (feature 71)
// and the questions about it (72). Kept here, outside the panel, so an update keeps running (and a talk
// stays) when the panel is closed.
import { tx } from '@shared/i18n'
import { useSyncExternalStore } from 'react'
import type { Book } from '@shared/types'
import type { Material } from '@shared/background'
import { findQuote, type ChatTurn, type Usage } from '@shared/review'
import {
  answerAsText,
  chaptersToRead,
  emptyContinuity,
  factsText,
  issueLine,
  mergeFields,
  knownText,
  linksToRelations,
  waitingLinks,
  pagesToCreate,
  linkLooseFacts,
  mergeRead,
  parseAsk,
  parseRead,
  pruneContinuity,
  textSig,
  type AskAnswer,
  type Continuity,
  type PageInfo
} from '@shared/continuity'
import { api } from './api'
import { callClaude } from './ai'
import { bookTexts, jumpFor } from './background'
import { reviewParas, type JumpTarget } from './nav'

export interface QA {
  q: string
  a?: AskAnswer
  error?: string
}

interface State {
  bookPath: string
  c: Continuity
  loaded: boolean
  /** An update in progress: chapter i of n */
  /** pages: v3.5, after the chapters, the pages are made and filled */
  run: { i: number; n: number; title: string; jobId: string; pages?: boolean } | null
  /** The last update's result line */
  note: string | null
  chat: QA[]
  asking: string | null
  usage: { sub: boolean; cost: number }
  /** A page being filled from its facts */
  filling?: string | null
}

let st: State = { bookPath: '', c: emptyContinuity(), loaded: false, run: null, note: null, chat: [], asking: null, usage: { sub: false, cost: 0 } }
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => {
  st = { ...st, ...patch }
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The open book's continuity (loads it the first time) */
export function useKnows(book: Book): State {
  const s = useSyncExternalStore(subscribe, () => st)
  if (s.bookPath !== book.path) {
    // another book: start over (the update of the old book, if any, stops at its next chapter)
    st = { bookPath: book.path, c: emptyContinuity(), loaded: false, run: null, note: null, chat: [], asking: null, usage: { sub: false, cost: 0 } }
    void api.getContinuity(book.path).then((r) => st.bookPath === book.path && set({ c: r.ok && r.value ? r.value : emptyContinuity(), loaded: true }))
  }
  return st.bookPath === book.path ? st : s
}

const addUsage = (u: Usage) => set({ usage: { sub: st.usage.sub || !!u.sub, cost: st.usage.cost + (u.sub ? 0 : u.cost) } })

async function save(bookPath: string, c: Continuity): Promise<void> {
  if (st.bookPath === bookPath) set({ c })
  const r = await api.setContinuity(bookPath, c)
  if (!r.ok) throw new Error(r.error ?? tx('השמירה נכשלה'))
}

/**
 * Puts the ties Claude read on the relationship map, for pairs that both have a character page and no
 * relation yet (round 3.3, שלומי). Ties whose people have no page wait until the page is made.
 */
async function applyLinks(c: Continuity, book: Book, onBook: (b: Book) => void): Promise<{ c: Continuity; book: Book; added: number }> {
  const { add, done } = linksToRelations(c, pageInfos(book.materials), book.relations)
  if (!done.length) return { c, book, added: 0 }
  let next = book
  if (add.length) {
    const u = await api.setRelations(book.path, [...book.relations, ...add])
    if (!u.ok || !u.value) return { c, book, added: 0 }
    next = u.value.book
    onBook(next)
  }
  const ids = new Set(done)
  return { c: { ...c, links: c.links.map((l) => (ids.has(l.id) ? { ...l, done: true } : l)) }, book: next, added: add.length }
}

let placing = false
/** Ties that waited for a page go on the map once it exists (a page made from the panel or the binder) */
export async function placeLinks(book: Book, onBook: (b: Book) => void): Promise<void> {
  if (placing || st.bookPath !== book.path || !st.c.links.some((l) => !l.done)) return
  placing = true
  try {
    const r = await applyLinks(st.c, book, onBook)
    if (r.c !== st.c) await save(book.path, r.c)
  } catch {
    // tried again next time
  } finally {
    placing = false
  }
}

const newJob = () => `knows-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** The pages Claude may write about (not research pages) */
export function pageInfos(materials: Material[]): PageInfo[] {
  return materials.filter((m) => m.kind !== 'research').map((m) => ({ id: m.id, kind: m.kind, names: [m.name, ...m.aliases].map((x) => x.trim()).filter(Boolean), fields: m.fields.map((f) => ({ label: f.label, value: f.value })) }))
}

/** The book's chapters as Claude reads them (with *emphasis* and footnotes), in order */
async function chapterTexts(book: Book) {
  const t = await bookTexts(book, true)
  return book.chapters.map((c) => {
    const doc = t.docs.get(c.id)
    const { paras, notes } = doc ? reviewParas(doc) : { paras: [] as string[], notes: [] as string[] }
    return { id: c.id, title: c.title, paras, notes }
  })
}

/** How many chapters the next update will read */
export async function pendingCount(book: Book): Promise<number> {
  const list = await chapterTexts(book)
  return chaptersToRead(pruneContinuity(st.c, book.chapters.map((c) => c.id)), list).length
}

/**
 * Feature 71: reads every new or changed chapter, one call each. After each chapter the bible is saved
 * and empty fields Claude can answer are filled on the pages (never a field the writer wrote in).
 */
export async function runUpdate(book: Book, onBook: (b: Book) => void, again = false): Promise<string | null> {
  if (st.run) return null
  const path = book.path
  const list = await chapterTexts(book)
  const ids = book.chapters.map((c) => c.id)
  let c = pruneContinuity(st.c, ids)
  // v3.5: "read again" reads every chapter (facts, fields and ties found afresh; dismissed contradictions stay)
  if (again) c = { ...c, read: {} }
  const todo = chaptersToRead(c, list)
  if (!todo.length) {
    set({ note: tx('כל הפרקים כבר נקראו. אין שינויים מאז העדכון הקודם.') })
    return null
  }
  let mats = book.materials
  let cur = book
  let filled = 0
  let linked = 0
  let error: string | null = null
  for (const [k, id] of todo.entries()) {
    if (st.bookPath !== path) return null
    const ch = list.find((x) => x.id === id)!
    const no = ids.indexOf(id) + 1
    const jobId = newJob()
    set({ run: { i: k + 1, n: todo.length, title: ch.title, jobId }, note: null })
    const pages = pageInfos(mats)
    const r = await callClaude((engine) =>
      api.continuityRead(
        jobId,
        {
          bookTitle: book.title,
          chapterTitles: book.chapters.map((x) => x.title),
          chapterNo: no,
          paras: ch.paras,
          ...(ch.notes.length ? { notes: ch.notes } : {}),
          pages,
          known: knownText(c, ids, id),
          dismissed: c.issues.filter((x) => x.status === 'dismissed').map(issueLine)
        },
        engine
      )
    )
    if ((st.run as State['run'])?.jobId !== jobId) return null // cancelled
    if (!r.ok || !r.value) {
      error = r.error ?? tx('הקריאה נכשלה')
      break
    }
    addUsage(r.value.usage)
    let merged
    try {
      merged = mergeRead(c, id, textSig(ch.paras), parseRead(r.value.json), pages, ids)
    } catch {
      error = tx('התשובה של Claude לא הייתה תקינה. אפשר לנסות שוב.')
      break
    }
    c = merged.next
    // the empty fields Claude can answer (checked again against the page as it is now)
    for (const f of merged.fills) {
      const m = mats.find((x) => x.id === f.pageId)
      if (!m) continue
      const field = m.fields.find((x) => x.label.trim() === f.label.trim())
      // never over what the writer (or an earlier reading) wrote
      if (field ? field.value.trim() : !f.add) continue
      const fields = field ? m.fields.map((x) => (x === field ? { ...x, value: f.value } : x)) : [...m.fields, { label: f.label, value: f.value }]
      const u = await api.updateMaterial(path, m.id, { fields })
      if (u.ok && u.value) {
        mats = u.value.book.materials
        cur = u.value.book
        onBook(u.value.book)
        filled++
      }
    }
    const linkedNow = await applyLinks(c, cur, onBook)
    c = linkedNow.c
    cur = linkedNow.book
    mats = cur.materials
    linked += linkedNow.added
    try {
      await save(path, c)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
      break
    }
  }
  // v3.5 (שלומי): everything Claude found goes in by itself: pages for new characters, places and world
  // subjects, their facts into fields, and the ties onto the map
  let made = 0
  if (!error && st.bookPath === path) {
    set({ run: { i: todo.length, n: todo.length, title: '', jobId: newJob(), pages: true } })
    const r = await applyAll(cur, onBook)
    made = r.made
    filled += r.filled
    linked += r.linked
    cur = r.book
    mats = cur.materials
    c = st.c
    if (r.error) error = r.error
  }
  const open = c.issues.filter((x) => x.status === 'open').length
  const waiting = waitingLinks(c, pageInfos(mats)).length
  const note = error
    ? error
    : [todo.length === 1 ? tx('נקרא פרק אחד.') : tx('נקראו {0} פרקים.', todo.length), made === 1 ? tx('נוצר דף רקע אחד.') : made ? tx('נוצרו {0} דפי רקע.', made) : '', filled === 1 ? tx('מולא שדה אחד בדף רקע.') : filled ? tx('מולאו {0} שדות בדפי הרקע.', filled) : '', linked === 1 ? tx('נוסף קשר אחד למפת הקשרים.') : linked ? tx('נוספו {0} קשרים למפת הקשרים.', linked) : '', waiting === 1 ? tx('קשר אחד מחכה לדף דמות (בלשונית עובדות).') : waiting ? tx('{0} קשרים מחכים לדפי דמויות (בלשונית עובדות).', waiting) : '', open === 1 ? tx('סתירה אחת פתוחה.') : open ? tx('{0} סתירות פתוחות.', open) : tx('לא נמצאו סתירות.')].filter(Boolean).join(' ')
  set({ run: null, note })
  return error
}

/**
 * v3.5: makes the missing pages (with their facts linked), puts the ties on the map, and has Claude
 * write every fact not yet in a field into the page's fields (empty ones filled, new ones added,
 * written ones kept). One Claude call per page with such facts.
 */
async function applyAll(book: Book, onBook: (b: Book) => void): Promise<{ book: Book; made: number; filled: number; linked: number; error: string | null }> {
  const path = book.path
  let cur = book
  let made = 0
  let filled = 0
  for (const p of pagesToCreate(st.c, pageInfos(cur.materials))) {
    if (st.bookPath !== path) break
    const r = await api.createMaterial(path, p.kind, p.name)
    if (!r.ok || !r.value) continue
    cur = r.value.book
    onBook(cur)
    made++
  }
  // every fact without a page joins the page that is its subject now (made just now, or already there)
  const joined = linkLooseFacts(st.c, pageInfos(cur.materials))
  if (joined !== st.c) await save(path, joined).catch(() => undefined)
  const links = await applyLinks(st.c, cur, onBook)
  cur = links.book
  if (links.c !== st.c) await save(path, links.c).catch(() => undefined)
  // facts not yet in a field, page by page
  const ids = new Set(cur.materials.map((m) => m.id))
  const todo = [...new Set(st.c.facts.filter((f) => f.pageId && ids.has(f.pageId) && !f.field).map((f) => f.pageId!))]
  let error: string | null = null
  for (const pageId of todo) {
    if (st.bookPath !== path || !st.run) break
    const r = await fillPage(cur, pageId, (b) => {
      cur = b
      onBook(b)
    })
    if (r.error) {
      error = r.error
      break
    }
    filled += r.changed
  }
  return { book: cur, made, filled, linked: links.added, error }
}

export function cancelUpdate(): void {
  if (!st.run) return
  void api.cancelAi(st.run.jobId)
  set({ run: null, note: tx('העדכון נעצר. הפרקים שכבר נקראו נשמרו.') })
}

/** Marks a contradiction as fine (remembered, never raised again) or fixed (hidden) */
export async function setIssue(book: Book, id: string, status: 'dismissed' | 'fixed'): Promise<void> {
  const c = { ...st.c, issues: st.c.issues.map((x) => (x.id === id ? { ...x, status } : x)) }
  await save(book.path, c)
}

/** A fact moved into a field of its page by the writer: remembered, so its button goes */
export async function markFactField(book: Book, factId: string, label: string): Promise<void> {
  await save(book.path, { ...st.c, facts: st.c.facts.map((f) => (f.id === factId ? { ...f, field: label || '·' } : f)) })
}

/** A page was created for a subject: its facts now belong to it */
export async function linkSubject(book: Book, subject: string, pageId: string): Promise<void> {
  await save(book.path, { ...st.c, facts: st.c.facts.map((f) => (!f.pageId && f.subject === subject ? { ...f, pageId } : f)) })
}

/**
 * Fills a page from the facts gathered about it (made after the reading, or read before fields were
 * named): Claude names the fields; empty ones are filled, new ones added, written ones kept.
 * Returns an error, or null.
 */
export async function fillFromFacts(book: Book, pageId: string, onBook: (b: Book) => void): Promise<string | null> {
  return (await fillPage(book, pageId, onBook)).error
}

/** The same, with how many fields changed */
async function fillPage(book: Book, pageId: string, onBook: (b: Book) => void): Promise<{ error: string | null; changed: number }> {
  const m = book.materials.find((x) => x.id === pageId)
  if (!m) return { error: null, changed: 0 }
  const facts = st.c.facts.filter((f) => f.pageId === pageId && !f.field)
  if (!facts.length) return { error: null, changed: 0 }
  set({ filling: pageId })
  const r = await callClaude((engine) => api.factsToFields(newJob(), { names: [m.name, ...m.aliases], kind: m.kind, fields: m.fields, facts: facts.map((f) => f.text) }, engine))
  set({ filling: null })
  if (!r.ok || !r.value) return { error: r.error ?? tx('המילוי נכשל'), changed: 0 }
  addUsage(r.value.usage)
  // the page as it is now (the writer may have typed meanwhile)
  const now = st.bookPath === book.path ? (latestBook?.materials ?? book.materials).find((x) => x.id === pageId) ?? m : m
  const { fields, changed } = mergeFields(now.fields, r.value.json)
  if (changed.length) {
    const u = await api.updateMaterial(book.path, pageId, { fields })
    if (!u.ok || !u.value) return { error: u.error ?? tx('השמירה נכשלה'), changed: 0 }
    onBook(u.value.book)
  }
  // these facts were looked at: their "לשדה" buttons go
  await save(book.path, { ...st.c, facts: st.c.facts.map((f) => (facts.includes(f) ? { ...f, field: f.field ?? '·' } : f)) }).catch(() => undefined)
  return { error: null, changed: changed.length }
}
let latestBook: Book | null = null
/** The panel tells the store the newest book (so a fill does not write over fields typed meanwhile) */
export function noteBook(b: Book): void {
  latestBook = b
}

/** Feature 72: a question about the book. The whole book goes with it (and the talk so far). */
export async function ask(book: Book, question: string): Promise<void> {
  const q = question.trim()
  if (!q || st.asking) return
  const path = book.path
  const jobId = newJob()
  const before = st.chat.filter((x) => x.a)
  set({ chat: [...st.chat, { q }], asking: jobId })
  const list = await chapterTexts(book)
  const bgr = await api.bookBackground(path)
  const ids = book.chapters.map((c) => c.id)
  const chat: ChatTurn[] = before.flatMap((x) => [
    { role: 'user' as const, text: x.q },
    { role: 'assistant' as const, text: answerAsText(x.a!) }
  ])
  const r = await callClaude((engine) =>
    api.askBook(
      jobId,
      {
        bookTitle: book.title,
        chapters: list.map((c) => ({ title: c.title, paras: c.paras, ...(c.notes.length ? { notes: c.notes } : {}) })),
        background: bgr.ok && bgr.value ? bgr.value : '',
        facts: factsText(st.c, ids),
        chat,
        question: q
      },
      engine
    )
  )
  if (st.bookPath !== path || st.asking !== jobId) return
  const last = st.chat.length - 1
  const chatNext = [...st.chat]
  if (!r.ok || !r.value) chatNext[last] = { q, error: r.error ?? tx('לא התקבלה תשובה') }
  else {
    addUsage(r.value.usage)
    const a = parseAsk(r.value.json)
    chatNext[last] = { q, a: a.answer ? a : { answer: tx('לא התקבלה תשובה'), sources: [] } }
  }
  set({ chat: chatNext, asking: null })
}

export function cancelAsk(): void {
  if (!st.asking) return
  void api.cancelAi(st.asking)
  const chat = st.chat.slice(0, -1)
  set({ chat, asking: null })
}

export function newTalk(): void {
  if (st.asking) cancelAsk()
  set({ chat: [] })
}

/** Jumps to a quote in a chapter (or to the chapter's start when the quote is not found) */
export async function jumpToQuote(book: Book, chapterId: string, quote: string, goTo: (id: string, t?: JumpTarget) => void): Promise<void> {
  if (!book.chapters.some((c) => c.id === chapterId)) return
  const t = await bookTexts(book)
  const paras = t.chapters.find((c) => c.id === chapterId)?.paras
  const hit = paras && quote ? findQuote(paras, quote) : null
  goTo(chapterId, hit ? jumpFor(t, chapterId, hit) : undefined)
}
