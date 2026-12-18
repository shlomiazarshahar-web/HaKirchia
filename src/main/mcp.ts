// Round 3.3: הכריכייה as a connection (MCP server) for Claude Desktop, so a chat there can read the book.
// Claude Desktop starts this file itself, with the app's own exe running as plain Node
// (ELECTRON_RUN_AS_NODE=1), and talks to it over stdin/stdout (JSON-RPC, one message per line).
// It only READS: the book folder (chapters, background pages, glossary, continuity bible) and the app's
// settings.json (which books are on the shelf, and which was opened last). No Electron here.
//
// The settings folder comes in HAKIRCHIA_USERDATA (written into Claude Desktop's config by the app).

import { promises as fs, existsSync } from 'fs'
import { join } from 'path'
import { docxToDoc } from '../shared/docx'
import { chapterPlain } from '../shared/booktext'
import { normalizeOutline, flatten } from '../shared/outline'
import { normalizeBackground, namesOf, pageForName, KIND_DIR, MATERIALS_DIR, worldTemplate, type Material } from '../shared/background'
import { relationFrom, relationsOf } from '../shared/relations'
import { backgroundText } from '../shared/review'
import { CONTINUITY_FILE, normalizeContinuity, factsText, type Continuity } from '../shared/continuity'
import { MANIFEST, CHAPTERS_DIR } from '../shared/constants'
import { NIQQUD_CLASS } from '../shared/hebrew'
import type { Chapter, OutlineNode } from '../shared/types'

export const SERVER_NAME = 'hakirchia'
const VERSION = '3.3.0'

// ---------------------------------------------------------------------------
// Reading books (plain files)
// ---------------------------------------------------------------------------

interface ShelfBook {
  path: string
  title: string
  lastOpened: number
}

async function shelf(): Promise<ShelfBook[]> {
  const dir = process.env.HAKIRCHIA_USERDATA ?? ''
  try {
    const s = JSON.parse(await fs.readFile(join(dir, 'settings.json'), 'utf8')) as { recent?: { path?: string; title?: string; lastOpened?: number; archived?: boolean }[] }
    return (s.recent ?? [])
      .filter((r) => typeof r.path === 'string' && !r.archived && existsSync(join(r.path, MANIFEST)))
      .map((r) => ({ path: r.path!, title: r.title ?? '', lastOpened: r.lastOpened ?? 0 }))
      .sort((a, b) => b.lastOpened - a.lastOpened)
  } catch {
    return []
  }
}

interface RawManifest {
  title: string
  chapters: Chapter[]
  outline?: OutlineNode[]
  [k: string]: unknown
}

interface OpenBook {
  path: string
  title: string
  /** Chapters in reading order */
  chapters: Chapter[]
  materials: Material[]
  m: RawManifest
}

const clean = (s: string) => s.replace(new RegExp(`[${NIQQUD_CLASS}]`, 'g'), '').replace(/\s+/g, ' ').trim().toLowerCase()

async function openBook(name?: string): Promise<OpenBook> {
  const books = await shelf()
  if (!books.length) throw new Error('No books found. Open a book in HaKirchia first. / לא נמצאו ספרים. צריך לפתוח ספר בהכריכייה.')
  const want = name?.trim() ? books.find((b) => clean(b.title) === clean(name)) ?? books.find((b) => clean(b.title).includes(clean(name))) : books[0]
  if (!want) throw new Error(`No book named "${name}". Books: ${books.map((b) => b.title).join(', ')}`)
  const m = JSON.parse(await fs.readFile(join(want.path, MANIFEST), 'utf8')) as RawManifest
  const chapters = Array.isArray(m.chapters) ? m.chapters : []
  const order = flatten(normalizeOutline(m.outline, chapters))
  const byId = new Map(chapters.map((c) => [c.id, c]))
  const ordered = order.map((id) => byId.get(id)).filter((c): c is Chapter => !!c)
  const bg = normalizeBackground(m as Parameters<typeof normalizeBackground>[0], chapters.map((c) => c.id))
  return { path: want.path, title: m.title ?? want.title, chapters: ordered, materials: bg.materials, m }
}

async function readDoc(file: string): Promise<string> {
  if (!existsSync(file)) return ''
  const { doc } = await docxToDoc(new Uint8Array(await fs.readFile(file)))
  return chapterPlain(doc)
}

const chapterText = (b: OpenBook, c: Chapter) => readDoc(join(b.path, CHAPTERS_DIR, c.file))
const pageText = (b: OpenBook, m: Material) => readDoc(join(b.path, MATERIALS_DIR, ...m.file.split('/')))

async function continuity(b: OpenBook): Promise<Continuity> {
  try {
    return normalizeContinuity(JSON.parse(await fs.readFile(join(b.path, CONTINUITY_FILE), 'utf8')))
  } catch {
    return normalizeContinuity(null)
  }
}

