// Round 3.3 "Claude מכיר את הספר":
//   feature 71, the continuity bible: Claude reads each chapter once, writes down what it says about the
//   characters, places and world (age, looks, who knows what and from when), fills the background pages'
//   EMPTY fields, and flags contradictions with what earlier chapters (or the pages) said.
//   feature 72, questions about the book: Claude gets the whole book and answers with quotes that jump.
// Pure logic: the prompts, the answer shapes, and merging a chapter's answer into what is stored.
//
// On disk: <book>/ספר המשכיות.json (written by the main process, read also by the Claude Desktop connection).

import { getLocale } from './i18n'
import { foldText, type ChatTurn } from './review'
import { pageForName, RELATION_TYPES, type PageName, type MaterialKind, type Relation, type RelationType } from './background'

export const CONTINUITY_FILE = 'ספר המשכיות.json'

export type FactKind = MaterialKind | 'other'

/** One thing the book says about someone or something */
export interface Fact {
  id: string
  /** Who or what it is about, as Claude named it */
  subject: string
  kind: FactKind
  /** The background page it belongs to (by its names), when there is one */
  pageId?: string
  /** The fact, short ("עיניים ירוקות") */
  text: string
  chapterId: string
  /** Exact words from the chapter, to jump to */
  quote: string
  /** Claude put it into this empty field of the page */
  field?: string
}

export interface IssuePlace {
  /** '' = the background page (what the writer wrote there) */
  chapterId: string
  quote: string
}

/** A contradiction Claude found */
export interface Issue {
  id: string
  title: string
  text: string
  a: IssuePlace
  b?: IssuePlace
  status: 'open' | 'dismissed' | 'fixed'
  at: number
}

/** A tie between two characters that Claude read in a chapter (round 3.3, שלומי): it goes to the relationship map */
export interface Link {
  id: string
  /** The two characters by name, as Claude wrote them; for parent/love/mentor a is the parent, the one who loves, the teacher */
  a: string
  b: string
  type: RelationType
  /** Short words for it when the kind alone does not say it ("דודה") */
  label: string
  chapterId: string
  quote: string
  /** Already on the map (or was, and the writer may have deleted it): never added again */
  done?: boolean
}

export interface Continuity {
  /** Each chapter read, with a fingerprint of its text then (changed text = read again) */
  read: Record<string, { sig: string; at: number }>
  facts: Fact[]
  issues: Issue[]
  links: Link[]
}

export const emptyContinuity = (): Continuity => ({ read: {}, facts: [], issues: [], links: [] })

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const KINDS: FactKind[] = ['character', 'place', 'world', 'research', 'other']

export function normalizeContinuity(raw: unknown): Continuity {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Continuity, unknown>>
  const read: Continuity['read'] = {}
  if (r.read && typeof r.read === 'object')
    for (const [id, v] of Object.entries(r.read as Record<string, { sig?: unknown; at?: unknown }>)) if (v && typeof v.sig === 'string') read[id] = { sig: v.sig, at: typeof v.at === 'number' ? v.at : 0 }
  const facts: Fact[] = (Array.isArray(r.facts) ? r.facts : [])
    .filter((f: Partial<Fact>) => f && typeof f.id === 'string' && typeof f.text === 'string' && typeof f.chapterId === 'string')
    .map((f: Partial<Fact>) => ({
      id: f.id!,
      subject: str(f.subject),
      kind: KINDS.includes(f.kind as FactKind) ? (f.kind as FactKind) : 'other',
      ...(f.pageId ? { pageId: str(f.pageId) } : {}),
      text: f.text!,
      chapterId: f.chapterId!,
      quote: str(f.quote),
      ...(f.field ? { field: str(f.field) } : {})
    }))
  const place = (p: unknown): IssuePlace | undefined => (p && typeof p === 'object' ? { chapterId: str((p as IssuePlace).chapterId), quote: str((p as IssuePlace).quote) } : undefined)
  const issues: Issue[] = (Array.isArray(r.issues) ? r.issues : [])
    .filter((x: Partial<Issue>) => x && typeof x.id === 'string' && place(x.a))
    .map((x: Partial<Issue>) => ({
      id: x.id!,
      title: str(x.title),
      text: str(x.text),
      a: place(x.a)!,
      ...(place(x.b) ? { b: place(x.b) } : {}),
      status: x.status === 'dismissed' || x.status === 'fixed' ? x.status : 'open',
      at: typeof x.at === 'number' ? x.at : 0
    }))
  const links: Link[] = (Array.isArray(r.links) ? r.links : [])
    .filter((x: Partial<Link>) => x && typeof x.id === 'string' && typeof x.a === 'string' && typeof x.b === 'string')
    .map((x: Partial<Link>) => ({
      id: x.id!,
      a: x.a!,
      b: x.b!,
      type: RELATION_TYPES.includes(x.type as RelationType) ? (x.type as RelationType) : 'other',
      label: str(x.label),
      chapterId: str(x.chapterId),
      quote: str(x.quote),
      ...(x.done ? { done: true } : {})
    }))
  // a bible from before ties were read (early 3.3 test builds) has every chapter read again once, for the ties
  return { read: Array.isArray(r.links) ? read : {}, facts, issues, links }
}

