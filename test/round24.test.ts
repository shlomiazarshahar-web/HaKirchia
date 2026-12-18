// Round 3.3 "Claude מכיר את הספר": continuity bible (71), questions (72), Claude Desktop (MCP)
import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { mergeFields, linksToRelations, chaptersToRead, emptyContinuity, factsText, issueLine, knownText, mergeRead, normalizeContinuity, parseAsk, parseRead, pruneContinuity, readMessage, textSig, askBookText, type PageInfo } from '../src/shared/continuity'
import { docParas, chapterPlain } from '../src/shared/booktext'
import { createBook, addChapter, saveChapter, createMaterial } from '../src/main/project'
import { handle } from '../src/main/mcp'

const pages: PageInfo[] = [{ id: 'p1', kind: 'character', names: ['נועה', 'נועי'], fields: [{ label: 'גיל', value: '' }, { label: 'מראה', value: 'שיער קצר' }] }]

describe('continuity', () => {
  it('reads only new or changed chapters', () => {
    const c = emptyContinuity()
    const chs = [
      { id: 'a', paras: ['שלום'] },
      { id: 'b', paras: [''] }
    ]
    expect(chaptersToRead(c, chs)).toEqual(['a'])
    c.read.a = { sig: textSig(['שלום']), at: 1 }
    expect(chaptersToRead(c, chs)).toEqual([])
    expect(chaptersToRead(c, [{ id: 'a', paras: ['שלום!'] }])).toEqual(['a'])
  })

  it('merges a reading: facts to pages (by other names and prefixes), fills only empty fields, replaces old facts of the chapter', () => {
    const ans = parseRead(
      JSON.stringify({
        facts: [
          { subject: 'ולנועי', kind: 'character', text: 'בת 16', quote: 'בת שש עשרה', field: 'גיל', value: '16' },
          { subject: 'נועה', kind: 'character', text: 'שיער ארוך', quote: 'שיערה הארוך', field: 'מראה', value: 'שיער ארוך' },
          { subject: 'אליאב', kind: 'character', text: 'אח של נועה', quote: 'אחיה', field: '', value: '' }
        ],
        issues: [{ title: 'שיער', text: 'קצר מול ארוך', quote: 'שיערה הארוך', other_chapter: 0, other_quote: '' }]
      })
    )
    const old = { ...emptyContinuity(), facts: [{ id: 'x', subject: 'נועה', kind: 'character' as const, text: 'ישן', chapterId: 'c1', quote: '' }] }
    const { next, fills } = mergeRead(old, 'c1', 'sig', ans, pages, ['c1', 'c2'], 5)
    expect(fills).toEqual([{ pageId: 'p1', label: 'גיל', value: '16' }])
    expect(next.facts.map((f) => f.text)).toEqual(['בת 16', 'שיער ארוך', 'אח של נועה'])
    expect(next.facts[0]).toMatchObject({ pageId: 'p1', subject: 'נועה', field: 'גיל' })
    expect(next.facts[1].field).toBeUndefined()
    expect(next.facts[2].pageId).toBeUndefined()
    expect(next.issues).toHaveLength(1)
    expect(next.issues[0].b).toBeUndefined()
    expect(next.read.c1).toEqual({ sig: 'sig', at: 5 })
  })

  it('adds a field Claude names when the page has none, joining two values for it', () => {
    const ans = parseRead(
      JSON.stringify({
        facts: [
          { subject: 'נועה', kind: 'character', text: 'עיניים ירוקות', quote: 'q', field: 'צבע עיניים', value: 'ירוק' },
          { subject: 'נועה', kind: 'character', text: 'מנגנת', quote: 'q', field: 'כישורים', value: 'נגינה' },
          { subject: 'נועה', kind: 'character', text: 'שוחה', quote: 'q', field: 'כישורים', value: 'שחייה' },
          { subject: 'נועה', kind: 'character', text: 'שיער ארוך', quote: 'q', field: 'מראה', value: 'שיער ארוך' }
        ],
        issues: []
      })
    )
    const { next, fills } = mergeRead(emptyContinuity(), 'c1', 's', ans, pages, ['c1'])
    expect(fills).toEqual([
      { pageId: 'p1', label: 'צבע עיניים', value: 'ירוק', add: true },
      { pageId: 'p1', label: 'כישורים', value: 'נגינה; שחייה', add: true }
    ])
    expect(next.facts.map((f) => f.field)).toEqual(['צבע עיניים', 'כישורים', 'כישורים', undefined])
  })

  it('fills a page from facts: empty fields, new fields, never a written one', () => {
    const cur = [{ label: 'גיל', value: '' }, { label: 'מראה', value: 'שיער קצר' }]
    const { fields, changed } = mergeFields(cur, JSON.stringify({ fields: [{ label: 'גיל', value: '40' }, { label: 'מראה', value: 'x' }, { label: 'משפחה', value: 'אמא של רנגי' }, { label: '', value: 'y' }] }))
    expect(fields).toEqual([{ label: 'גיל', value: '40' }, { label: 'מראה', value: 'שיער קצר' }, { label: 'משפחה', value: 'אמא של רנגי' }])
    expect(changed).toEqual(['גיל', 'משפחה'])
    expect(cur[0].value).toBe('')
  })

  it('keeps dismissed contradictions, does not repeat one, and drops chapters that are gone', () => {
    const base = mergeRead(emptyContinuity(), 'c2', 's', parseRead(JSON.stringify({ facts: [], issues: [{ title: 'עיניים', text: 'ירוקות מול חומות', quote: 'חומות', other_chapter: 1, other_quote: 'ירוקות' }] })), pages, ['c1', 'c2']).next
    expect(base.issues[0].b).toEqual({ chapterId: 'c1', quote: 'ירוקות' })
    const dismissed = { ...base, issues: base.issues.map((x) => ({ ...x, status: 'dismissed' as const })) }
    const again = mergeRead(dismissed, 'c2', 's2', parseRead(JSON.stringify({ facts: [], issues: [{ title: 'עיניים', text: 'ירוקות מול חומות', quote: 'חומות', other_chapter: 1, other_quote: 'ירוקות' }] })), pages, ['c1', 'c2']).next
    expect(again.issues).toHaveLength(1)
    expect(issueLine(again.issues[0])).toBe('עיניים: ירוקות מול חומות')
    expect(pruneContinuity(again, ['c1']).issues).toHaveLength(0)
    expect(normalizeContinuity(JSON.parse(JSON.stringify(again)))).toEqual(again)
  })

  it('writes what is known and the prompt', () => {
    const c = mergeRead(emptyContinuity(), 'c1', 's', parseRead(JSON.stringify({ facts: [{ subject: 'נועה', kind: 'character', text: 'עיניים ירוקות', quote: 'עיניה הירוקות', field: '', value: '' }], issues: [] })), pages, ['c1', 'c2']).next
    expect(knownText(c, ['c1', 'c2'], 'c2')).toBe('נועה:\n  - עיניים ירוקות (פרק 1: "עיניה הירוקות")')
    expect(knownText(c, ['c1', 'c2'], 'c1')).toBe('')
    expect(factsText(c, ['c1', 'c2'], () => 'פתיחה')).toBe('נועה:\n- עיניים ירוקות (פרק 1 "פתיחה")')
    const msg = readMessage({ bookTitle: 'ספר', chapterTitles: ['פתיחה', 'המכתב'], chapterNo: 2, paras: ['היא מצאה מכתב.'], pages, known: '', dismissed: ['x'] })
    expect(msg).toContain('<פרק מספר="2" כותרת="המכתב">')
    expect(msg).toContain('גיל: (ריק)')
    expect(msg).toContain('- x')
  })

  it('reads answers to questions, even broken ones', () => {
    expect(parseAsk('{"answer":"בפרק 5","sources":[{"chapter":5,"quote":"מכתב"}]}')).toEqual({ answer: 'בפרק 5', sources: [{ chapter: 5, quote: 'מכתב' }] })
    expect(parseAsk('just text').answer).toBe('just text')
    const t = askBookText({ bookTitle: 'ס', chapters: [{ title: 'א', paras: ['x'] }], background: '', facts: 'f' })
    expect(t).toContain('<פרק מספר="1" כותרת="א">\nx\n</פרק>')
    expect(t).toContain('<ספר_המשכיות>\nf')
  })
})

