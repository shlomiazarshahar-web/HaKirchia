// Feature 39: the interface in Hebrew, English and Russian.
import { describe, expect, it, afterEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { setLocale, tx, txData } from '../src/shared/i18n'
import en from '../src/shared/locales/en.json'
import ru from '../src/shared/locales/ru.json'

afterEach(() => setLocale('he'))

describe('tx', () => {
  it('shows the Hebrew text with the Hebrew interface, filling the places', () => {
    setLocale('he')
    expect(tx('{0} פרקים', 3)).toBe('3 פרקים')
    expect(tx('שמירה')).toBe('שמירה')
  })
  it('translates, and chooses plural forms by the number', () => {
    setLocale('en')
    expect(tx('{0} פרקים', 1)).toBe('1 chapter')
    expect(tx('{0} פרקים', 5)).toBe('5 chapters')
    expect(tx('{0} מילים בפרק', '1,234')).toBe('1,234 words in the chapter')
    setLocale('ru')
    expect(tx('{0} פרקים', 1)).toBe('1 глава')
    expect(tx('{0} פרקים', 3)).toBe('3 главы')
    expect(tx('{0} פרקים', 11)).toBe('11 глав')
    expect(tx('{0} פרקים', 21)).toBe('21 глава')
  })
  it('keeps a text it has no translation for, and translates known data words', () => {
    setLocale('en')
    expect(tx('טקסט שאין לו תרגום {0}', 'x')).toBe('טקסט שאין לו תרגום x')
    expect(txData('מה עובד')).toBe('What works')
    expect(txData('שם של דמות')).toBe('שם של דמות')
  })
})

/** Every tx('…') in the code, as the text the code passes at run time */
function sourceKeys(): Set<string> {
  const keys = new Set<string>()
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.tsx?$/.test(n)) {
        const s = readFileSync(p, 'utf8')
        for (const m of s.matchAll(/\btx\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(JSON.parse('"' + m[1].replace(/\\'/g, "'").replace(/"/g, '\\"') + '"'))
      }
    }
  }
  walk(join(__dirname, '../src'))
  keys.delete('נשמרו {0} פרקים') // the example in i18n.ts
  return keys
}

describe('translations', () => {
  const keys = sourceKeys()
  const places = (s: string) => [...new Set([...s.matchAll(/\{(\d+)/g)].map((m) => m[1]))].sort().join(',')
  for (const [name, dict] of [['en', en], ['ru', ru]] as const) {
    it(`${name}: every text in the interface has a translation`, () => {
      const missing = [...keys].filter((k) => !(k in dict))
      expect(missing).toEqual([])
    })
    it(`${name}: every translation keeps the same places ({0}, {1}…)`, () => {
      const bad = Object.entries(dict as Record<string, string>).filter(([k, v]) => places(k) !== places(v))
      expect(bad).toEqual([])
    })
  }
})