/** A short fingerprint of a chapter's text: changed text means the chapter is read again */
export function textSig(paras: string[]): string {
  let h = 2166136261
  const s = paras.join('\n')
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `${s.length}:${(h >>> 0).toString(36)}`
}

/** Chapters to read in the next update: new ones and those whose text changed (and not empty) */
export function chaptersToRead(c: Continuity, chapters: { id: string; paras: string[] }[]): string[] {
  return chapters.filter((ch) => ch.paras.join('').trim() && c.read[ch.id]?.sig !== textSig(ch.paras)).map((ch) => ch.id)
}

// ---------------------------------------------------------------------------
// Reading one chapter (feature 71)
// ---------------------------------------------------------------------------

/** A background page as Claude sees it while reading: its names and fields (empty ones may be filled) */
export interface PageInfo {
  id: string
  kind: MaterialKind
  names: string[]
  fields: { label: string; value: string }[]
}

export interface ReadRequest {
  bookTitle: string
  /** All the chapters, numbered in order, for "פרק 3" in the answers */
  chapterTitles: string[]
  /** The chapter being read (1-based) */
  chapterNo: number
  paras: string[]
  notes?: string[]
  pages: PageInfo[]
  /** What earlier readings found in the other chapters */
  known: string
  /** Contradictions the writer said are fine */
  dismissed: string[]
}

const LANG_NOTE: Record<string, string> = {
  en: '\nכתוב את השדות title ו-text של הסתירות באנגלית. העובדות עצמן נכתבות בשפת הספר.',
  ru: '\nכתוב את השדות title ו-text של הסתירות ברוסית. העובדות עצמן נכתבות בשפת הספר.'
}