describe('book text without the editor', () => {
  it('keeps emphasis and footnotes', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'heading', content: [{ type: 'text', text: 'כותרת' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'היא ' }, { type: 'text', text: 'ידעה', marks: [{ type: 'italic' }] }, { type: 'footnote', attrs: { text: 'הערה' } }] }
      ]
    }
    expect(docParas(doc).paras).toEqual(['כותרת', 'היא *ידעה[^1]*'])
    expect(chapterPlain(doc)).toBe('כותרת\nהיא *ידעה[^1]*\n\n[^1] הערה')
  })
})

describe('Claude Desktop connection (MCP)', () => {
  it('answers initialize, lists tools and reads the book', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hk-mcp-'))
    const book = await createBook(root, 'ספר בדיקה')
    const { chapter } = await addChapter(book.path, 'המכתב')
    await saveChapter(book.path, chapter.id, { type: 'doc', content: [{ type: 'heading', content: [{ type: 'text', text: 'המכתב' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'נועה מצאה מכתב בקופסה.' }] }] })
    await createMaterial(book.path, 'character', 'נועה')
    const ud = mkdtempSync(join(tmpdir(), 'hk-ud-'))
    writeFileSync(join(ud, 'settings.json'), JSON.stringify({ recent: [{ path: book.path, title: 'ספר בדיקה', lastOpened: 2 }] }))
    process.env.HAKIRCHIA_USERDATA = ud
    const init = (await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })) as { result: { protocolVersion: string } }
    expect(init.result.protocolVersion).toBe('2025-06-18')
    expect(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
    const list = (await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })) as { result: { tools: { name: string }[] } }
    expect(list.result.tools.map((t) => t.name)).toContain('read_chapter')
    const call = async (name: string, args: object) => ((await handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } })) as { result: { content: { text: string }[]; isError?: boolean } }).result
    expect((await call('list_chapters', {})).content[0].text).toContain('2. המכתב')
    expect((await call('read_chapter', { chapter: 2 })).content[0].text).toContain('נועה מצאה מכתב בקופסה.')
    expect((await call('read_chapter', { chapter: 'המכתב' })).content[0].text).toContain('נועה מצאה')
    expect((await call('search_book', { query: 'מכתב' })).content[0].text).toContain('פרק 2')
    expect((await call('read_background_page', { name: 'לנועה' })).content[0].text).toContain('נועה')
    expect((await call('read_chapter', { chapter: 9 })).isError).toBe(true)
  })
})

