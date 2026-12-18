import { diffTexts } from './diff'
import { getLocale, tx } from './i18n'
import { plainOf } from './emphasis'
// Writing review with Claude (feature 19) and the workshop (feature 22): settings, prompts, and the
// shape of a review. Pure logic, shared by the main process (which calls Claude) and the window.

/** Models offered for reviews. Haiku is deliberately not offered. */
export const MODELS = [
  // prices in dollars per million tokens; cacheRead: reading the cached text, as a share of the input price
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: tx('מומלץ: איכות גבוהה במחיר סביר'), input: 4, output: 20, cacheRead: 0.05 },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', note: tx('המודל החזק ביותר, יקר פי שניים'), input: 8, output: 40, cacheRead: 0.025 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: tx('מהיר וחצי מחיר'), input: 2, output: 10, cacheRead: 0.05 }
] as const
export type ModelId = (typeof MODELS)[number]['id']
export const DEFAULT_MODEL: ModelId = 'claude-opus-5-5'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh'
export const EFFORTS: { id: Effort; label: string }[] = [
  { id: 'low', label: tx('מהיר') },
  { id: 'medium', label: tx('רגיל') },
  { id: 'high', label: tx('יסודי') },
  { id: 'xhigh', label: tx('יסודי מאוד') }
]

/** One kind of review ("skill"): a name and what Claude should look at */
export interface ReviewKind {
  id: string
  name: string
  prompt: string
  /** Picked by default in the review panel */
  on?: boolean
}

export interface AiSettings {
  model: ModelId
  effort: Effort
  /** General instructions, like a claude.ai project's instructions ("ביקורת כתיבה") */
  instructions: string
  kinds: ReviewKind[]
  /** Round 17: the depth was moved once from "יסודי" to the new default "רגיל"; after that the writer's choice stands */
  r17?: boolean
  /**
   * Feature 80: how Claude is reached. 'sub' (default): the writer's own Claude subscription, through
   * Claude Code installed on this computer (`claude -p`). 'api': the API key, paid per use.
   */
  engine: Engine
}

/** Feature 80: the subscription (through Claude Code) or the API key */
export type Engine = 'sub' | 'api'

/** Feature 80: where Claude Code stands on this computer */
export interface ClaudeCodeState {
  installed: boolean
  /** Claude Code's version, when installed */
  version?: string
  loggedIn: boolean
  /** How it is signed in: 'claude.ai' (a subscription) or another method, when known */
  method?: string
  email?: string
  /** The plan (pro, max…), when Claude Code says */
  plan?: string
}

const HE_INSTRUCTIONS = `אתה עורך ספרותי ותיק שקורא כתבי יד בעברית. הכותב חוזר לכתיבה כתחביב ומבקש ביקורת כנה, בונה ועניינית: לא מחמאות ריקות ולא ריכוך. אם משהו לא עובד, אמור זאת בבירור והסבר למה. אם משהו עובד, אמור גם את זה, ואמור למה הוא עובד, כדי שהכותב יידע מה לשמור.

איך לכתוב את הביקורת:
- "בשורה התחתונה" קודם: שלושה עד חמישה משפטים. האם הטקסט עובד, מה הדבר הכי חזק בו, ומה הדבר העיקרי שצריך תיקון. אפשר להשוות לטקסטים קודמים אם הם ידועים.
- "מה עובד": דברים מסוימים, עם ציטוט, ולמה הם עובדים (מוטיב חוזר, פרט שאומר הכול בלי להסביר, הקבלה, קיצור במקום הנכון, הומור שנובע מהדמות).
- "מה צריך עבודה": מסודר לפי חשיבות. קודם מבנה, נקודת מבט ודמויות, אחר כך ניסוח, ובסוף הגהה. כל הערה נשענת על ציטוט מדויק, אומרת מה הבעיה ולמה היא מפריעה לקורא, ומציעה כיוון. בבעיות קטנות (זמן דקדוק, מילה שגויה, הקלדה) אפשר להציע את התיקון עצמו. לא לשכתב פסקאות שלמות במקום הכותב.
- הגהה: לרכז טעויות הקלדה, דקדוק ומירכאות חסרות, כל אחת עם התיקון.
- בסוף: "מה זה מלמד על הכתיבה שלך" (דפוסים, חוזקות והרגלים שחוזרים) ו"מה הייתי עושה עכשיו" (הצעד הבא, במשפט או שניים).
- עברית פשוטה וישירה, פנייה ישירה לכותב ("אתה"), בלי ז'רגון.

מה כבר ידוע על הכתיבה שלו (מביקורות קודמות; לשים לב אם זה חוזר, ולציין גם כשזה השתפר):
- חזק במוטיבים חוזרים, בהקבלות ובסגירת מעגלים, ובהומור יומיומי ישראלי שנובע מהדמות.
- תגובות גוף גנריות ומוגזמות (הסמקה, החוורה, דמעות, כמה תגובות ברצף): ההרגל הכי עקבי שלו.
- קפיצות בנקודת המבט בין דמויות בתוך סצנה.
- סיכום של רגעי שיא במקום סצנה, ומספר שמסביר את מה שהקורא כבר הבין (גם סמלים שמוסברים במפורש).
- זמן דקדוק שמחליק (הווה לעבר) בתוך אותו קטע.
- מילים חוזרות: "ובכן" בפתיחת דיאלוג, "באחת", "מיד", "לפתע".
- טעות עקבית: "שכחה" במקום "שככה".
- נטייה לסיים בגילוי מפתיע: לבדוק שבדיעבד הוא נראה בלתי נמנע.`