export function readSystem(): string {
  return `אתה עובד בתוך "הכריכייה", מעבד תמלילים לכתיבת ספרים, ומנהל עבור הכותב "ספר המשכיות": רשימה של כל מה שהספר קובע על הדמויות, המקומות והעולם.
בכל פעם אתה מקבל פרק אחד, את דפי הרקע שהכותב כתב, ואת מה שכבר נרשם מהפרקים האחרים.
1. עובדות (facts): כתוב כל דבר קבוע או חשוב שהפרק קובע על דמות, מקום או חלק בעולם: גיל, מראה, משפחה, עיסוק, איפה גרים, תכונות, יכולות, חוקים של הקסם, ובמיוחד מי יודע מה ומאיזה רגע ("נועה יודעת על המכתב"). עובדה קצרה, בשפת הספר, בלי פרשנות. לא עלילה רגעית ("נועה הלכה למטבח") אלא מה שחשוב לזכור לפרקים הבאים. subject הוא השם של הדמות או המקום כמו שהוא מופיע בדפי הרקע (אם יש דף), אחרת כמו בטקסט. kind: character, place, world או other.
2. שדות בדף הרקע: לדמות, מקום או דף עולם שיש להם דף, מלא את הדף בעצמך. אם העובדה עונה על שדה ריק שכבר קיים בדף (value ריק), כתוב בשדה field את שם השדה בדיוק כמו בדף, ובשדה value את מה שייכתב בו. אם זו תכונה קבועה וחשובה שאין לה שדה בדף (למשל צבע עיניים, משפחה, עיסוק, יכולות, מקום מגורים), בחר בעצמך שם שדה קצר וברור (מילה או שתיים) ו-Claude יוסיף אותו לדף; העדף שם של שדה קיים על פני שם חדש דומה. value קצר, כמו שכותבים בכרטיס דמות. לעולם אל תכתוב לשדה שכבר כתוב בו משהו. עובדה רגעית, או עובדה על מי שאין לו דף, נשארת עם field ו-value ריקים.
3. קשרים בין דמויות (relations): כל קשר קבוע שהפרק קובע בין שתי דמויות: הורה וילד (parent), בני זוג (spouse), אחים (sibling), אהבה (love), חברות (friend), איבה (enemy), מורה ותלמיד (mentor), או קשר אחר (other, למשל דודה, סבא, שותפים, בוס). a ו-b הם שמות של דמויות: לדמות שיש לה דף, השם הראשי שלה בדיוק כמו בדפי הרקע; אחרת השם שבו הטקסט קורא לה (גם כינוי כמו "אבא" או "הזקן"), לא תיאור כמו "אבא של נועה". כתוב גם קשרים שכבר נרשמו בפרקים אחרים אם הפרק הזה מזכיר אותם. ב-parent ‏a הוא ההורה (גם סבא או דודה כש-label אומר את זה), ב-love ‏a הוא מי שאוהב, ב-mentor ‏a הוא המורה. label: מילה או שתיים כשהסוג לבד לא אומר את זה ("סבתא", "דוד", "שותפים"), אחרת ריק. רק קשרים שהטקסט אומר במפורש, לא השערות.
4. סתירות (issues): רק סתירות ממשיות בין הפרק הזה לבין מה שנרשם מפרקים אחרים או מה שכתוב בדפי הרקע: צבע עיניים שהשתנה, גיל שלא מסתדר, דמות שיודעת משהו שעוד לא יכלה לדעת, מת שחוזר, מקום שזז. לא עניין של סגנון ולא השערות. other_chapter הוא מספר הפרק שבו נאמר הדבר הסותר, או 0 אם זה כתוב בדף הרקע. אל תעלה שוב סתירה מהרשימה שהכותב אמר שהיא בסדר.
כל quote חייב להיות העתקה מדויקת של מילים רצופות מהטקסט (מהפרק הזה, ובסתירות other_quote מהמקום האחר כפי שנרשם), כדי שהתוכנה תמצא אותו.
הדגשות מסומנות *כך* ו**כך**, והערות שוליים [^1]: הסימנים לא חלק מהטקסט ולא מצטטים אותם.${LANG_NOTE[getLocale()] ?? ''}`
}

const esc = (s: string) => s.replace(/"/g, '״')

export function pagesText(pages: PageInfo[]): string {
  if (!pages.length) return '(אין עדיין דפי רקע)'
  const KIND_HE: Record<MaterialKind, string> = { character: 'דמות', place: 'מקום', world: 'עולם', research: 'מחקר' }
  return pages
    .map((p) => {
      const head = `${KIND_HE[p.kind]}: ${p.names[0]}${p.names.length > 1 ? ` (נקרא גם: ${p.names.slice(1).join(', ')})` : ''}`
      const fields = p.fields.map((f) => `  ${f.label}: ${f.value.trim() ? f.value.trim() : '(ריק)'}`)
      return [head, ...fields].join('\n')
    })
    .join('\n')
}

export function readMessage(req: ReadRequest): string {
  const list = req.chapterTitles.map((t, i) => `${i + 1}. ${t}`).join('\n')
  const notes = req.notes?.length ? `\n<הערות_שוליים>\n${req.notes.map((t, i) => `[^${i + 1}] ${t}`).join('\n')}\n</הערות_שוליים>` : ''
  return `הספר: "${req.bookTitle}". הפרקים:
${list}

<דפי_רקע>
${pagesText(req.pages)}
</דפי_רקע>

<מה_שכבר_נרשם>
${req.known.trim() || '(עוד לא נרשם כלום)'}
</מה_שכבר_נרשם>
${req.dismissed.length ? `\nסתירות שהכותב אמר שהן בסדר (לא להעלות שוב):\n${req.dismissed.map((d) => `- ${d}`).join('\n')}\n` : ''}
<פרק מספר="${req.chapterNo}" כותרת="${esc(req.chapterTitles[req.chapterNo - 1] ?? '')}">
${req.paras.join('\n')}
</פרק>${notes}

קרא את פרק ${req.chapterNo} ורשום את העובדות, השדות הריקים שאפשר למלא, הקשרים בין הדמויות, והסתירות.`
}

export const READ_SCHEMA = {
  type: 'object',
  properties: {
    facts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          subject: { type: 'string' },
          kind: { type: 'string', enum: ['character', 'place', 'world', 'other'] },
          text: { type: 'string' },
          quote: { type: 'string' },
          field: { type: 'string' },
          value: { type: 'string' }
        },
        required: ['subject', 'kind', 'text', 'quote', 'field', 'value'],
        additionalProperties: false
      }
    },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          text: { type: 'string' },
          quote: { type: 'string' },
          other_chapter: { type: 'integer' },
          other_quote: { type: 'string' }
        },
        required: ['title', 'text', 'quote', 'other_chapter', 'other_quote'],
        additionalProperties: false
      }
    },
    relations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          a: { type: 'string' },
          b: { type: 'string' },
          type: { type: 'string', enum: [...RELATION_TYPES] },
          label: { type: 'string' },
          quote: { type: 'string' }
        },
        required: ['a', 'b', 'type', 'label', 'quote'],
        additionalProperties: false
      }
    }
  },
  required: ['facts', 'issues', 'relations'],
  additionalProperties: false
} as const