function findChapter(b: OpenBook, which: unknown): Chapter {
  const n = typeof which === 'number' ? which : /^\s*\d+\s*$/.test(String(which ?? '')) ? Number(which) : NaN
  if (Number.isInteger(n) && n >= 1 && n <= b.chapters.length) return b.chapters[n - 1]
  const t = clean(String(which ?? ''))
  const c = t ? b.chapters.find((x) => clean(x.title) === t) ?? b.chapters.find((x) => clean(x.title).includes(t)) : undefined
  if (!c) throw new Error(`Chapter not found: "${which}". The book has ${b.chapters.length} chapters (use list_chapters).`)
  return c
}

const STATUS: Record<string, string> = { draft: 'טיוטה', writing: 'בכתיבה', editing: 'בעריכה', done: 'גמור' }

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

type Args = Record<string, unknown>
interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  run: (a: Args) => Promise<string>
}

const bookArg = { book: { type: 'string', description: 'Book title (optional). Default: the book opened last in HaKirchia.' } }

const TOOLS: Tool[] = [
  {
    name: 'list_books',
    description: 'Lists the books on the HaKirchia shelf (the writer\'s book-writing app). The first one is the book opened last, which the other tools use by default.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      const books = await shelf()
      if (!books.length) return 'אין ספרים. צריך לפתוח ספר בהכריכייה.'
      return books.map((b, i) => `${i + 1}. ${b.title}${i === 0 ? ' (נפתח לאחרונה)' : ''}`).join('\n')
    }
  },
  {
    name: 'list_chapters',
    description: 'The chapters of the book in reading order: number, title, status, synopsis. Chapter numbers are used by read_chapter.',
    inputSchema: { type: 'object', properties: { ...bookArg } },
    run: async (a) => {
      const b = await openBook(a.book as string)
      const lines = b.chapters.map((c, i) => `${i + 1}. ${c.title} [${STATUS[c.status] ?? c.status}]${c.synopsis?.trim() ? ` — ${c.synopsis.trim()}` : ''}`)
      return `הספר "${b.title}", ${b.chapters.length} פרקים:\n${lines.join('\n')}`
    }
  },
  {
    name: 'read_chapter',
    description: 'The full text of one chapter (as last saved). Italic is *like this*, bold **like this**, footnotes [^1] with their text at the end.',
    inputSchema: { type: 'object', properties: { chapter: { type: ['integer', 'string'], description: 'Chapter number (from 1) or title' }, ...bookArg }, required: ['chapter'] },
    run: async (a) => {
      const b = await openBook(a.book as string)
      const c = findChapter(b, a.chapter)
      const text = await chapterText(b, c)
      return `פרק ${b.chapters.indexOf(c) + 1}: ${c.title}\n\n${text.trim() || '(הפרק ריק)'}`
    }
  },
  {
    name: 'search_book',
    description: 'Finds words or a phrase in every chapter (ignores Hebrew niqqud). Returns chapter numbers and the sentence around each match.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, ...bookArg }, required: ['query'] },
    run: async (a) => {
      const q = clean(String(a.query ?? ''))
      if (!q) return 'צריך מילה לחפש.'
      const b = await openBook(a.book as string)
      const out: string[] = []
      for (const [i, c] of b.chapters.entries()) {
        const text = await chapterText(b, c)
        for (const para of text.split('\n')) {
          const p = clean(para.replace(/\*/g, ''))
          let at = p.indexOf(q)
          while (at >= 0 && out.length < 60) {
            const from = Math.max(0, at - 90)
            out.push(`פרק ${i + 1} (${c.title}): …${p.slice(from, at + q.length + 90)}…`)
            at = p.indexOf(q, at + q.length)
          }
        }
        if (out.length >= 60) break
      }
      return out.length ? `${out.length}${out.length >= 60 ? '+' : ''} תוצאות:\n${out.join('\n')}` : 'לא נמצא.'
    }
  },
  {
    name: 'list_background',
    description: 'The background pages (characters, places, world, research) with their other names, and the glossary of terms.',
    inputSchema: { type: 'object', properties: { ...bookArg } },
    run: async (a) => {
      const b = await openBook(a.book as string)
      const by: Record<string, string[]> = {}
      for (const m of b.materials) (by[KIND_DIR[m.kind]] ??= []).push(`- ${m.name}${m.aliases.length ? ` (${m.aliases.join(', ')})` : ''}${m.kind === 'world' && m.template && m.template !== 'free' ? ` [${worldTemplate(m.template).label}]` : ''}`)
      const bg = normalizeBackground(b.m as Parameters<typeof normalizeBackground>[0], b.chapters.map((c) => c.id))
      const parts = Object.entries(by).map(([k, l]) => `${k}:\n${l.join('\n')}`)
      if (bg.glossary.length) parts.push(`מילון מונחים ושמות:\n${bg.glossary.map((g) => `- ${g.term}${g.original ? ` (${g.original})` : ''}${g.note ? `: ${g.note}` : ''}`).join('\n')}`)
      return parts.join('\n\n') || 'אין עדיין חומרי רקע.'
    }
  },
  {
    name: 'read_background_page',
    description: 'One background page (a character, place, world page or research page): its fields, relations, free notes, and what the book says about it (continuity bible).',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'The page name or one of its other names' }, ...bookArg }, required: ['name'] },
    run: async (a) => {
      const b = await openBook(a.book as string)
      const hit = pageForName(
        b.materials.map((m) => ({ id: m.id, kind: m.kind, names: namesOf(m) })),
        String(a.name ?? '')
      )
      const m = hit ? b.materials.find((x) => x.id === hit.id) : b.materials.find((x) => clean(x.name).includes(clean(String(a.name ?? ''))))
      if (!m) return `אין דף בשם "${a.name}". (list_background מציג את כל הדפים)`
      const notes = await pageText(b, m).catch(() => '')
      const bg = normalizeBackground(b.m as Parameters<typeof normalizeBackground>[0], b.chapters.map((c) => c.id))
      const names = new Map(b.materials.map((x) => [x.id, x.name]))
      const rels = relationsOf(bg.relations, m.id).map(({ rel, other }) => `${relationFrom(rel, m.id)} ${names.get(other) ?? ''}`)
      const text = backgroundText([{ kind: m.kind, name: m.name, aliases: m.aliases, tags: m.tags, fields: m.fields, original: m.original, notes, ...(rels.length ? { relations: rels } : {}) }], [])
      const c = await continuity(b)
      const ids = b.chapters.map((x) => x.id)
      const facts = factsText({ ...c, facts: c.facts.filter((f) => f.pageId === m.id) }, ids, (id) => b.chapters.find((x) => x.id === id)?.title ?? '')
      return facts ? `${text}\n\nמה הספר אומר (ספר המשכיות):\n${facts}` : text
    }
  },
  {
    name: 'continuity',
    description: 'The continuity bible Claude keeps inside HaKirchia: facts the book states about each character, place and world, and contradictions not yet resolved.',
    inputSchema: { type: 'object', properties: { ...bookArg } },
    run: async (a) => {
      const b = await openBook(a.book as string)
      const c = await continuity(b)
      const ids = b.chapters.map((x) => x.id)
      const no = (id: string) => (id ? `פרק ${ids.indexOf(id) + 1}` : 'דף הרקע')
      const facts = factsText(c, ids, (id) => b.chapters.find((x) => x.id === id)?.title ?? '')
      const open = c.issues.filter((x) => x.status === 'open')
      const issues = open.map((x) => `- ${x.title}: ${x.text} (${no(x.a.chapterId)}${x.b ? ` מול ${no(x.b.chapterId)}` : ''})`).join('\n')
      if (!facts && !open.length) return 'ספר ההמשכיות עוד ריק. בהכריכייה: כפתור "Claude מכיר את הספר" ← "עדכון".'
      return `${facts || '(אין עובדות)'}${open.length ? `\n\nסתירות פתוחות:\n${issues}` : ''}`
    }
  }
]