// Feature 39: the instructions above were written for שלומי's own writing. A writer with the
// interface in English or Russian gets general ones, in that language.
const EN_INSTRUCTIONS = `You are a seasoned literary editor who reads manuscripts. The writer wants an honest, useful review: what works, what doesn't, and why.

How to write the review:
- "Bottom line" first: three to five sentences. Does the text work, what is its strongest point, and what is the main thing to fix.
- "What works": specific things, with a quote, and why they work.
- "What needs work": ordered by importance. Structure, point of view and characters first, then wording, and proofreading last. Every comment with an exact quote and a concrete suggestion.
- Proofreading: gather typos, grammar and missing quotation marks, each with its correction.
- At the end: "What this teaches about your writing" (patterns, strengths and habits that recur) and "What I would do now" (the next step).
- Plain, direct language, speaking to the writer directly, without jargon.`
const RU_INSTRUCTIONS = `Ты опытный литературный редактор, который читает рукописи. Автор хочет честную и полезную рецензию: что работает, что нет и почему.

Как писать рецензию:
- Сначала «Итог»: три-пять предложений. Работает ли текст, что в нём самое сильное и что главное нужно исправить.
- «Что работает»: конкретные вещи, с цитатой, и почему они работают.
- «Что требует работы»: по важности. Сначала структура, точка зрения и персонажи, затем формулировки и в конце корректура. Каждое замечание с точной цитатой и конкретным предложением.
- Корректура: собрать опечатки, грамматику и пропущенные кавычки, каждую с исправлением.
- В конце: «Чему это учит о вашем письме» (повторяющиеся приёмы, сильные стороны и привычки) и «Что я бы сделал сейчас» (следующий шаг).
- Простой прямой язык, обращение к автору напрямую, без жаргона.`
export const DEFAULT_INSTRUCTIONS = getLocale() === 'en' ? EN_INSTRUCTIONS : getLocale() === 'ru' ? RU_INSTRUCTIONS : HE_INSTRUCTIONS

export const DEFAULT_KINDS: ReviewKind[] = [
  { id: 'plot', name: tx('עלילה ומבנה'), on: true, prompt: tx('מבנה וסיבתיות, מתח, חורים בעלילה, דברים שהובטחו ולא קוימו, האם הסוף מרגיש בלתי נמנע בדיעבד, מה מקבל סצנה ומה מקבל סיכום.') },
  { id: 'characters', name: tx('דמויות'), on: true, prompt: tx('עקביות הדמויות (מה הן יודעות, איפה הן נמצאות, איך הן מדברות), מניעים, קשת, דמויות שטוחות, קול נפרד לכל דמות.') },
  { id: 'pov', name: tx('נקודת מבט'), on: true, prompt: tx('משמעת של נקודת מבט: קפיצות לראש של דמות אחרת בתוך סצנה, מספר שיודע או מסביר יותר ממה שצריך.') },
  { id: 'style', name: tx('סגנון והרגלים'), on: true, prompt: tx('פרוזה וקול: תגובות גוף גנריות, "להראות ולא לספר", סמלים שמוסברים, קלישאות, מילים חוזרות וטיקים, משלב (מילה עכשווית בתוך עברית גבוהה), משפטים מסורבלים.') },
  { id: 'pace', name: tx('קצב'), prompt: tx('קטעים שמתעכבים או רצים מהר מדי, איזון בין דיאלוג, תיאור ופעולה, רגעי שיא שמסוכמים במקום להיכתב כסצנה.') },
  { id: 'dialogue', name: tx('דיאלוג'), prompt: tx('טבעיות, תגיות דיבור, מידע שנמסר באופן מלאכותי, האם כל הדמויות מדברות אותו דבר.') },
  { id: 'time', name: tx('רצף וזמנים'), prompt: tx('רצף הזמנים בסיפור (סדר אירועים, גילים, עונות, טעויות המשכיות) וגם זמן הדקדוק: הווה שמחליק לעבר בתוך אותו קטע.') },
  { id: 'language', name: tx('אחידות לשונית'), prompt: tx('אחידות בשמות, במונחים ובכתיב (מלא/חסר, ניקוד), מין דקדוקי, פנייה ביחיד/ברבים, מקף עברי.') },
  { id: 'proof', name: tx('הגהה'), on: true, prompt: tx('טעויות הקלדה, דקדוק, מירכאות וסוגריים חסרים, מילים תועות. כל אחת עם התיקון בשדה ההצעה.') },
  { id: 'translation', name: tx('תרגום'), prompt: tx('מול המקור, משפט מול משפט: טעויות משמעות, השמטות ותוספות, ניואנס ואירוניה שאבדו, משלב וקול הדמויות, מונחים לפי המילון. בכל הערה לציין גם את המקור בשדה ההערה ולהציע תרגום.') }
]

// round 17: "רגיל" by default (שלומי's choice): much less quiet thinking, so cheaper and faster, with about the same comments
export const DEFAULT_AI: AiSettings = { model: DEFAULT_MODEL, effort: 'medium', instructions: DEFAULT_INSTRUCTIONS, kinds: DEFAULT_KINDS, r17: true, engine: 'sub' }

