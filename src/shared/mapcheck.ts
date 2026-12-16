// Round 20 (feature 23, maps part B): Claude compares the map with the book's text, with the writer's
// own API key. The window gathers what the map says (places, terrain, distances, journeys) and the
// paragraphs that name a place; Claude answers with the contradictions it finds. Prompts stay Hebrew
// (like the review); the answer comes in the interface language.

import { getLocale } from './i18n'
import { matchAll, type ChapterText } from './background'
import {
  biomeAt,
  direction,
  heightAt,
  journeyLegs,
  lineDistance,
  MAP_H,
  MAP_W,
  shownDistance,
  travelDays,
  unitsToKm,
  type Biome,
  type MapDoc,
  type MapFinding,
  type PinSym,
  type TravelMode
} from './maps'
import { costOf } from './review'

export interface MapCheckRequest {
  facts: string
  passages: string
}

const BIOME_HE: Record<Biome, string> = {
  none: '',
  grass: 'אחו / ערבה ירוקה',
  forest: 'יער נשיר',
  pine: 'יער מחטני',
  jungle: "ג'ונגל",
  steppe: 'ערבה יבשה',
  desert: 'מדבר',
  snow: 'שלג וקרח',
  swamp: 'ביצה'
}
const SYM_HE: Record<PinSym, string> = { dot: 'מקום', city: 'עיר', village: 'כפר', fort: 'מבצר', tower: 'מגדל', port: 'נמל', ruin: 'חורבה', cave: 'מערה', bridge: 'גשר' }
const DIR_HE = { N: 'צפון', NE: 'צפון־מזרח', E: 'מזרח', SE: 'דרום־מזרח', S: 'דרום', SW: 'דרום־מערב', W: 'מערב', NW: 'צפון־מערב' } as const
const MODE_HE: Record<TravelMode, string> = { foot: 'ברגל', horse: 'ברכיבה', ship: 'בהפלגה' }

export interface NamedPlace {
  pinId: string
  name: string
  /** All the names the text may use (the page's name and its other names) */
  names: string[]
}