describe('ties between characters (round 3.3)', () => {
  const rel = (a: string, b: string, type = 'parent', label = 'סבתא') => JSON.stringify({ facts: [], issues: [], relations: [{ a, b, type, label, quote: 'x' }] })
  it('waits for both pages, adds once, never over an existing pair, never again after done', () => {
    let c = mergeRead(emptyContinuity(), 'c1', 's', parseRead(rel('סבתא רות', 'נועה')), pages, ['c1']).next
    expect(c.links).toHaveLength(1)
    // רות has no page yet: waits
    let r = linksToRelations(c, pages, [])
    expect(r.add).toEqual([])
    expect(r.done).toEqual([])
    const more = [...pages, { id: 'p2', kind: 'character' as const, names: ['סבתא רות', 'רות'], fields: [] }]
    r = linksToRelations(c, more, [])
    expect(r.add).toMatchObject([{ a: 'p2', b: 'p1', type: 'parent', label: 'סבתא' }])
    c = { ...c, links: c.links.map((l) => ({ ...l, done: true })) }
    // reading the chapter again does not bring the same tie back (the writer may have deleted it)
    c = mergeRead(c, 'c1', 's2', parseRead(rel('נועה', 'סבתא רות')), more, ['c1']).next
    expect(linksToRelations(c, more, []).add).toEqual([])
    // a pair the writer already linked is left alone
    const c2 = mergeRead(emptyContinuity(), 'c1', 's', parseRead(rel('רות', 'נועה', 'friend', '')), more, ['c1']).next
    const r2 = linksToRelations(c2, more, [{ id: 'r', a: 'p1', b: 'p2', type: 'love', label: '', note: '' }])
    expect(r2.add).toEqual([])
    expect(r2.done).toHaveLength(1)
  })
  it('an older bible without ties is read again once', () => {
    expect(normalizeContinuity({ read: { c1: { sig: 'x', at: 1 } }, facts: [], issues: [] }).read).toEqual({})
    expect(normalizeContinuity({ read: { c1: { sig: 'x', at: 1 } }, facts: [], issues: [], links: [] }).read).toHaveProperty('c1')
  })
})