export function normalizeAi(raw: Partial<AiSettings> | undefined): AiSettings {
  const r = raw ?? {}
  const model = MODELS.some((m) => m.id === r.model) ? (r.model as ModelId) : DEFAULT_MODEL
  let effort = EFFORTS.some((e) => e.id === r.effort) ? (r.effort as Effort) : DEFAULT_AI.effort
  // round 17: the old default "יסודי" becomes the new default "רגיל", once
  if (!r.r17 && effort === 'high') effort = DEFAULT_AI.effort
  const kinds = Array.isArray(r.kinds) ? r.kinds.filter((k) => k && typeof k.name === 'string' && k.name.trim()).map((k) => ({ id: String(k.id || newId()), name: k.name, prompt: String(k.prompt ?? ''), on: !!k.on })) : DEFAULT_KINDS
  return { model, effort, instructions: typeof r.instructions === 'string' ? r.instructions : DEFAULT_INSTRUCTIONS, kinds, r17: true, engine: r.engine === 'api' ? 'api' : 'sub' }
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

// ---------------------------------------------------------------------------
// A review
// ---------------------------------------------------------------------------

export type ReviewScope = 'selection' | 'chapter' | 'book' | 'exercise'
export type FindingStatus = 'open' | 'done' | 'dismissed'

export interface Finding {
  id: string
  /** The review kind's name (עלילה, דמויות…), or "כללי" / "מה עובד" */
  kind: string
  /** The exact words in the text the comment is about (may be empty for a general comment) */
  quote: string
  comment: string
  /** A fix or a direction ("← מחככת"), when there is one */
  suggestion?: string
  /** For a whole-book review: which chapter the quote is in */
  chapterId?: string
  /** Round 17: the same problem in more places (other occurrences of the same phrase or habit) */
  more?: { quote: string; chapterId?: string }[]
  status: FindingStatus
  /** The writer's conversation with Claude about this one comment */
  thread?: ChatTurn[]
  /** What was decided about this comment, in one line (Claude sums it up after a reply; the writer can edit it) */
  decision?: string
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  text: string
  /** What this answer cost, in dollars (answers only) */
  cost?: number
}

export interface Usage {
  input: number
  output: number
  /** US dollars, estimated from the model's prices (paid with the API key only) */
  cost: number
  /** Feature 80: some or all of it ran on the writer's subscription (no money, only the plan's limits) */
  sub?: boolean
}

export interface Review {
  id: string
  at: number
  scope: ReviewScope
  /** The chapter (scope chapter / selection) or exercise reviewed */
  targetId?: string
  /** What was reviewed, for the list: chapter title, "כל הספר", exercise title */
  title: string
  kinds: string[]
  question?: string
  /** For a selection: the selected words (so a follow-up question knows what was reviewed) */
  excerpt?: string
  /** For a selection: the text of footnotes inside it; the excerpt marks where they are with [^1] (round 13) */
  excerptNotes?: string[]
  /** The original (PDF) of translated chapters was sent along */
  withSource?: boolean
  /** Earlier reviews (with their decisions) were sent along, so this one builds on them */
  withHistory?: boolean
  model: string
  /** Round 17: the depth the review was made with */
  effort?: Effort
  /** Round 17: background pages were sent along (follow-ups send the same, so the cache matches) */
  withBackground?: boolean
  /** Round 17: a half-price whole-book review still being written in Anthropic's queue */
  pending?: { batchId: string; since: number; ids?: string[] }
  summary: string
  findings: Finding[]
  /** "מה זה מלמד על הכתיבה שלך" */
  lessons?: string
  /** "מה הייתי עושה עכשיו" */
  next?: string
  chat: ChatTurn[]
  usage: Usage
  /** Round 16: the text as it was when Claude reviewed it, so follow-ups see what changed since (not kept for very long texts) */
  reviewed?: ReviewedText[]
}

/** The reviewed text, as kept with the review */
export interface ReviewedText {
  id?: string
  title: string
  paras: string[]
  notes?: string[]
  /** 1: the paragraphs carry *italic* and **bold** marks (reviews from before v2.5 have none) */
  fmt?: 1
}

/** The model a review was made with, as one of MODELS (a fallback model on the server is priced as the default) */
export function modelOf(id: string | undefined): ModelId {
  return MODELS.some((m) => m.id === id) ? (id as ModelId) : DEFAULT_MODEL
}

/**
 * The price of one call, in dollars. Writing to the cache costs 1.25 times the input price when it is
 * kept 5 minutes, and twice when kept an hour; reading from it costs a small share (cacheRead).
 */
export function costOf(model: string, input: number, output: number, cacheRead = 0, cacheWrite = 0, cacheWrite1h = 0): number {
  const m = MODELS.find((x) => x.id === model) ?? MODELS[0]
  return (input * m.input + cacheWrite * m.input * 1.25 + cacheWrite1h * m.input * 2 + cacheRead * m.input * m.cacheRead + output * m.output) / 1_000_000
}

/**
 * What Claude writes in a review (its quiet thinking plus the comments), in tokens, by depth. From
 * real chapter reviews: at "יסודי" about 25-33 thousand. A short excerpt gets a shorter answer.
 */
const OUTPUT_BY_EFFORT: Record<Effort, number> = { low: 9000, medium: 17000, high: 29000, xhigh: 40000 }

/** Rough price of a review before sending it. chars: everything sent (text, original, history, background). */
export function estimateReview(model: string, effort: Effort, chars: number): number {
  // Hebrew is about 2.5 characters a token; the instructions add about 3000
  const text = Math.round(chars / 2.5)
  const output = Math.min(OUTPUT_BY_EFFORT[effort], 4000 + Math.round(text * 2.5))
  const input = text + 3000
  return costOf(model, input, output)
}

export function addUsage(a: Usage, b: Usage): Usage {
  return { input: a.input + b.input, output: a.output + b.output, cost: a.cost + b.cost, ...(a.sub || b.sub ? { sub: true } : {}) }
}

/** Feature 80: what something cost, in words: dollars for the API key, "the subscription" for the rest */
export function usageText(u: Pick<Usage, 'cost' | 'sub'>): string {
  if (u.sub && u.cost < 0.005) return tx('על חשבון המנוי')
  if (u.sub) return tx('{0} (והשאר על חשבון המנוי)', formatCost(u.cost))
  return formatCost(u.cost)
}

export function formatCost(usd: number): string {
  if (usd < 0.01) return tx('פחות מסנט')
  return `$${usd.toFixed(2)}`
}

// ---------------------------------------------------------------------------
// The book's background (characters, places, research, glossary) as context for a review
// ---------------------------------------------------------------------------

export interface BgPage {
  kind: 'character' | 'place' | 'world' | 'research'
  /** World pages: what the page is ("מערכת קסם") */
  what?: string
  name: string
  aliases: string[]
  tags: string[]
  fields: { label: string; value: string }[]
  original?: string
  notes: string
  /** Characters: how they are related to others ("הורה של נועה") */
  relations?: string[]
}

const BG_KIND: Record<BgPage['kind'], string> = { character: 'דמות', place: 'מקום', world: 'עולם', research: 'מחקר' }

/** Background pages and glossary as one text, kept within a size so it does not crowd out the chapter */
export function backgroundText(pages: BgPage[], glossary: { term: string; original: string; variants: string[]; note: string }[], maxChars = 60000): string {
  const out: string[] = []
  for (const p of pages) {
    const lines = [`[${p.what ? `${BG_KIND[p.kind]}: ${p.what}` : BG_KIND[p.kind]}] ${p.name}${p.aliases.length ? ` (גם: ${p.aliases.join(', ')})` : ''}${p.original ? ` · במקור: ${p.original}` : ''}`]
    if (p.tags.length) lines.push(`תוויות: ${p.tags.join(', ')}`)
    for (const f of p.fields) if (f.value.trim()) lines.push(`${f.label}: ${f.value.trim()}`)
    if (p.relations?.length) lines.push(`קשרים: ${p.relations.join('; ')}`)
    if (p.notes.trim()) lines.push(p.notes.trim())
    out.push(lines.join('\n'))
  }
  const terms = glossary.filter((g) => g.term.trim())
  if (terms.length)
    out.push(
      'מילון מונחים ושמות (הכתיב הנכון בספר):\n' +
        terms.map((g) => `- ${g.term}${g.original ? ` (במקור: ${g.original})` : ''}${g.variants.length ? `; כתיב שגוי: ${g.variants.join(', ')}` : ''}${g.note ? `; ${g.note}` : ''}`).join('\n')
    )
  let text = out.join('\n\n')
  if (text.length > maxChars) text = text.slice(0, maxChars) + '\n…(קוצר)'
  return text
}

// ---------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------

/** One piece of text to review: a chapter (with its title) or an exercise */
export interface ReviewText {
  /** chapter id; empty for an exercise or a selection */
  id?: string
  title: string
  paras: string[]
  /** The original's paragraphs (a translated chapter with its PDF), to compare with */
  source?: string[]
  /** Footnotes, in order: the paragraphs mark them [^1], [^2]… (round 13: they used to show as a strange sign) */
  notes?: string[]
}

export interface ReviewRequest {
  scope: ReviewScope
  /** Titles and text of what is reviewed */
  texts: ReviewText[]
  /** For a selection, the chapter it comes from (context) */
  contextTitle?: string
  /** Names of the review kinds picked, with their prompts */
  kinds: { name: string; prompt: string }[]
  question?: string
  /** Background pages and glossary, already as text */
  background?: string
  /** For an exercise: the exercise's prompt (what the writer was asked to write) */
  exercisePrompt?: string
  /** The book's title */
  bookTitle?: string
  /** Earlier reviews of the same text and what was decided in them, already as text (historyText) */
  history?: string
  /** Round 16, follow-ups only: what the writer changed in the text since the review (changesText) */
  changes?: string
  /** Round 16, follow-ups only: the text sent is today's (an older review kept no copy), so it may already include fixes */
  textIsCurrent?: boolean
  /** Round 17: the model and depth picked for this review in the panel (default: the settings) */
  model?: ModelId
  effort?: Effort
}

/** The JSON shape Claude answers in (structured outputs) */
export const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'בשורה התחתונה: 3-5 משפטים' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: 'סוג הביקורת שההערה שייכת אליו, אחד מהסוגים שנתבקשו, או "מה עובד" או "כללי"' },
          quote: { type: 'string', description: 'ציטוט מדויק, מילה במילה, של כמה מילים רצופות מהטקסט (עד משפט אחד) שההערה מתייחסת אליהן. ריק אם ההערה כללית' },
          chapter: { type: 'string', description: 'מספר הפרק כפי שמופיע בכותרת <פרק מספר="..."> שבו נמצא הציטוט. ריק אם יש רק טקסט אחד' },
          more_quotes: { type: 'array', items: { type: 'string' }, description: 'כשאותה בעיה חוזרת בעוד מקומות (אותו ביטוי, אותו הרגל): ציטוטים מדויקים של שאר המופעים, כל אחד כמה מילים רצופות מהטקסט. כך הערה אחת מכסה את כולם במקום הערה לכל מופע. רשימה ריקה אם אין' },
          comment: { type: 'string', description: 'ההערה עצמה: מה עובד או מה הבעיה ולמה' },
          suggestion: { type: 'string', description: 'תיקון מוצע או כיוון (למשל: "מחככת, כשהיא חושבת"). ריק אם אין' }
        },
        required: ['kind', 'quote', 'chapter', 'more_quotes', 'comment', 'suggestion'],
        additionalProperties: false
      }
    },
    lessons: { type: 'string', description: 'מה זה מלמד על הכתיבה שלך: דפוסים, חוזקות והרגלים, 2-4 שורות. ריק בביקורת על קטע קצר מאוד' },
    next: { type: 'string', description: 'מה הייתי עושה עכשיו: הצעד הבא, משפט או שניים' }
  },
  required: ['summary', 'findings', 'lessons', 'next'],
  additionalProperties: false
} as const