export interface ReadAnswer {
  facts: { subject: string; kind: FactKind; text: string; quote: string; field: string; value: string }[]
  issues: { title: string; text: string; quote: string; other_chapter: number; other_quote: string }[]
  relations: { a: string; b: string; type: RelationType; label: string; quote: string }[]
}

export function parseRead(json: string): ReadAnswer {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    const m = json.match(/\{[\s\S]*\}/)
    raw = m ? JSON.parse(m[0]) : {}
  }
  const r = (raw ?? {}) as Partial<ReadAnswer>
  return {
    facts: (Array.isArray(r.facts) ? r.facts : [])
      .filter((f) => f && typeof f.text === 'string' && f.text.trim())
      .map((f) => ({ subject: str(f.subject).trim(), kind: KINDS.includes(f.kind) ? f.kind : 'other', text: f.text.trim(), quote: str(f.quote).trim(), field: str(f.field).trim(), value: str(f.value).trim() })),
    issues: (Array.isArray(r.issues) ? r.issues : [])
      .filter((x) => x && typeof x.title === 'string')
      .map((x) => ({ title: x.title.trim(), text: str(x.text).trim(), quote: str(x.quote).trim(), other_chapter: typeof x.other_chapter === 'number' ? x.other_chapter : 0, other_quote: str(x.other_quote).trim() })),
    relations: (Array.isArray(r.relations) ? r.relations : [])
      .filter((x) => x && str(x.a).trim() && str(x.b).trim())
      .map((x) => ({ a: str(x.a).trim(), b: str(x.b).trim(), type: RELATION_TYPES.includes(x.type) ? x.type : 'other', label: str(x.label).trim(), quote: str(x.quote).trim() }))
  }
}

/** What the other chapters said, as lines for Claude ("נועה: עיניים ירוקות (פרק 1: "עיניה הירוקות")") */
export function knownText(c: Continuity, chapterIds: string[], skip: string): string {
  const no = new Map(chapterIds.map((id, i) => [id, i + 1]))
  const by = new Map<string, string[]>()
  for (const f of c.facts) {
    if (f.chapterId === skip || !no.has(f.chapterId)) continue
    const k = f.subject || '?'
    if (!by.has(k)) by.set(k, [])
    by.get(k)!.push(`  - ${f.text} (פרק ${no.get(f.chapterId)}${f.quote ? `: "${f.quote}"` : ''})`)
  }
  return [...by.entries()].map(([k, lines]) => `${k}:\n${lines.join('\n')}`).join('\n')
}

/** A contradiction as one line, for "the writer said this is fine" */
export const issueLine = (x: Pick<Issue, 'title' | 'text'>): string => `${x.title}${x.text ? `: ${x.text}` : ''}`