describe('v3.5: ties reach the relationship map', async () => {
  const { pageForPerson, waitingLinks } = await import('../src/shared/continuity')
  const chars = [
    { id: 'n', kind: 'character' as const, names: ['נועה לוי'] },
    { id: 'd', kind: 'character' as const, names: ['דני'] },
    { id: 'r', kind: 'character' as const, names: ['רות כהן'] },
    { id: 'r2', kind: 'character' as const, names: ['רות שמיר'] }
  ]
  it('matches a short name to a full one and back, only when one page fits', () => {
    expect(pageForPerson(chars, 'נועה')?.id).toBe('n')
    expect(pageForPerson(chars, 'דני לוי')?.id).toBe('d')
    expect(pageForPerson(chars, 'רות')).toBeNull()
    expect(pageForPerson(chars, 'רות כהן')?.id).toBe('r')
    expect(pageForPerson(chars, 'אבא')).toBeNull()
  })
  it('adds ties with short names, and lists the ones still waiting', () => {
    const rel = (a: string, b: string) => JSON.stringify({ facts: [], issues: [], relations: [{ a, b, type: 'sibling', label: '', quote: 'x' }] })
    let c = mergeRead(emptyContinuity(), 'c1', 's', parseRead(rel('נועה', 'דני')), [], ['c1']).next
    c = mergeRead(c, 'c2', 's', parseRead(rel('נועה', 'אבא')), [], ['c1', 'c2']).next
    const r = linksToRelations(c, chars, [])
    expect(r.add).toMatchObject([{ a: 'n', b: 'd', type: 'sibling' }])
    const w = waitingLinks(c, chars)
    expect(w.map((x) => x.missing)).toEqual([['אבא']])
  })
  it('asks Claude for the ties in the closing line', () => {
    expect(readMessage({ bookTitle: 'ס', chapterTitles: ['א'], chapterNo: 1, paras: ['x'], pages: [], known: '', dismissed: [] })).toContain('הקשרים בין הדמויות')
  })
})

describe('v3.5: every fact goes in by itself', async () => {
  const { pagesToCreate } = await import('../src/shared/continuity')
  it('makes pages for subjects without a page and for people in ties, once each', () => {
    const ans = JSON.stringify({
      facts: [
        { subject: 'נועה', kind: 'character', text: 'בת 12', quote: 'x', field: '', value: '' },
        { subject: 'מגדל הצל', kind: 'place', text: 'בצפון', quote: 'x', field: '', value: '' },
        { subject: 'מגדל הצל', kind: 'place', text: 'גבוה', quote: 'x', field: '', value: '' },
        { subject: 'הגשם', kind: 'other', text: 'יורד', quote: 'x', field: '', value: '' }
      ],
      issues: [],
      relations: [{ a: 'אבא', b: 'נועה לוי', type: 'parent', label: '', quote: 'x' }]
    })
    const c = mergeRead(emptyContinuity(), 'c1', 's', parseRead(ans), [], ['c1']).next
    const pages = [{ id: 'n', kind: 'character' as const, names: ['נועה לוי'] }]
    expect(pagesToCreate(c, pages)).toEqual([
      { name: 'מגדל הצל', kind: 'place' },
      { name: 'אבא', kind: 'character' }
    ])
  })
})

describe('v3.5: loose facts join their page', async () => {
  const { linkLooseFacts } = await import('../src/shared/continuity')
  it('by a short name, by kind', () => {
    const c = { ...emptyContinuity(), facts: [{ id: 'f', subject: 'נועה', kind: 'character' as const, text: 'בת 12', chapterId: 'c1', quote: '' }] }
    const out = linkLooseFacts(c, [{ id: 'n', kind: 'character', names: ['נועה לוי'] }])
    expect(out.facts[0].pageId).toBe('n')
    expect(linkLooseFacts(c, [{ id: 'p', kind: 'place', names: ['נועה'] }])).toBe(c)
  })
})
