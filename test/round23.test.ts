// Feature 80 (v3.2.0): Claude on the writer's subscription, through Claude Code (`claude -p`).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CcStream, isSubscription, parseAuthStatus, transcriptPrompt } from '../src/shared/claudecode'
import { addUsage, normalizeAi, usageText } from '../src/shared/review'

// the main process's review calls, on the subscription (the default)
vi.mock('electron', () => ({ app: { getPath: () => tmpdir() }, safeStorage: { isEncryptionAvailable: () => false } }))
vi.mock('../src/main/settings', () => ({ getSettings: () => ({ ai: { effort: 'medium', r17: true } }) }))

describe('the request as one prompt', () => {
  it('sends a single message as it is', () => {
    expect(transcriptPrompt([{ role: 'user', content: [{ type: 'text', text: 'א' }, { type: 'text', text: 'ב' }] }])).toBe('א\n\nב')
  })
  it('keeps the first message first, marks who said what, and puts the new message last', () => {
    const p = transcriptPrompt([
      { role: 'user', content: 'הטקסט והבקשה' },
      { role: 'assistant', content: 'הביקורת' },
      { role: 'user', content: 'תגובה ראשונה' },
      { role: 'assistant', content: 'תשובה' },
      { role: 'user', content: 'שאלה חדשה' }
    ])
    expect(p.startsWith('הטקסט והבקשה\n')).toBe(true)
    expect(p).toContain('<התשובה_שלך>\nהביקורת\n</התשובה_שלך>')
    expect(p).toContain('<הכותב>\nתגובה ראשונה\n</הכותב>')
    expect(p.trimEnd().endsWith('שאלה חדשה')).toBe(true)
    expect(p.indexOf('תשובה\n')).toBeLessThan(p.indexOf('שאלה חדשה'))
  })
})

describe('Claude Code sign-in state', () => {
  it('reads `claude auth status`', () => {
    expect(parseAuthStatus('{"loggedIn": false, "authMethod": "none"}')).toMatchObject({ loggedIn: false })
    expect(parseAuthStatus('noise {"loggedIn": true, "authMethod": "claude.ai", "email": "a@b.c", "subscriptionType": "max"}')).toEqual({ loggedIn: true, method: 'claude.ai', email: 'a@b.c', plan: 'max' })
    expect(parseAuthStatus('not json').loggedIn).toBe(false)
  })
  it('tells a Console (pay per use) sign-in from a subscription', () => {
    expect(isSubscription('claude.ai')).toBe(true)
    expect(isSubscription(undefined)).toBe(true)
    expect(isSubscription('console')).toBe(false)
    expect(isSubscription('api_key')).toBe(false)
  })
})

describe("reading Claude Code's stream", () => {
  it('shows the JSON as it is written, and returns the structured answer', () => {
    const s = new CcStream(true)
    const seen: string[] = []
    for (const line of readFileSync(join(__dirname, 'fixtures/cc-stream.jsonl'), 'utf8').split('\n')) if (line && s.feed(line)) seen.push(s.snapshot)
    expect(seen).toEqual(['{"summary":"שלום', '{"summary":"שלום עולם","findings":[]}'])
    const out = s.outcome(0)
    expect(out.ok).toBe(true)
    if (out.ok) {
      expect(JSON.parse(out.text)).toEqual({ summary: 'שלום עולם', findings: [] })
      expect(out.model).toBe('claude-opus-5-5')
      expect(out.usage).toEqual({ input: 10, output: 5, cost: 0, sub: true })
    }
  })
  it("knows the subscription's limit, with the time it resets", () => {
    const s = new CcStream(true)
    s.feed(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1766070000 } }))
    s.feed(JSON.stringify({ type: 'result', is_error: true, result: "You've hit your limit · resets 3pm" }))
    expect(s.outcome(1)).toEqual({ ok: false, problem: { kind: 'limit', resetsAt: 1766070000, resetText: '3pm' } })
    const t = new CcStream(false)
    t.feed(JSON.stringify({ type: 'result', is_error: true, api_error_status: 429, result: 'API Error: Request rejected (429)' }))
    expect(t.outcome(1)).toMatchObject({ ok: false, problem: { kind: 'limit' } })
  })
  it('knows when Claude Code is not signed in', () => {
    const s = new CcStream(false)
    s.feed(JSON.stringify({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' }))
    expect(s.outcome(1)).toEqual({ ok: false, problem: { kind: 'login' } })
  })
  it('returns plain text when there is no schema', () => {
    const s = new CcStream(false)
    s.feed(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } }))
    expect(s.feed(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'שלום' } } }))).toBe(true)
    s.feed(JSON.stringify({ type: 'result', is_error: false, result: 'שלום', usage: { input_tokens: 3, output_tokens: 1 } }))
    expect(s.outcome(0)).toMatchObject({ ok: true, text: 'שלום' })
  })
})