/** A field to fill on a page: the page, the field's label, and what to write. add: a new field Claude named */
export interface FieldFill {
  pageId: string
  label: string
  value: string
  add?: boolean
}

let n = 0
const newId = (): string => `${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`

/**
 * Puts one chapter's reading into the stored continuity: its old facts and its open contradictions are
 * replaced; fields to fill are returned (only fields that are empty on the page now, each once).
 */
export function mergeRead(c: Continuity, chapterId: string, sig: string, ans: ReadAnswer, pages: PageInfo[], chapterIds: string[], at = Date.now()): { next: Continuity; fills: FieldFill[] } {
  const names: PageName[] = pages.map((p) => ({ id: p.id, kind: p.kind, names: p.names }))
  const facts: Fact[] = c.facts.filter((f) => f.chapterId !== chapterId)
  const fills: FieldFill[] = []
  const filled = new Set<string>()
  for (const f of ans.facts) {
    const page = f.subject ? pageForName(names, f.subject) : null
    const info = page ? pages.find((p) => p.id === page.id) : undefined
    let field: string | undefined
    if (info && f.field && f.value) {
      const label = f.field.trim()
      const target = info.fields.find((x) => x.label.trim() === label)
      const key = `${info.id}|${label}`
      if (target && !target.value.trim() && !filled.has(key)) {
        filled.add(key)
        fills.push({ pageId: info.id, label: target.label, value: f.value })
        field = target.label
      } else if (!target && label.length <= 40) {
        // round 3.3 (שלומי): Claude names a new field and adds it; a second value for it in the same chapter joins it
        const prev = fills.find((x) => x.pageId === info.id && x.label === label)
        if (prev) {
          if (prev.add && !prev.value.includes(f.value)) prev.value = `${prev.value}; ${f.value}`
        } else fills.push({ pageId: info.id, label, value: f.value, add: true })
        field = label
      }
    }
    facts.push({ id: newId(), subject: page ? (info?.names[0] ?? f.subject) : f.subject, kind: page ? page.kind : f.kind, ...(page ? { pageId: page.id } : {}), text: f.text, chapterId, quote: f.quote, ...(field ? { field } : {}) })
  }
  // contradictions that involve this chapter are found again (or not) by this reading
  const keep = c.issues.filter((x) => x.status === 'dismissed' || (x.a.chapterId !== chapterId && x.b?.chapterId !== chapterId))
  const seen = new Set(keep.map((x) => foldText(issueLine(x)).text))
  const issues: Issue[] = [...keep]
  for (const x of ans.issues) {
    const key = foldText(issueLine(x)).text
    if (seen.has(key)) continue
    seen.add(key)
    const other = x.other_chapter >= 1 && x.other_chapter <= chapterIds.length ? chapterIds[x.other_chapter - 1] : ''
    issues.push({ id: newId(), title: x.title, text: x.text, a: { chapterId, quote: x.quote }, ...(x.other_quote || other ? { b: { chapterId: other, quote: x.other_quote } } : {}), status: 'open', at })
  }
  // ties between characters: this chapter's are read again; one already put on the map is never repeated
  const links: Link[] = c.links.filter((l) => l.done || l.chapterId !== chapterId)
  const have = new Set(links.map(linkKey))
  for (const x of ans.relations) {
    const l: Link = { id: newId(), a: x.a, b: x.b, type: x.type, label: x.label, chapterId, quote: x.quote }
    if (foldText(l.a).text === foldText(l.b).text || have.has(linkKey(l))) continue
    have.add(linkKey(l))
    links.push(l)
  }
  return { next: { read: { ...c.read, [chapterId]: { sig, at } }, facts, issues, links }, fills }
}

/** The same two people (either way round) */
const pairKey = (a: string, b: string): string => [a, b].sort().join('|')
const linkKey = (l: Pick<Link, 'a' | 'b'>): string => pairKey(foldText(l.a).text, foldText(l.b).text)

/**
 * The ties Claude read that can go on the relationship map now: both people have a character page, and
 * the map has nothing between them yet. Returns the new relations and the links used (marked done).
 * A tie whose pair already has a relation on the map is marked done too (the writer's own one wins).
 */