const esc = (s: string) => s.replace(/</g, '‹').replace(/>/g, '›')

/**
 * The texts to review. With inline (old layout) a translated chapter carries its original next to it;
 * round 17 sends the originals first in their own block (sourceBlock) so they stay in Claude's cache
 * between reviews, and here marks the translation only.
 */
export function textBlock(texts: ReviewText[], inline = true): string {
  return texts
    .map((t, i) => {
      const notes = t.notes?.length ? `\n<הערות_שוליים>\n${t.notes.map((n, k) => `[^${k + 1}] ${n || '(הערה ריקה)'}`).join('\n')}\n</הערות_שוליים>` : ''
      const hasSrc = !!t.source?.length
      const body = hasSrc ? (inline ? `<מקור>\n${t.source!.join('\n')}\n</מקור>\n` : '') + `<תרגום>\n${t.paras.join('\n')}\n</תרגום>` : t.paras.join('\n')
      const src = body + notes
      return texts.length > 1 ? `<פרק מספר="${i + 1}" כותרת="${esc(t.title)}">\n${src}\n</פרק>` : `<טקסט כותרת="${esc(t.title)}">\n${src}\n</טקסט>`
    })
    .join('\n\n')
}

/** Round 17: the originals of translated chapters, alone (they never change, so they are cached first) */
export function sourceBlock(texts: ReviewText[]): string {
  const parts = texts.flatMap((t, i) => (t.source?.length ? [texts.length > 1 ? `<מקור פרק="${i + 1}" כותרת="${esc(t.title)}">\n${t.source.join('\n')}\n</מקור>` : `<מקור כותרת="${esc(t.title)}">\n${t.source.join('\n')}\n</מקור>`] : []))
  if (!parts.length) return ''
  return `המקור (השפה המקורית) של הטקסט שמתורגם, להשוואה. התרגום עצמו מופיע בהמשך בתוך <תרגום>, ושם נמצאים הציטוטים:\n${parts.join('\n\n')}`
}

/** The system prompt: the writer's instructions plus how to answer */
/** Feature 39: with the interface in English or Russian, Claude answers in that language */
const ANSWER_LANGUAGE: Record<string, string> = {
  en: '\nכתוב את כל הביקורת (הסיכום, ההערות, ההצעות והתשובות) באנגלית. הערות "מה עובד" עדיין מסומנות בסוג "מה עובד" בדיוק כך.',
  ru: '\nכתוב את כל הביקורת (הסיכום, ההערות, ההצעות והתשובות) ברוסית. הערות "מה עובד" עדיין מסומנות בסוג "מה עובד" בדיוק כך.'
}