describe('settings and costs', () => {
  it('runs on the subscription by default, and keeps the choice of the key', () => {
    expect(normalizeAi(undefined).engine).toBe('sub')
    expect(normalizeAi({ engine: 'api' } as never).engine).toBe('api')
    expect(normalizeAi({ model: 'claude-opus-5-5' } as never).engine).toBe('sub')
  })
  it('says "on the subscription" instead of a price', () => {
    expect(usageText({ cost: 0, sub: true })).toBe('על חשבון המנוי')
    expect(usageText({ cost: 0.4 })).toBe('$0.40')
    expect(addUsage({ input: 1, output: 1, cost: 0.2 }, { input: 1, output: 1, cost: 0, sub: true })).toEqual({ input: 2, output: 2, cost: 0.2, sub: true })
  })
})

// A stand-in for Claude Code: writes what it got, and answers like `claude -p --output-format stream-json`
describe.skipIf(process.platform === 'win32')('running Claude Code', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'hk-cc-'))
    const fake = join(dir, 'claude')
    writeFileSync(
      fake,
      `#!/usr/bin/env node
const fs = require('fs')
let input = ''
process.stdin.on('data', (d) => (input += d))
process.stdin.on('end', () => {
  const args = process.argv.slice(2)
  const sys = fs.readFileSync(args[args.indexOf('--system-prompt-file') + 1], 'utf8')
  fs.writeFileSync(${JSON.stringify(join(dir, 'got.json'))}, JSON.stringify({ args, input, sys, key: process.env.ANTHROPIC_API_KEY ?? null, mds: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, cwd: process.cwd() }))
  if (input.includes('LIMIT')) {
    console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1766070000 } }))
    console.log(JSON.stringify({ type: 'result', is_error: true, result: 'limit' }))
    process.exit(1)
  }
  const ev = (event) => console.log(JSON.stringify({ type: 'stream_event', event }))
  console.log(JSON.stringify({ type: 'system', subtype: 'init', model: args[args.indexOf('--model') + 1] }))
  ev({ type: 'message_start', message: {} })
  ev({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', name: 'StructuredOutput', input: {} } })
  ev({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"summary":"טוב","findings":[]}' } })
  console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: { summary: 'טוב', findings: [] }, usage: { input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 20 } }))
})
`
    )
    chmodSync(fake, 0o755)
    process.env.HAKIRCHIA_CLAUDE_PATH = fake
    process.env.ANTHROPIC_API_KEY = 'sk-ant-should-not-be-used'
  })
  afterAll(() => {
    delete process.env.HAKIRCHIA_CLAUDE_PATH
    delete process.env.ANTHROPIC_API_KEY
    rmSync(dir, { recursive: true, force: true })
  })

  it('sends the prompt through stdin with no tools, without the API key, and reads the answer', async () => {
    const cc = await import('../src/main/claudecode')
    const progress: string[] = []
    const r = await cc.ask(
      { system: 'הנחיות הביקורת', messages: [{ role: 'user', content: 'פרק ארוך '.repeat(5000) }], model: 'claude-opus-5-5', effort: 'medium', schema: { type: 'object', properties: { summary: { type: 'string' } } } },
      'job1',
      (s) => progress.push(s)
    )
    expect(JSON.parse(r.text)).toEqual({ summary: 'טוב', findings: [] })
    expect(r.usage).toEqual({ input: 150, output: 20, cost: 0, sub: true })
    const got = JSON.parse(readFileSync(join(dir, 'got.json'), 'utf8'))
    expect(got.key).toBeNull()
    expect(got.mds).toBe('1')
    expect(got.sys).toBe('הנחיות הביקורת')
    expect(got.input.length).toBeGreaterThan(40000)
    expect(got.args).toEqual(expect.arrayContaining(['-p', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--model', 'claude-opus-5-5', '--effort', 'medium', '--json-schema']))
    expect(got.args).not.toContain('--bare')
    expect(got.cwd).toContain('hakirchia-claude')
    expect(progress.at(-1)).toBe('{"summary":"טוב","findings":[]}')
  })

  it('a review, and a reply after it, go through Claude Code with the review\'s shape and depth', async () => {
    const ai = await import('../src/main/ai')
    const wc = { isDestroyed: () => false, send: () => undefined } as never
    const req = { scope: 'chapter' as const, texts: [{ id: 'c1', title: 'פרק', paras: ['שורה ראשונה'] }], kinds: [{ name: 'הגהה', prompt: 'טעויות' }], bookTitle: 'ספר', model: 'claude-opus-5-5' as const, effort: 'high' as const }
    const r = await ai.review(wc, 'j3', req)
    expect(r.usage.sub).toBe(true)
    let got = JSON.parse(readFileSync(join(dir, 'got.json'), 'utf8'))
    expect(got.input).toContain('שורה ראשונה')
    expect(got.args[got.args.indexOf('--effort') + 1]).toBe('high')
    expect(JSON.parse(got.args[got.args.indexOf('--json-schema') + 1]).properties).toHaveProperty('findings')
    expect(got.sys).toContain('הכריכייה')
    const rv = { summary: 'ס', findings: [{ id: 'f', kind: 'הגהה', quote: 'שורה', comment: 'הערה מוקדמת', status: 'open' as const }], model: r.model, effort: 'high' as const }
    const { model: _m, effort: _e, ...followReq } = req
    await ai.findingReply(wc, 'j4', followReq, rv, rv.findings[0], 'זה מכוון')
    got = JSON.parse(readFileSync(join(dir, 'got.json'), 'utf8'))
    expect(got.input.indexOf('שורה ראשונה')).toBeLessThan(got.input.indexOf('הערה מוקדמת'))
    expect(got.input).toContain('<התשובה_שלך>')
    expect(got.input).toContain('זה מכוון')
    expect(got.args[got.args.indexOf('--effort') + 1]).toBe('high')
  })

  it("stops at the subscription's limit with a clear message, and does not switch to the key", async () => {
    const cc = await import('../src/main/claudecode')
    await expect(cc.ask({ system: 's', messages: [{ role: 'user', content: 'LIMIT' }], model: 'claude-opus-5-5' }, 'job2', () => undefined)).rejects.toMatchObject({ code: 'limit', resetsAt: 1766070000 })
  })
})

describe('feature 81: open a character page from its name', async () => {
  const { pageForName } = await import('../src/shared/background')
  const pages = [
    { id: 'n', kind: 'character' as const, names: ['נועה', 'נוּעָה הקטנה'] },
    { id: 'k', kind: 'place' as const, names: ['קיושי', 'Kyoshi Island'] }
  ]
  it('finds the page by its name or another name, with niqqud, prefixes and punctuation', () => {
    expect(pageForName(pages, 'נועה')?.id).toBe('n')
    expect(pageForName(pages, 'נוֹעָה,')?.id).toBe('n')
    expect(pageForName(pages, 'ולנועה')?.id).toBe('n')
    expect(pageForName(pages, 'נועה הקטנה')?.id).toBe('n')
    expect(pageForName(pages, 'kyoshi island')?.id).toBe('k')
  })
  it('offers nothing for other words', () => {
    expect(pageForName(pages, 'נועם')).toBeNull()
    expect(pageForName(pages, '')).toBeNull()
    expect(pageForName([], 'נועה')).toBeNull()
  })
})