/**
 * v3.5 (שלומי: ties were not added): the character page a name in a tie means. First the exact match
 * (names, other names, prefixes); then a full name against a short one ("נועה לוי" and the page
 * "נועה", or the page "נועה לוי" and "נועה"), only when one page alone fits.
 */
export function pageForPerson(chars: PageName[], text: string): PageName | null {
  const exact = pageForName(chars, text)
  if (exact) return exact
  const words = (s: string) => s.replace(/[\u0591-\u05C7]/g, '').replace(/[״"׳'.,:;!?()]/g, ' ').toLowerCase().split(/\s+/).filter(Boolean)
  const t = words(text)
  if (!t.length || t.length > 6) return null
  const fits = chars.filter((p) =>
    p.names.some((n) => {
      const w = words(n)
      if (!w.length) return false
      const inT = w.every((x) => t.includes(x))
      const tInW = t.every((x) => w.includes(x))
      return inT || tInW
    })
  )
  return fits.length === 1 ? fits[0] : null
}

/** v3.5: ties that wait because a person has no character page yet, with the names that are missing */
export function waitingLinks(c: Continuity, pages: PageName[]): { link: Link; missing: string[] }[] {
  const chars = pages.filter((p) => p.kind === 'character')
  return c.links
    .filter((l) => !l.done)
    .map((link) => ({ link, missing: [link.a, link.b].filter((n) => !pageForPerson(chars, n)) }))
    .filter((x) => x.missing.length > 0)
}

/** v3.5: facts read before their page existed (or under another form of its name) join the page */
export function linkLooseFacts(c: Continuity, pages: PageName[]): Continuity {
  const ids = new Set(pages.map((p) => p.id))
  let changed = false
  const facts = c.facts.map((f) => {
    if ((f.pageId && ids.has(f.pageId)) || !f.subject || f.kind === 'other' || f.kind === 'research') return f
    const same = pages.filter((p) => p.kind === f.kind)
    const page = f.kind === 'character' ? pageForPerson(same, f.subject) : pageForName(same, f.subject)
    if (!page) return f
    changed = true
    return { ...f, pageId: page.id }
  })
  return changed ? { ...c, facts } : c
}

/**
 * v3.5 (שלומי: "add every fact automatically"): the pages to make after a reading: every character,
 * place or world subject with facts and no page, and every person in a tie with no character page.
 */
export function pagesToCreate(c: Continuity, pages: PageName[]): { name: string; kind: 'character' | 'place' | 'world' }[] {
  const out: { name: string; kind: 'character' | 'place' | 'world' }[] = []
  const seen = new Set<string>()
  const add = (name: string, kind: 'character' | 'place' | 'world') => {
    const n = name.trim()
    const key = foldText(n).text
    if (!n || n.length > 60 || seen.has(key)) return
    const same = pages.filter((p) => p.kind === kind)
    if (kind === 'character' ? pageForPerson(same, n) : pageForName(same, n)) return
    seen.add(key)
    out.push({ name: n, kind })
  }
  const ids = new Set(pages.map((p) => p.id))
  for (const f of c.facts) {
    if (f.pageId && ids.has(f.pageId)) continue
    if (f.kind === 'character' || f.kind === 'place' || f.kind === 'world') add(f.subject, f.kind)
  }
  for (const w of waitingLinks(c, pages)) for (const n of w.missing) add(n, 'character')
  return out
}

export function linksToRelations(c: Continuity, pages: PageName[], existing: Relation[]): { add: Relation[]; done: string[] } {
  const chars = pages.filter((p) => p.kind === 'character')
  const taken = new Set(existing.map((r) => pairKey(r.a, r.b)))
  const add: Relation[] = []
  const done: string[] = []
  for (const l of c.links) {
    if (l.done) continue
    const a = pageForPerson(chars, l.a)
    const b = pageForPerson(chars, l.b)
    if (!a || !b) continue // waits until both have a page
    done.push(l.id)
    if (a.id === b.id || taken.has(pairKey(a.id, b.id))) continue
    taken.add(pairKey(a.id, b.id))
    add.push({ id: newId(), a: a.id, b: b.id, type: l.type, label: l.label, note: '' })
  }
  return { add, done }
}

/** Facts of chapters that are no longer in the book are dropped */
export function pruneContinuity(c: Continuity, chapterIds: string[]): Continuity {
  const ids = new Set(chapterIds)
  return {
    read: Object.fromEntries(Object.entries(c.read).filter(([id]) => ids.has(id))),
    facts: c.facts.filter((f) => ids.has(f.chapterId)),
    issues: c.issues.filter((x) => ids.has(x.a.chapterId)),
    // links already put on the map stay, so a relation the writer deleted is not added again
    links: c.links.filter((l) => l.done || ids.has(l.chapterId))
  }
}

/** The book's facts as text, for the review's background and for Claude Desktop */
export function factsText(c: Continuity, chapterIds: string[], chapterTitle: (id: string) => string = () => ''): string {
  const no = new Map(chapterIds.map((id, i) => [id, i + 1]))
  const by = new Map<string, string[]>()
  for (const f of [...c.facts].sort((a, b) => (no.get(a.chapterId) ?? 0) - (no.get(b.chapterId) ?? 0))) {
    if (!no.has(f.chapterId)) continue
    const k = f.subject || '?'
    if (!by.has(k)) by.set(k, [])
    const t = chapterTitle(f.chapterId)
    by.get(k)!.push(`- ${f.text} (פרק ${no.get(f.chapterId)}${t ? ` "${t}"` : ''})`)
  }
  return [...by.entries()].map(([k, lines]) => `${k}:\n${lines.join('\n')}`).join('\n\n')
}

// ---------------------------------------------------------------------------
// Questions about the book (feature 72)
// ---------------------------------------------------------------------------

export interface AskRequest {
  bookTitle: string
  chapters: { title: string; paras: string[]; notes?: string[] }[]
  /** Background pages and glossary as text (may be empty) */
  background: string
  /** The continuity facts as text (may be empty) */
  facts: string
  /** The talk so far (question / answer as text) */
  chat: ChatTurn[]
  question: string
}

const ASK_LANG: Record<string, string> = { en: '\nענה באנגלית.', ru: '\nענה ברוסית.' }

export function askSystem(): string {
  return `אתה עובד בתוך "הכריכייה", מעבד תמלילים לכתיבת ספרים. הכותב שואל שאלות על הספר שלו, ואתה עונה לפי הטקסט של הספר (ולפי חומרי הרקע כשהם עוזרים).
ענה בקצרה ולעניין, בשדה answer, בטקסט רגיל: בלי כוכביות, כותרות או סימני עיצוב (אפשר שורה ריקה בין פסקאות). אם התשובה לא מופיעה בספר, אמור זאת בפשטות ואל תמציא.
בשדה sources שים את המקומות בספר שעליהם התשובה נשענת (עד 6): chapter הוא מספר הפרק, ו-quote הוא העתקה מדויקת של מילים רצופות מהפרק (משפט או חלק ממשפט), כדי שהתוכנה תקפוץ אליו. בלי סימני הדגשה (*) ובלי סימני הערות שוליים.${ASK_LANG[getLocale()] ?? ''}`
}

/** The book, sent first in every question (the same each time, so Claude's cache can keep it) */
export function askBookText(req: Omit<AskRequest, 'chat' | 'question'>): string {
  const ch = req.chapters
    .map((c, i) => {
      const notes = c.notes?.length ? `\n<הערות_שוליים>\n${c.notes.map((t, j) => `[^${j + 1}] ${t}`).join('\n')}\n</הערות_שוליים>` : ''
      return `<פרק מספר="${i + 1}" כותרת="${esc(c.title)}">\n${c.paras.join('\n')}\n</פרק>${notes}`
    })
    .join('\n\n')
  const bg = req.background.trim() ? `\n\n<חומרי_רקע>\n${req.background.trim()}\n</חומרי_רקע>` : ''
  const facts = req.facts.trim() ? `\n\n<ספר_המשכיות>\n${req.facts.trim()}\n</ספר_המשכיות>` : ''
  return `הספר: "${req.bookTitle}"\n\n${ch}${bg}${facts}`
}

export const ASK_SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    sources: {
      type: 'array',
      items: { type: 'object', properties: { chapter: { type: 'integer' }, quote: { type: 'string' } }, required: ['chapter', 'quote'], additionalProperties: false }
    }
  },
  required: ['answer', 'sources'],
  additionalProperties: false
} as const