/** What the map says, in words, for Claude */
export function mapFacts(doc: MapDoc, places: NamedPlace[], journeyNames: Map<string, string>, chapterTitle: (id: string) => string | undefined): string {
  const unit = doc.scale.unit === 'mi' ? 'מייל' : 'ק"מ'
  const dist = (units: number) => `${shownDistance(unitsToKm(units, doc.scale), doc.scale)} ${unit}`
  const pins = new Map(doc.pins.map((p) => [p.id, p]))
  const lines: string[] = []
  lines.push(`המפה: "${doc.name}". צפון למעלה. רוחב המפה ${dist(MAP_W)}, גובהה ${dist(MAP_H)}.`)
  lines.push('')
  lines.push('מקומות על המפה:')
  const rivers = doc.lines.filter((l) => l.k === 'river')
  for (const pl of places) {
    const p = pins.get(pl.pinId)
    if (!p) continue
    const v = heightAt(doc.heights, p.x, p.y)
    const land = (v - doc.sea) / (1 - doc.sea)
    const traits: string[] = []
    if (v < doc.sea) traits.push('בתוך הים')
    else {
      traits.push(land > 0.6 ? 'בין הרים גבוהים' : land > 0.4 ? 'באזור גבעות' : 'בשפלה')
      const coast = [0, 1, 2, 3, 4, 5, 6, 7].some((k) => heightAt(doc.heights, p.x + Math.cos((k * Math.PI) / 4) * 7, p.y + Math.sin((k * Math.PI) / 4) * 7) < doc.sea)
      if (coast) traits.push('על חוף הים')
      const b = BIOME_HE[biomeAt(doc.biomes, p.x, p.y)]
      if (b) traits.push(`סביבה: ${b}`)
    }
    if (rivers.some((r) => lineDistance(r.pts, p.x, p.y) < 6)) traits.push('על נהר')
    const where = `${dist(p.x)} מהקצה המערבי, ${dist(p.y)} מהקצה הצפוני`
    const other = pl.names.filter((n) => n !== pl.name)
    lines.push(`- ${pl.name}${other.length ? ` (נקרא גם: ${other.join(', ')})` : ''} [${SYM_HE[p.sym]}]: ${traits.join('; ')}. מיקום: ${where}.`)
  }
  // distances and directions between places: all pairs when few, otherwise each with its nearest
  const placed = places.filter((p) => pins.has(p.pinId))
  const pairs = new Set<string>()
  for (const a of placed) {
    const pa = pins.get(a.pinId)!
    const others = placed.filter((b) => b !== a).sort((x, y) => Math.hypot(pins.get(x.pinId)!.x - pa.x, pins.get(x.pinId)!.y - pa.y) - Math.hypot(pins.get(y.pinId)!.x - pa.x, pins.get(y.pinId)!.y - pa.y))
    for (const b of placed.length <= 16 ? others : others.slice(0, 5)) {
      const key = [a.pinId, b.pinId].sort().join('|')
      pairs.add(key)
    }
  }
  if (pairs.size) {
    lines.push('')
    lines.push('מרחקים וכיוונים בקו אוויר:')
    const nameOf = new Map(placed.map((p) => [p.pinId, p.name]))
    for (const key of pairs) {
      const [ia, ib] = key.split('|')
      const a = pins.get(ia)!
      const b = pins.get(ib)!
      lines.push(`- ${nameOf.get(ia)} ← ${nameOf.get(ib)}: ${dist(Math.hypot(a.x - b.x, a.y - b.y))}; ${nameOf.get(ib)} נמצא ב${DIR_HE[direction(a.x, a.y, b.x, b.y)]} של ${nameOf.get(ia)}.`)
    }
  }
  const named = new Map(places.map((p) => [p.pinId, p.name]))
  const journeys = doc.journeys.filter((j) => j.stops.length > 1)
  if (journeys.length) {
    lines.push('')
    lines.push('מסעות של דמויות (כפי שסומנו על המפה):')
    for (const j of journeys) {
      const speed = doc.scale.speeds[j.mode]
      lines.push(`- ${journeyNames.get(j.id) ?? 'דמות'}, ${MODE_HE[j.mode]} (${speed} ק"מ ביום):`)
      for (const leg of journeyLegs(j, doc.pins, doc.lines)) {
        const km = unitsToKm(leg.len, doc.scale)
        const ch = leg.chapterId ? chapterTitle(leg.chapterId) : undefined
        lines.push(`  · ${named.get(leg.from.id) ?? leg.from.name ?? '?'} ← ${named.get(leg.to.id) ?? leg.to.name ?? '?'}${ch ? ` (מגיע ב"${ch}")` : ''}: ${dist(leg.len)} בדרך, כ־${travelDays(km, speed)} ימים`)
      }
    }
  }
  const regions = doc.labels.filter((l) => l.k !== 'note' && l.text.trim())
  if (regions.length) {
    lines.push('')
    lines.push('שמות אזורים וימים על המפה:')
    for (const l of regions) lines.push(`- "${l.text.trim()}" (${l.k === 'sea' ? 'ים' : 'אזור'}), ${dist(l.x)} מהקצה המערבי, ${dist(l.y)} מהקצה הצפוני`)
  }
  return lines.join('\n')
}

/**
 * The paragraphs that name a place (with the paragraph before and after, where travel is often told),
 * chapter by chapter, up to `budget` characters. `cut` says the text did not all fit.
 */
export function mapPassages(chapters: (ChapterText & { title: string })[], names: string[], budget = 150000): { text: string; cut: boolean } {
  const qs = names.map((n) => n.trim()).filter(Boolean)
  if (!qs.length) return { text: '', cut: false }
  const parts: string[] = []
  let used = 0
  let cut = false
  for (const ch of chapters) {
    const keep = new Set<number>()
    ch.paras.forEach((t, i) => {
      if (matchAll(t, qs).length) for (let k = i - 1; k <= i + 1; k++) if (k >= 0 && k < ch.paras.length && ch.paras[k].trim()) keep.add(k)
    })
    if (!keep.size) continue
    const idx = [...keep].sort((a, b) => a - b)
    let body = ''
    let last = -2
    for (const i of idx) {
      body += (last >= 0 && i !== last + 1 ? '[…]\n' : '') + ch.paras[i] + '\n'
      last = i
    }
    const block = `<פרק id="${ch.id}" שם="${ch.title.replace(/"/g, "'")}">\n${body}</פרק>\n`
    if (used + block.length > budget) {
      cut = true
      break
    }
    parts.push(block)
    used += block.length
  }
  return { text: parts.join('\n'), cut }
}

const ANSWER_LANG: Record<string, string> = { en: '\nכתוב את summary, problem ו־suggestion באנגלית (שם המקום והציטוט נשארים כמו בטקסט).', ru: '\nכתוב את summary, problem ו־suggestion ברוסית (שם המקום והציטוט נשארים כמו בטקסט).' }