export function systemPrompt(instructions: string): string {
  return `${instructions.trim() || DEFAULT_INSTRUCTIONS}

---
אתה עובד בתוך "הכריכייה", מעבד תמלילים לכתיבת ספרים. הכותב מבקש ביקורת על טקסט שלו.
כל ציטוט בשדה quote חייב להיות העתקה מדויקת של מילים רצופות מהטקסט, כולל ניקוד ופיסוק אם יש, כדי שהתוכנה תמצא אותו ותקפוץ אליו. אל תצטט מחומרי הרקע או מהמקור: כשיש <מקור> ו<תרגום>, הציטוט הוא תמיד מהתרגום, והמקור נכתב בתוך ההערה.
הדגשות: מילים בהטיה (איטליק) מסומנות *כך*, מילים מודגשות **כך**, ושתיהן ***כך***. אלה ההדגשות שהכותב שם בטקסט (גם במקור, כשאפשר לזהות אותן בו), ואפשר להתייחס אליהן; לדוגמה, אם הטיה במקור לא עברה לתרגום. הכוכביות עצמן הן לא חלק מהטקסט ולא שגיאה: אל תעיר עליהן ואל תכלול אותן בציטוט.
הערות שוליים: סימן כמו [^1] בתוך הטקסט הוא המקום של מספר הערת השוליים, וטקסט ההערה מופיע אחרי הפרק בתוך <הערות_שוליים>. הסימן עצמו הוא לא חלק מהטקסט ולא שגיאה: אל תעיר עליו ואל תכלול אותו בציטוט. את תוכן ההערות אפשר ורצוי לבדוק כמו את שאר הטקסט; כשמעירים על הערת שוליים, מצטטים את המילים שלפני הסימן שלה וכותבים בהערה על איזו הערה מדובר.
כשאותה בעיה חוזרת בכמה מקומות (ביטוי שנשמע מתורגם, מילה חוזרת, אותו הרגל), כתוב הערה אחת: הציטוט הראשון בשדה quote ושאר המופעים בשדה more_quotes. אל תכתוב הערה נפרדת לכל מופע.
ההערות על "מה עובד" נכתבות כהערות מסוג "מה עובד". סדר את ההערות כמו בביקורת: קודם "מה עובד", אחר כך מה שצריך עבודה לפי החשיבות, והגהה בסוף.${ANSWER_LANGUAGE[getLocale()] ?? ''}`
}

/**
 * The user message, from the part that changes least to the part that changes most, so Claude's cache
 * keeps as much as it can (round 17): the book's title and the originals (never change), the
 * background pages (rarely), then earlier reviews and the text (every review), then the ask.
 * context is the last three together, for code that sends it as one block.
 */
export function reviewMessage(req: ReviewRequest): { source: string; background: string; rest: string; context: string; ask: string } {
  const head: string[] = []
  if (req.bookTitle) head.push(`שם הספר: ${req.bookTitle}`)
  const src = sourceBlock(req.texts)
  if (src) head.push(src)
  const background = req.background?.trim() ? `<חומרי_רקע>\n${req.background.trim()}\n</חומרי_רקע>` : ''
  const parts: string[] = []
  if (req.history?.trim()) parts.push(`<ביקורות_קודמות>\n${req.history.trim()}\n</ביקורות_קודמות>`)
  if (req.exercisePrompt?.trim()) parts.push(`<הנחיית_התרגיל>\n${req.exercisePrompt.trim()}\n</הנחיית_התרגיל>`)
  const what = req.scope === 'book' ? 'כל הספר, פרק אחרי פרק' : req.scope === 'selection' ? `קטע מסומן${req.contextTitle ? ` מתוך "${req.contextTitle}"` : ''}` : req.scope === 'exercise' ? 'תרגיל כתיבה' : 'פרק'
  parts.push(`הטקסט לביקורת (${what}):\n${textBlock(req.texts, false)}`)
  const asks: string[] = []
  if (req.kinds.length) asks.push(`בדוק את הטקסט לפי הסוגים האלה:\n${req.kinds.map((k) => `- ${k.name}: ${k.prompt}`).join('\n')}`)
  if (req.history?.trim()) asks.push(HISTORY_ASK)
  if (req.exercisePrompt?.trim()) asks.push('התייחס גם לשאלה עד כמה הטקסט עונה על הנחיית התרגיל.')
  if (req.question?.trim()) asks.push(`שאלה מהכותב: ${req.question.trim()}`)
  if (!asks.length) asks.push('תן ביקורת כללית על הטקסט.')
  asks.push('ענה במבנה המבוקש: סיכום קצר ורשימת הערות, כל הערה עם ציטוט מדויק מהטקסט. בביקורת עצמה השדות reply ו־decision נשארים ריקים.')
  const source = head.join('\n\n')
  const rest = parts.join('\n\n')
  return { source, background, rest, context: [source, background, rest].filter(Boolean).join('\n\n'), ask: asks.join('\n\n') }
}

/** What Claude is asked to do with earlier reviews */
export const HISTORY_ASK = `לפני הטקסט יש <ביקורות_קודמות>: מביקורות שכבר נתת על הטקסט הזה מופיעות רק ההערות שהכותב החליט עליהן (טופל, לא רלוונטי, או מה שהוחלט בשיחה). בנה עליהן:
- מה שהכותב החליט לגביו (למשל להשאיר משהו כמו שהוא, כי הוא מכוון) הוא החלטה שלו. אל תעלה את זה שוב, אלא אם יש סיבה חדשה וממשית, ואז אמור במפורש שזה חוזר ולמה.
- הערה שסומנה "לא רלוונטי" לא חוזרת באותה צורה.
- הערה שסומנה "טופל": בדוק אם התיקון באמת עובד, ואם כן אפשר לציין שזה השתפר.
- הערות שלא מופיעות כאן עוד פתוחות: אם הן עדיין נכונות, כתוב אותן שוב כרגיל.
- בשורה התחתונה, אמור גם מה השתנה מאז הביקורת הקודמת.`

// ---------------------------------------------------------------------------
// Earlier reviews as context for a new one
// ---------------------------------------------------------------------------

const STATUS_WORD: Record<FindingStatus, string> = { open: 'פתוח', done: 'טופל', dismissed: 'לא רלוונטי' }

/** Which earlier reviews a new review of this target builds on: the same chapter (or exercise), whole-book reviews, and for a whole-book review all of them. Newest first. */
export function relevantReviews(list: Review[], target: { scope: ReviewScope; targetId?: string }, before = Infinity): Review[] {
  return list
    .filter((r) => r.at < before)
    .filter((r) => {
      if (target.scope === 'book' || target.scope === 'exercise') return true
      if (r.scope === 'book') return r.findings.some((f) => f.chapterId === target.targetId)
      return r.targetId === target.targetId
    })
    .sort((a, b) => b.at - a.at)
}