export interface AskAnswer {
  answer: string
  sources: { chapter: number; quote: string }[]
}

export function parseAsk(json: string): AskAnswer {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    const m = json.match(/\{[\s\S]*\}/)
    try {
      raw = m ? JSON.parse(m[0]) : { answer: json }
    } catch {
      raw = { answer: json }
    }
  }
  const r = (raw ?? {}) as Partial<AskAnswer>
  return {
    answer: str(r.answer).trim(),
    sources: (Array.isArray(r.sources) ? r.sources : []).filter((s) => s && typeof s.chapter === 'number').map((s) => ({ chapter: s.chapter, quote: str(s.quote).trim() }))
  }
}

/** An earlier answer as text, for the talk sent with the next question */
export function answerAsText(a: AskAnswer): string {
  const src = a.sources.map((s) => `(פרק ${s.chapter}: "${s.quote}")`).join(' ')
  return src ? `${a.answer}\n${src}` : a.answer
}

// ---------------------------------------------------------------------------
// Filling a page from facts gathered before it existed (round 3.3 fix, שלומי)
// ---------------------------------------------------------------------------

export interface FieldsRequest {
  names: string[]
  kind: MaterialKind
  /** The page's fields now (empty ones may be filled) */
  fields: { label: string; value: string }[]
  facts: string[]
}