export function mapCheckSystem(): string {
  return `אתה עורך ספרותי שבודק עקביות בין ספר פנטזיה לבין המפה של העולם שלו. הכותב צייר מפה בתוכנה "הכריכייה" ומבקש לדעת איפה המפה והטקסט סותרים זה את זה.
מה לחפש:
- כיוונים: הטקסט אומר שמקום נמצא מצפון למקום אחר, והמפה מראה אחרת.
- מרחקים וזמני מסע: הדמויות עוברות מרחק בזמן שלא מתאים למרחק במפה ולאמצעי התנועה (למשל יום רכיבה ל־300 ק"מ).
- פני שטח וסביבה: הטקסט מתאר מדבר, שלג, יער, הרים, חוף או נהר, והמפה מראה סביבה אחרת במקום הזה.
- סדר המקומות במסע: דמות מגיעה ממקום א' למקום ב' בדרך שלא מתאימה למפה (למשל עוברת דרך מקום שנמצא בכיוון ההפוך).
- מקומות שהטקסט מציין שהם ליד ים, נהר או גבול, והמפה לא.
כללים:
- כתוב רק סתירות אמיתיות שאפשר להצביע עליהן בטקסט. אל תמציא בעיות, ואל תעיר על מה שהטקסט לא אומר במפורש. אם אין סתירות, החזר רשימה ריקה ו־summary קצר שאומר זאת.
- quote: העתקה מדויקת של מילים רצופות מתוך הפרק (עד כ־20 מילים), כולל ניקוד ופיסוק, כדי שהתוכנה תקפוץ אליהן.
- chapter_id: ה־id של הפרק שממנו הציטוט, בדיוק כפי שמופיע בתג <פרק>.
- fix: "map" אם כנראה המפה צריכה להשתנות, "text" אם הטקסט, "either" אם אפשר כל אחד.
- suggestion: מה לשנות, במשפט או שניים.
- המרחקים במפה מקורבים: אל תעיר על הבדלים קטנים (פחות מכשליש).${ANSWER_LANG[getLocale()] ?? ''}`
}

export function mapCheckMessage(req: MapCheckRequest): string {
  return `<מפה>\n${req.facts}\n</מפה>\n\n<קטעים_מהספר>\n${req.passages}\n</קטעים_מהספר>\n\nמצא את הסתירות בין המפה לטקסט.`
}

export const MAP_CHECK_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'משפט או שניים: כמה המפה והטקסט מתאימים, ומה העיקר' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          place: { type: 'string', description: 'שם המקום או הדמות שהסתירה עוסקת בה' },
          chapter_id: { type: 'string' },
          quote: { type: 'string' },
          problem: { type: 'string' },
          suggestion: { type: 'string' },
          fix: { type: 'string', enum: ['map', 'text', 'either'] }
        },
        required: ['place', 'chapter_id', 'quote', 'problem', 'suggestion', 'fix'],
        additionalProperties: false
      }
    }
  },
  required: ['summary', 'findings'],
  additionalProperties: false
} as const

/** Claude's answer, read leniently */
export function parseMapCheck(json: string, chapterIds: Set<string>): { summary: string; findings: MapFinding[] } {
  let raw: { summary?: unknown; findings?: unknown }
  try {
    raw = JSON.parse(json)
  } catch {
    const m = json.match(/\{[\s\S]*\}/)
    raw = m ? JSON.parse(m[0]) : {}
  }
  const findings: MapFinding[] = (Array.isArray(raw.findings) ? raw.findings : []).flatMap((f: Record<string, unknown>) => {
    if (!f || typeof f.problem !== 'string' || !f.problem.trim()) return []
    const ch = typeof f.chapter_id === 'string' && chapterIds.has(f.chapter_id) ? f.chapter_id : undefined
    return [
      {
        place: typeof f.place === 'string' ? f.place : '',
        chapterId: ch,
        quote: typeof f.quote === 'string' ? f.quote : '',
        problem: f.problem,
        suggestion: typeof f.suggestion === 'string' ? f.suggestion : '',
        fix: f.fix === 'map' || f.fix === 'text' ? f.fix : 'either'
      }
    ]
  })
  return { summary: typeof raw.summary === 'string' ? raw.summary : '', findings }
}

/** About what a check costs, in dollars: Hebrew is about 2.5 characters a token, plus the answer and its thinking */
export function estimateMapCheck(model: string, chars: number): number {
  return costOf(model, Math.round(chars / 2.5) + 1500, 9000)
}