function dateWord(ts: number): string {
  const d = new Date(ts)
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`
}

const short = (t: string, n: number) => (t.length > n ? t.slice(0, n).trimEnd() + '…' : t)

/**
 * Earlier reviews as text. Round 17 (שלומי's idea): only what the writer decided, not the reviews
 * themselves: each comment that was handled, dismissed or talked about, in one short line with what was
 * decided, plus how many stayed open. For a chapter, comments of a whole-book review about other
 * chapters are left out. Newest first, cut at maxChars (older reviews drop off first).
 */
export function historyText(reviews: Review[], target: { scope: ReviewScope; targetId?: string }, chapterTitle: (id?: string) => string | undefined = () => undefined, maxChars = 40000): string {
  const out: string[] = []
  let used = 0
  for (const r of reviews) {
    const findings = target.scope === 'chapter' || target.scope === 'selection' ? r.findings.filter((f) => r.scope !== 'book' || f.chapterId === target.targetId) : r.findings
    const decided = findings.filter((f) => f.status !== 'open' || f.decision?.trim() || f.thread?.length)
    const open = findings.filter((f) => !decided.includes(f) && f.kind !== 'מה עובד').length
    if (!decided.length && !open) continue
    const lines = [`<ביקורת תאריך="${dateWord(r.at)}" על="${esc(r.title)}">`]
    if (r.excerpt) lines.push(`(ביקורת על קטע: "${short(r.excerpt, 120)}")`)
    for (const f of decided) {
      const where = r.scope === 'book' && target.scope === 'book' && chapterTitle(f.chapterId) ? ` (${chapterTitle(f.chapterId)})` : ''
      const what = f.decision?.trim() ? `הוחלט: ${f.decision.trim()}` : f.status !== 'open' ? STATUS_WORD[f.status] : `נדון: ${short((f.thread ?? []).filter((t) => t.role === 'user').map((t) => t.text).join(' / ').replace(/\s*\n\s*/g, ' '), 200)}`
      lines.push(`- [${f.kind}${where}] ${f.quote ? `"${short(f.quote, 80)}": ` : ''}${short(f.comment, 140)} ⟵ ${what}${f.decision?.trim() && f.status !== 'open' ? ` (${STATUS_WORD[f.status]})` : ''}`)
    }
    if (open) lines.push(`(עוד ${open} הערות מהביקורת הזו לא נענו)`)
    lines.push('</ביקורת>')
    const block = lines.join('\n')
    if (used + block.length > maxChars) {
      if (!out.length) out.push(block.slice(0, maxChars) + '\n…(קוצר)')
      break
    }
    out.push(block)
    used += block.length
  }
  return out.join('\n\n')
}

// ---------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------

/** Turns Claude's JSON into findings. Chapter numbers become chapter ids. */
export function parseReview(json: string, texts: ReviewText[]): { summary: string; findings: Finding[]; lessons?: string; next?: string } {
  let raw: { summary?: unknown; findings?: unknown; lessons?: unknown; next?: unknown }
  try {
    raw = JSON.parse(json)
  } catch {
    // not JSON after all: keep the words as the summary
    return { summary: json.trim(), findings: [] }
  }
  const list = Array.isArray(raw.findings) ? raw.findings : []
  const findings: Finding[] = []
  for (const f of list) {
    if (!f || typeof f !== 'object') continue
    const o = f as Record<string, unknown>
    const comment = String(o.comment ?? '').trim()
    if (!comment) continue
    const quote = String(o.quote ?? '').trim()
    let chapterId: string | undefined
    const n = parseInt(String(o.chapter ?? ''), 10)
    if (texts.length > 1 && n >= 1 && n <= texts.length) chapterId = texts[n - 1].id
    else if (texts.length === 1) chapterId = texts[0].id
    // the model got the chapter wrong: look for the quote in every chapter
    if (quote && texts.length > 1 && (!chapterId || !findQuote(texts.find((t) => t.id === chapterId)?.paras ?? [], quote))) {
      const hit = texts.find((t) => findQuote(t.paras, quote))
      if (hit) chapterId = hit.id
    }
    const suggestion = String(o.suggestion ?? '').trim()
    // round 17: other places with the same problem; each finds its own chapter in a whole-book review
    const more = (Array.isArray(o.more_quotes) ? o.more_quotes : [])
      .map((x) => String(x ?? '').trim())
      .filter((x, i, all) => x && x !== quote && all.indexOf(x) === i)
      .map((q) => {
        const cid = texts.length > 1 ? (texts.find((t) => findQuote(t.paras, q))?.id ?? chapterId) : texts[0]?.id
        return cid ? { quote: q, chapterId: cid } : { quote: q }
      })
    findings.push({ id: newId(), kind: String(o.kind ?? 'כללי').trim() || 'כללי', quote, comment, ...(suggestion ? { suggestion } : {}), chapterId: chapterId || undefined, ...(more.length ? { more } : {}), status: 'open' })
  }
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  return { summary: str(raw.summary) ?? '', findings, lessons: str(raw.lessons), next: str(raw.next) }
}

/** How many findings a JSON answer has so far, while it is still being written */
export function findingsSoFar(partial: string): number {
  return (partial.match(/"comment"\s*:/g) ?? []).length
}

// ---------------------------------------------------------------------------
// Finding a quote in the text, despite small differences (spaces, quote marks, niqqud)
// ---------------------------------------------------------------------------

const NIQQUD = /[֑-ׇ]/g
const fold = (ch: string) => (/["״“”„]/.test(ch) ? '"' : /['׳‘’`]/.test(ch) ? "'" : /[-־–—]/.test(ch) ? '-' : ch)

/** The text without niqqud, with one kind of quote mark and single spaces, and where each character came from */
export function foldText(s: string): { text: string; map: number[] } {
  let text = ''
  const map: number[] = []
  let space = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    // a footnote's number in the editor's text (an object placeholder) is skipped, so quotes run over it
    if (ch === '\uFFFC') continue
    // emphasis marks (*italic*, **bold**) are in the text Claude saw but not in the editor's
    if (ch === '*') continue
    if (NIQQUD.test(ch)) {
      NIQQUD.lastIndex = 0
      continue
    }
    NIQQUD.lastIndex = 0
    if (/\s/.test(ch)) {
      if (space || text === '') continue
      space = true
      text += ' '
      map.push(i)
      continue
    }
    space = false
    text += fold(ch)
    map.push(i)
  }
  if (text.endsWith(' ')) (text = text.slice(0, -1)), map.pop()
  return { text, map }
}

export interface QuoteHit {
  para: number
  start: number
  end: number
}