export function fieldsSystem(): string {
  return `אתה עובד בתוך "הכריכייה", מעבד תמלילים לכתיבת ספרים. אתה ממלא דף רקע (כרטיס של דמות, מקום או חלק בעולם) לפי עובדות שנאספו מהספר.
החזר בשדה fields רשימה של שדות: label הוא שם השדה ו-value הוא מה שייכתב בו, קצר כמו בכרטיס דמות. מלא שדות ריקים שכבר קיימים בדף (label בדיוק כמו בדף), והוסף שדות חדשים עם שמות קצרים שאתה בוחר (מילה או שתיים, למשל "משפחה", "עיסוק", "צבע עיניים") לתכונות קבועות וחשובות. העדף שדה קיים על פני שם חדש דומה. לעולם אל תחזיר שדה שכבר כתוב בו משהו. עובדות רגעיות מהעלילה לא נכנסות לשדות. כתוב בשפת הספר.`
}

export function fieldsMessage(req: FieldsRequest): string {
  const KIND_HE: Record<MaterialKind, string> = { character: 'דמות', place: 'מקום', world: 'עולם', research: 'מחקר' }
  const fields = req.fields.map((f) => `  ${f.label}: ${f.value.trim() || '(ריק)'}`).join('\n')
  return `${KIND_HE[req.kind]}: ${req.names[0]}${req.names.length > 1 ? ` (נקרא גם: ${req.names.slice(1).join(', ')})` : ''}
השדות בדף עכשיו:
${fields || '  (אין שדות)'}

העובדות מהספר:
${req.facts.map((f) => `- ${f}`).join('\n')}`
}

export const FIELDS_SCHEMA = {
  type: 'object',
  properties: { fields: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, value: { type: 'string' } }, required: ['label', 'value'], additionalProperties: false } } },
  required: ['fields'],
  additionalProperties: false
} as const

/** The page's fields with Claude's answer merged in: empty ones filled, new ones added, written ones kept */
export function mergeFields(current: { label: string; value: string }[], json: string): { fields: { label: string; value: string }[]; changed: string[] } {
  let raw: { fields?: { label?: unknown; value?: unknown }[] } = {}
  try {
    raw = JSON.parse(json)
  } catch {
    const m = json.match(/\{[\s\S]*\}/)
    try {
      raw = m ? JSON.parse(m[0]) : {}
    } catch {
      raw = {}
    }
  }
  const fields = current.map((f) => ({ ...f }))
  const changed: string[] = []
  for (const f of Array.isArray(raw.fields) ? raw.fields : []) {
    const label = str(f?.label).trim()
    const value = str(f?.value).trim()
    if (!label || !value || label.length > 40) continue
    const have = fields.find((x) => x.label.trim() === label)
    if (have) {
      if (have.value.trim()) continue
      have.value = value
    } else fields.push({ label, value })
    changed.push(label)
  }
  return { fields, changed }
}
