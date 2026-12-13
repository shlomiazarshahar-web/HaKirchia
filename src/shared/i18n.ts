// Feature 39: the app's interface in Hebrew, English or Russian.
// Every text the writer sees is written in Hebrew in the code and passes through tx(). The Hebrew
// text itself is the key: en.json / ru.json map it to the translation. A text with no translation
// (or the Hebrew interface) shows the Hebrew as it is.
//   tx('נשמרו {0} פרקים', n)  ->  "Saved {0} chapters"
// Plural forms: a translation can hold {0|one|other} (English) or {0|one|few|many} (Russian); the
// form is chosen by the number given for {0} (Intl.PluralRules).
// The language is chosen once per run: changing it in the settings restarts the app.
import en from './locales/en.json'
import ru from './locales/ru.json'

export type Locale = 'he' | 'en' | 'ru'
export const LOCALES: { id: Locale; name: string; dir: 'rtl' | 'ltr' }[] = [
  { id: 'he', name: 'עברית', dir: 'rtl' },
  { id: 'en', name: 'English', dir: 'ltr' },
  { id: 'ru', name: 'Русский', dir: 'ltr' }
]
const DICTS: Record<Locale, Record<string, string>> = { he: {}, en, ru }

let locale: Locale = 'he'
// In the window, the language comes from the preload (asked from the app before the page loaded)
{
  const w = (globalThis as { api?: { locale?: unknown } }).api
  if (w && isLocaleValue(w.locale)) locale = w.locale
}
function isLocaleValue(v: unknown): v is Locale {
  return v === 'he' || v === 'en' || v === 'ru'
}

export const isLocale = isLocaleValue
export function setLocale(l: unknown): void {
  locale = isLocale(l) ? l : 'he'
}
export const getLocale = (): Locale => locale
export const isRtl = (): boolean => locale === 'he'
/** 'rtl' or 'ltr', for the window and for text that follows the interface */
export const uiDir = (): 'rtl' | 'ltr' => (locale === 'he' ? 'rtl' : 'ltr')

const PLURAL_ORDER = ['one', 'few', 'many', 'other']
const rulesCache = new Map<Locale, Intl.PluralRules>()
function pluralForm(n: number, forms: string[]): string {
  if (forms.length === 1) return forms[0]
  let r = rulesCache.get(locale)
  if (!r) rulesCache.set(locale, (r = new Intl.PluralRules(locale)))
  const cat = r.select(n)
  // English: one|other. Russian: one|few|many (fractions use "few", like "2,5 главы")
  if (forms.length === 2) return cat === 'one' ? forms[0] : forms[1]
  const i = PLURAL_ORDER.indexOf(cat)
  return forms[i === 3 ? 1 : Math.min(i, forms.length - 1)]
}

/** The text in the interface language. `he` is the Hebrew text (the key); {0}, {1}… are replaced by args. */
export function tx(he: string, ...args: unknown[]): string {
  const s = locale === 'he' ? he : (DICTS[locale][he] ?? he)
  if (!args.length && !s.includes('{')) return s
  return s.replace(/\{(\d+)(?:\|([^{}]*))?\}/g, (m, i: string, forms?: string) => {
    const k = Number(i)
    if (k >= args.length) return m
    const v = args[k]
    if (forms !== undefined) return pluralForm(typeof v === 'number' ? v : Number(String(v).replace(/[^\d.-]/g, '')), forms.split('|'))
    return String(v)
  })
}

/** For a text that comes from data and may be one of the app's own words (a status, a default name) */
export const txData = (s: string): string => (locale === 'he' ? s : (DICTS[locale][s] ?? s))

/** For numbers, dates and times in the interface language */
export const intlLocale = (): string => (locale === 'he' ? 'he-IL' : locale === 'ru' ? 'ru-RU' : 'en-US')