/** Where a quote is: paragraph and character range. Tries the whole quote, then its longest part. */
export function findQuote(paras: string[], quote: string): QuoteHit | null {
  // footnote marks ([^1]) the review was shown are not in the editor's text (round 13)
  const q = foldText(quote.replace(/\s*\[\^\d+\]/g, '').replace(/^["״“”'׳\s.…]+|["״“”'׳\s.…]+$/g, '')).text
  if (q.length < 2) return null
  const folded = paras.map(foldText)
  const look = (needle: string): QuoteHit | null => {
    for (let p = 0; p < folded.length; p++) {
      const i = folded[p].text.indexOf(needle)
      if (i >= 0) {
        const { map } = folded[p]
        return { para: p, start: map[i], end: map[i + needle.length - 1] + 1 }
      }
    }
    return null
  }
  const whole = look(q)
  if (whole) return whole
  // a quote that runs over a paragraph break, or was shortened with "…": try its pieces, longest first
  const pieces = q
    .split(/\s*(?:\.\.\.|…)\s*|\s*\/\s*/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 6)
    .sort((a, b) => b.length - a.length)
  for (const piece of pieces) {
    const hit = look(piece)
    if (hit) return hit
  }
  // the first words only (the model changed something near the end)
  const words = q.split(' ')
  for (let n = Math.min(words.length - 1, 8); n >= 4; n--) {
    const hit = look(words.slice(0, n).join(' '))
    if (hit) return hit
  }
  return null
}

// ---------------------------------------------------------------------------
// Follow-up questions
// ---------------------------------------------------------------------------

/** The review so far as text, for a follow-up question */
export function reviewAsText(r: Pick<Review, 'summary' | 'findings' | 'lessons' | 'next'>): string {
  const lines = [`בשורה התחתונה: ${r.summary}`]
  for (const f of r.findings) lines.push(`- [${f.kind}] ${f.quote ? `"${f.quote}"${f.more?.length ? ` (וגם: ${f.more.map((m) => `"${m.quote}"`).join(', ')})` : ''}: ` : ''}${f.comment}${f.suggestion ? ` ← ${f.suggestion}` : ''}`)
  if (r.lessons) lines.push(`מה זה מלמד: ${r.lessons}`)
  if (r.next) lines.push(`מה הייתי עושה עכשיו: ${r.next}`)
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// A conversation about one comment
// ---------------------------------------------------------------------------

/** Claude's answer to the writer's reply on one comment: the answer, and what is decided so far */
export const REPLY_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: 'התשובה לכותב, בטקסט רגיל, בקצרה ולעניין' },
    decision: {
      type: 'string',
      description:
        'מה הוחלט לגבי ההערה עד עכשיו, במשפט אחד קצר, כפי שהכותב היה רושם לעצמו (למשל: "משאיר את ההסמקה, היא מכוונת" או "מוחק את המשפט המסביר"). ריק אם עוד לא הוחלט כלום'
    }
  },
  required: ['reply', 'decision'],
  additionalProperties: false
} as const

/**
 * Round 17: one answer shape for a review and for everything after it. A change of shape starts
 * Claude's cache over, so with one shape the review itself stores the text for an hour and even the
 * first reply on a comment reads it at 5% of the price. A review leaves reply and decision empty; a
 * reply leaves the review's fields empty.
 */
export const ANSWER_SCHEMA = {
  type: 'object',
  properties: {
    ...REVIEW_SCHEMA.properties,
    reply: { type: 'string', description: 'רק בתשובה לכותב אחרי הביקורת (תגובה על הערה או שאלת המשך): התשובה, בטקסט רגיל, בקצרה ולעניין. בביקורת עצמה: ריק' },
    decision: { type: 'string', description: REPLY_SCHEMA.properties.decision.description + '. בביקורת עצמה ובשאלת המשך: ריק' }
  },
  required: ['summary', 'findings', 'lessons', 'next', 'reply', 'decision'],
  additionalProperties: false
} as const

/** Added to every message after the review, so Claude fills only the answer's fields */
export const REPLY_FIELDS = '(בתשובה הזו השאר את summary, lessons ו־next ריקים ואת findings רשימה ריקה. כתוב רק את reply ו־decision.)'

/** One comment as text, to open a conversation about it */
export function findingAsText(f: Pick<Finding, 'kind' | 'quote' | 'comment' | 'suggestion'>): string {
  return `[${f.kind}] ${f.quote ? `"${f.quote}": ` : ''}${f.comment}${f.suggestion ? ` ← ${f.suggestion}` : ''}`
}

/** The writer's turns about a comment as messages: the first one carries the comment it is about */
export function findingThreadMessages(f: Pick<Finding, 'kind' | 'quote' | 'comment' | 'suggestion' | 'decision'>, thread: ChatTurn[], message: string): ChatTurn[] {
  const turns: ChatTurn[] = [...thread, { role: 'user', text: message }]
  const lead = `הכותב מגיב על אחת ההערות שלך:\n${findingAsText(f)}${f.decision?.trim() ? `\n(הוחלט עד עכשיו: ${f.decision.trim()})` : ''}\n\nהתגובה שלו:\n`
  const tail =
    '\n\n(ענה לו על ההערה הזו בלבד, כמו עורך שמדבר עם כותב: אם הוא צודק או מסביר שזה מכוון, קבל את זה; אם לא, הסבר בכנות למה ההערה עדיין נכונה, ואפשר להציע דרך שלישית. בשדה decision רשום מה הוחלט עד עכשיו.)'
  return turns.map((t, i) => (i === 0 ? { ...t, text: lead + t.text } : t)).map((t, i, all) => (i === all.length - 1 ? { ...t, text: t.text + tail } : t))
}

/** Reads Claude's answer about a comment. Not JSON: the words are the answer, nothing decided. */
export function parseReply(json: string): { reply: string; decision: string } {
  try {
    const o = JSON.parse(json)
    return { reply: String(o?.reply ?? '').trim(), decision: String(o?.decision ?? '').trim() }
  } catch {
    return { reply: json.trim(), decision: '' }
  }
}

/** The answer's words while it is still being written (the JSON is not finished yet) */
export function partialReply(partial: string): string {
  const m = /"reply"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(partial)
  if (!m) return ''
  let body = m[1]
  for (let cut = 0; cut < 6; cut++) {
    try {
      return JSON.parse(`"${body}"`)
    } catch {
      body = body.slice(0, -1) // a half-written escape at the end
    }
  }
  return ''
}

// ---------------------------------------------------------------------------
// The workshop (feature 22)
// ---------------------------------------------------------------------------

/** A writing prompt waiting to be written: from the writer, imported, or suggested by Claude */
export interface ExercisePrompt {
  id: string
  text: string
  /** Where it came from: 'mine' | 'claude' | 'import' */
  source: 'mine' | 'claude' | 'import'
  at: number
}

export interface Exercise {
  id: string
  title: string
  /** What the writer was asked to write */
  prompt: string
  /** Word file name inside the workshop's "תרגילים" folder */
  file: string
  created: number
  updated: number
  words: number
  reviews: Review[]
}

export interface Workshop {
  path: string
  exercises: Exercise[]
  prompts: ExercisePrompt[]
}

export const WORKSHOP_FILE = 'סדנה.json'
export const EXERCISES_DIR = 'תרגילים'

/** Splits pasted text into prompts: one per paragraph or numbered/bulleted line */
export function splitPrompts(text: string): string[] {
  const lines = text.split(/\r?\n/)
  const out: string[] = []
  let cur: string[] = []
  const flush = () => {
    const t = cur.join(' ').trim()
    if (t) out.push(t)
    cur = []
  }
  for (const line of lines) {
    const t = line.trim()
    if (!t) {
      flush()
      continue
    }
    const bullet = /^(?:\d+[.)]|[-*•])\s+/.exec(t)
    if (bullet) {
      flush()
      cur.push(t.slice(bullet[0].length))
    } else cur.push(t)
  }
  flush()
  return out
}