// ---------------------------------------------------------------------------
// JSON-RPC over stdio
// ---------------------------------------------------------------------------

interface Msg {
  jsonrpc: '2.0'
  id?: number | string | null
  method?: string
  params?: Record<string, unknown>
}

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

export async function handle(msg: Msg): Promise<object | null> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result })
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } })
  if (msg.id === undefined || msg.id === null) return null // a notification
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '')
      return reply({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, title: 'HaKirchia (הכריכייה)', version: VERSION },
        instructions:
          'Read-only access to the books the user writes in HaKirchia (הכריכייה), a book-writing app. Start with list_chapters; read chapters with read_chapter. Chapters are Hebrew prose unless the book says otherwise. You cannot change the book from here: suggest changes in the chat.'
      })
    }
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: true } })) })
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === msg.params?.name)
      if (!tool) return fail(-32602, `Unknown tool: ${msg.params?.name}`)
      try {
        const text = await tool.run((msg.params?.arguments as Args) ?? {})
        return reply({ content: [{ type: 'text', text }] })
      } catch (e) {
        return reply({ content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true })
      }
    }
    case 'resources/list':
      return reply({ resources: [] })
    case 'prompts/list':
      return reply({ prompts: [] })
    default:
      return fail(-32601, `Method not found: ${msg.method}`)
  }
}

export function serve(input: NodeJS.ReadableStream = process.stdin, write: (s: string) => void = (s) => void process.stdout.write(s)): void {
  let buf = ''
  input.setEncoding?.('utf8')
  input.on('data', (chunk: string) => {
    buf += chunk
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      let msg: Msg
      try {
        msg = JSON.parse(line)
      } catch {
        write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n')
        continue
      }
      void handle(msg).then((r) => r && write(JSON.stringify(r) + '\n'))
    }
  })
  input.on('end', () => process.exit(0))
}

if (process.env.HAKIRCHIA_MCP === '1') serve()