/** Asks Claude for new writing prompts */
export function promptIdeasMessage(theme: string, count: number, avoid: string[]): string {
  return `הצע ${count} תרגילי כתיבה קצרים לכותב פרוזה בעברית${theme.trim() ? `, בנושא או במיקוד הזה: ${theme.trim()}` : ''}.
כל תרגיל במשפט או שניים: מה לכתוב, ואילוצים אם יש (נקודת מבט, אורך, מגבלה).
${avoid.length ? `אל תחזור על התרגילים האלה:\n${avoid.slice(0, 30).map((a) => `- ${a}`).join('\n')}\n` : ''}ענה ברשימה בלבד, תרגיל בכל שורה, בלי מספור ובלי הקדמה.`
}

/** A title for an exercise from its prompt: the first words */
export function titleFromPrompt(prompt: string): string {
  const words = prompt.trim().split(/\s+/).slice(0, 6).join(' ')
  return words.replace(/[.,:;!?]+$/, '') || 'תרגיל'
}

// ---------------------------------------------------------------------------
// Round 16: follow-ups see the text as it was reviewed, plus what the writer changed since
// ---------------------------------------------------------------------------

const SNAPSHOT_MAX = 600_000

/** The texts to keep with a new review (without the original's paragraphs, which stay in the PDF) */
export function snapshotTexts(texts: ReviewText[]): ReviewedText[] | undefined {
  const size = texts.reduce((n, t) => n + t.paras.reduce((m, p) => m + p.length, 0) + (t.notes ?? []).reduce((m, p) => m + p.length, 0), 0)
  if (size > SNAPSHOT_MAX) return undefined
  return texts.map((t) => ({ ...(t.id ? { id: t.id } : {}), title: t.title, paras: t.paras, ...(t.notes?.length ? { notes: t.notes } : {}), fmt: 1 as const }))
}

const CHANGES_MAX = 40_000
const q = (t: string) => `«${t.trim()}»`

/** What changed between the reviewed text and today's, paragraph by paragraph ('' when nothing changed) */
export function changesText(before: ReviewedText[], after: ReviewText[]): string {
  const out: string[] = []
  before.forEach((b, i) => {
    const a = (b.id ? after.find((x) => x.id === b.id) : undefined) ?? (!b.id ? after[i] : undefined)
    if (!a) {
      if (b.id) out.push(`[${b.title}] הפרק כבר לא בספר.`)
      return
    }
    const lines: string[] = []
    const oldParas = [...b.paras, ...(b.notes ?? []).map((n, k) => `[^${k + 1}] ${n}`)]
    // a review from before the emphasis marks: today's text is compared without them, so they do not show as changes
    const newParas = [...(b.fmt ? a.paras : a.paras.map(plainOf)), ...(a.notes ?? []).map((n, k) => `[^${k + 1}] ${n}`)]
    for (const p of diffTexts(oldParas, newParas).paragraphs) {
      if (p.kind === 'same') continue
      const was = p.pieces.filter((x) => x.kind !== 'added').map((x) => x.text).join('')
      const now = p.pieces.filter((x) => x.kind !== 'removed').map((x) => x.text).join('')
      if (p.kind === 'changed') lines.push(`לפני: ${q(was)}\nאחרי: ${q(now)}`)
      else if (p.kind === 'removed') lines.push(`נמחק: ${q(was)}`)
      else if (now.trim()) lines.push(`נוסף: ${q(now)}`)
    }
    if (lines.length) out.push(`[${a.title}]\n${lines.join('\n\n')}`)
  })
  let text = out.join('\n\n')
  if (text.length > CHANGES_MAX) text = text.slice(0, CHANGES_MAX) + '\n…(ויש עוד שינויים)'
  return text
}

/**
 * A follow-up request: the text as reviewed (so the cached context is the same one Claude reviewed),
 * and what changed since. Reviews from before round 16 kept no copy: then today's text is sent, marked as such.
 */
export function followUpRequest(req: ReviewRequest, rv: Pick<Review, 'reviewed' | 'scope'>): ReviewRequest {
  if (rv.scope === 'selection') return req
  if (!rv.reviewed?.length) return { ...req, textIsCurrent: true }
  const texts: ReviewText[] = rv.reviewed.map((t, i) => {
    const now = (t.id ? req.texts.find((x) => x.id === t.id) : req.texts[i]) ?? undefined
    return { ...t, ...(now?.source ? { source: now.source } : {}) }
  })
  const changes = changesText(rv.reviewed, req.texts)
  return { ...req, texts, ...(changes ? { changes } : {}) }
}

/** Put before the writer's message in a follow-up, so Claude knows the text moved on (and why) */
export function changesNote(req: ReviewRequest): string {
  if (req.changes)
    return `מאז הביקורת הכותב שינה את הטקסט, בדרך כלל בעקבות ההערות שלך. הטקסט שלמעלה הוא הגרסה שעליה כתבת את הביקורת, ואלה השינויים מאז:\n${req.changes}\n\n(התייחס לשינויים: אם תיקון עונה על הערה, אמור זאת ותגיד אם הוא עובד. אל תתנצל על הערה רק כי המשפט שלה כבר לא מופיע.)\n\n`
  if (req.textIsCurrent)
    return '(שים לב: הטקסט שלמעלה הוא הגרסה של היום. ייתכן שהכותב כבר תיקן בעקבות ההערות שלך, אז משפט מהערה שלא מופיע בו כנראה תוקן, ואין צורך להתנצל עליו.)\n\n'
  return ''
}
