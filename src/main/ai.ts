// Writing review with Claude (feature 19), the main-process side: the writer's own API key (kept
// encrypted by Windows), and the calls to Claude. The window never sees the key.
import { tx } from '../shared/i18n'
import { app, safeStorage, type WebContents } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import Anthropic from '@anthropic-ai/sdk'
import type { BetaMessage, BetaMessageParam, BetaTextBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import { getSettings } from './settings'
import * as cc from './claudecode'
import { FIELDS_SCHEMA, fieldsMessage, fieldsSystem, type FieldsRequest, ASK_SCHEMA, askBookText, askSystem, READ_SCHEMA, readMessage, readSystem, type AskRequest, type ReadRequest } from '../shared/continuity'
import { MAP_CHECK_SCHEMA, mapCheckMessage, mapCheckSystem, type MapCheckRequest } from '../shared/mapcheck'
import { changesNote, costOf, modelOf, findingThreadMessages, normalizeAi, ANSWER_SCHEMA, parseReply, REPLY_FIELDS, promptIdeasMessage, reviewAsText, reviewMessage, systemPrompt, type AiSettings, type Engine, type ChatTurn, type Finding, type Review, type ReviewRequest, type Usage } from '../shared/review'

const keyFile = () => join(app.getPath('userData'), 'claude-key.bin')
let keyCache: string | null | undefined

async function readKey(): Promise<string | null> {
  if (keyCache !== undefined) return keyCache
  try {
    const buf = await fs.readFile(keyFile())
    keyCache = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8')
  } catch {
    keyCache = null
  }
  return keyCache
}

export interface KeyState {
  has: boolean
  /** The key's last characters, to recognise it */
  hint: string
}

export async function keyState(): Promise<KeyState> {
  const k = await readKey()
  return { has: !!k, hint: k ? `…${k.slice(-4)}` : '' }
}

/** Saves the key (encrypted with the Windows account), or forgets it (empty) */
export async function setKey(key: string): Promise<KeyState> {
  const k = key.trim()
  if (!k) {
    await fs.rm(keyFile(), { force: true })
    keyCache = null
  } else {
    const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(k) : Buffer.from(k, 'utf8')
    await fs.writeFile(keyFile(), data)
    keyCache = k
  }
  return keyState()
}

export function aiSettings(): AiSettings {
  return normalizeAi(getSettings().ai)
}

export async function client(): Promise<Anthropic> {
  const key = await readKey()
  if (!key) throw new Error(tx('עדיין לא הוגדר מפתח API. אפשר להגדיר אותו ב"הגדרות ביקורת".'))
  return new Anthropic({ apiKey: key, maxRetries: 2 })
}

/** Errors in words the writer understands */
export function errorText(e: unknown): string {
  if (e instanceof Anthropic.APIUserAbortError) return tx('בוטל')
  if (e instanceof Anthropic.AuthenticationError) return tx('המפתח לא התקבל. כדאי לבדוק שהעתקת אותו במלואו (מתחיל ב־sk-ant-).')
  if (e instanceof Anthropic.PermissionDeniedError) return tx('למפתח הזה אין הרשאה למודל שנבחר.')
  if (e instanceof Anthropic.RateLimitError) return tx('יותר מדי בקשות בזמן קצר, או שהגעת למגבלת השימוש בחשבון. כדאי לנסות שוב בעוד דקה.')
  if (e instanceof Anthropic.APIConnectionError) return tx('אין חיבור ל־Claude. כדאי לבדוק את החיבור לאינטרנט.')
  if (e instanceof Anthropic.BadRequestError) {
    const m = e.message.toLowerCase()
    if (m.includes('credit') || m.includes('billing')) return tx('אין מספיק קרדיט בחשבון ה־API. אפשר להוסיף ב־console.anthropic.com תחת Billing.')
    if (m.includes('too long') || m.includes('context')) return tx('הטקסט ארוך מדי לבקשה אחת. אפשר לבקר פרק אחד בכל פעם.')
    return tx('Claude לא קיבל את הבקשה: {0}', e.message)
  }
  if (e instanceof Anthropic.InternalServerError) return tx('Claude עמוס כרגע. כדאי לנסות שוב בעוד כמה דקות.')
  if (e instanceof Anthropic.APIError) return tx('שגיאה מ־Claude: {0}', e.message)
  return e instanceof Error ? e.message : String(e)
}

/** Is the key good? Asks Claude about the chosen model (no cost). */
export async function testKey(): Promise<string> {
  const c = await client()
  const m = await c.models.retrieve(aiSettings().model)
  return m.display_name ?? m.id
}

const jobs = new Map<string, AbortController>()

export function cancel(jobId: string): void {
  if (cc.cancel(jobId)) return
  jobs.get(jobId)?.abort()
}

type Body = Parameters<Anthropic['beta']['messages']['stream']>[0]

/** What a call used and cost. share: 0.5 for a batch (half price) */
function usageOf(msg: BetaMessage, share = 1): Usage {
  const u = msg.usage
  const cacheRead = u.cache_read_input_tokens ?? 0
  const cacheWrite = u.cache_creation_input_tokens ?? 0
  // round 17: writes kept an hour cost more than writes kept 5 minutes
  const write1h = Math.min(cacheWrite, u.cache_creation?.ephemeral_1h_input_tokens ?? 0)
  return { input: u.input_tokens + cacheRead + cacheWrite, output: u.output_tokens, cost: share * costOf(msg.model, u.input_tokens, u.output_tokens, cacheRead, cacheWrite - write1h, write1h) }
}

/**
 * Sends one request and streams it. Refusals go to another model on the server ("fallbacks");
 * if the account or model does not accept that, the same request is sent again without it.
 */
async function streamOnce(body: Body, jobId: string, onText: (snapshot: string) => void, engine?: Engine): Promise<{ text: string; usage: Usage; model: string }> {
  // feature 80: on the subscription (the default) unless the writer chose the key, or agreed to use it this once
  if ((engine ?? aiSettings().engine) === 'sub') return cc.ask(ccRequest(body), jobId, onText)
  const c = await client()
  const ctrl = new AbortController()
  jobs.set(jobId, ctrl)
  const run = async (withFallback: boolean) => {
    const req: Body = withFallback ? { ...body, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : body
    const stream = c.beta.messages.stream(req, { signal: ctrl.signal })
    let last = 0
    stream.on('text', (_d, snap) => {
      // at most a few updates a second to the window
      const now = Date.now()
      if (now - last > 120) {
        last = now
        onText(snap)
      }
    })
    return stream.finalMessage()
  }
  try {
    let msg
    try {
      msg = await run(true)
    } catch (e) {
      if (e instanceof Anthropic.BadRequestError && /fallback/i.test(e.message)) msg = await run(false)
      else throw e
    }
    if (msg.stop_reason === 'refusal') throw new Error(tx('Claude סירב להתייחס לטקסט הזה. אפשר לנסות קטע קצר יותר או ניסוח אחר של השאלה.'))
    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
    if (msg.stop_reason === 'max_tokens' && !text) throw new Error(tx('התשובה נקטעה. אפשר לנסות שוב עם טקסט קצר יותר.'))
    return { text, usage: usageOf(msg), model: msg.model }
  } catch (e) {
    throw new Error(errorText(e))
  } finally {
    jobs.delete(jobId)
  }
}

/** Feature 80: the same request, for Claude Code (which keeps its own cache and its own fallbacks) */
function ccRequest(body: Body): cc.CcRequest {
  const sys = body.system
  const system = typeof sys === 'string' ? sys : (sys ?? []).map((b) => b.text).join('\n\n')
  const format = body.output_config?.format as { type?: string; schema?: Record<string, unknown> } | undefined | null
  return {
    system,
    messages: body.messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: typeof m.content === 'string' ? m.content : (m.content ?? []).map((b) => (b.type === 'text' ? { type: 'text', text: b.text } : { type: b.type })) })),
    model: body.model,
    effort: body.output_config?.effort ?? undefined,
    schema: format?.type === 'json_schema' ? format.schema : undefined
  }
}

function reviewBody(req: ReviewRequest): Body {
  const s = aiSettings()
  // Round 17: the review stores the text in Claude's cache for an hour (same shape as the replies after
  // it, ANSWER_SCHEMA), so even the first reply on a comment reads it at 5% of the price
  const body: Body = {
    model: req.model ?? s.model,
    max_tokens: 64000,
    system: systemPrompt(s.instructions),
    thinking: { type: 'adaptive' },
    output_config: { effort: req.effort ?? s.effort, format: { type: 'json_schema', schema: ANSWER_SCHEMA as unknown as Record<string, unknown> } },
    messages: [{ role: 'user', content: userBlocks(req) }]
  }
  return body
}

export async function review(wc: WebContents, jobId: string, req: ReviewRequest, engine?: Engine): Promise<{ json: string; usage: Usage; model: string }> {
  const body = reviewBody(req)
  const r = await streamOnce(body, jobId, (snap) => !wc.isDestroyed() && wc.send('ai:progress', jobId, snap), engine)
  return { json: r.text, usage: r.usage, model: r.model }
}

/**
 * Round 17: a whole-book review at half price. Anthropic's batch queue answers later (usually within
 * minutes to half an hour, at most a day) and charges half for everything. Same request as a review;
 * the queue does not take the server-side fallbacks.
 */
export async function startBatchReview(req: ReviewRequest): Promise<string> {
  try {
    const c = await client()
    const params = { ...reviewBody(req), stream: false } as unknown as Parameters<Anthropic['beta']['messages']['batches']['create']>[0]['requests'][number]['params']
    const batch = await c.beta.messages.batches.create({ requests: [{ custom_id: 'review', params }] })
    return batch.id
  } catch (e) {
    throw new Error(errorText(e))
  }
}

export type BatchState = { state: 'waiting' } | { state: 'done'; json: string; usage: Usage; model: string } | { state: 'failed'; error: string }

/** Is the half-price review ready? */
export async function checkBatchReview(batchId: string): Promise<BatchState> {
  try {
    const c = await client()
    const b = await c.beta.messages.batches.retrieve(batchId)
    if (b.processing_status !== 'ended') return { state: 'waiting' }
    for await (const r of await c.beta.messages.batches.results(batchId)) {
      if (r.result.type === 'succeeded') {
        const msg = r.result.message
        if (msg.stop_reason === 'refusal') return { state: 'failed', error: tx('Claude סירב לבקר את הטקסט הזה.') }
        const json = msg.content.flatMap((x) => (x.type === 'text' ? [x.text] : [])).join('')
        if (!json) return { state: 'failed', error: tx('התשובה נקטעה. אפשר לנסות שוב.') }
        return { state: 'done', json, usage: usageOf(msg, 0.5), model: msg.model }
      }
      if (r.result.type === 'errored') return { state: 'failed', error: tx('שגיאה מ־Claude: {0}', r.result.error.error?.message ?? '') }
      return { state: 'failed', error: r.result.type === 'expired' ? tx('הביקורת לא הספיקה להיכתב בתוך יממה. אפשר לנסות שוב.') : tx('הביקורת בוטלה.') }
    }
    return { state: 'failed', error: tx('לא התקבלה תשובה') }
  } catch (e) {
    if (e instanceof Anthropic.NotFoundError) return { state: 'failed', error: tx('הביקורת כבר לא שמורה אצל Anthropic (עברו יותר מ־29 ימים).') }
    if (e instanceof Anthropic.APIConnectionError) return { state: 'waiting' }
    throw new Error(errorText(e))
  }
}

/** Cancels a half-price review that has not been written yet */
export async function cancelBatchReview(batchId: string): Promise<void> {
  const c = await client()
  await c.beta.messages.batches.cancel(batchId).catch(() => undefined)
}

const HOUR = { type: 'ephemeral', ttl: '1h' } as const

/**
 * The review's message as blocks, each stable part marked for the cache (round 17): the originals
 * (never change, so a second review of the same chapter within the hour reads them back), the
 * background pages, then the text and the ask. At most 3 marks here; follow-ups add one (limit 4).
 */
function userBlocks(req: ReviewRequest): BetaTextBlockParam[] {
  const { source, background, rest, ask } = reviewMessage(req)
  const blocks: BetaTextBlockParam[] = []
  if (source) blocks.push({ type: 'text', text: source, cache_control: HOUR })
  if (background) blocks.push({ type: 'text', text: background, cache_control: HOUR })
  blocks.push({ type: 'text', text: rest }, { type: 'text', text: ask, cache_control: HOUR })
  return blocks
}

/**
 * Round 17: a review, the questions about it and the replies on its comments share one prefix, kept in
 * Claude's cache for an hour: the same system prompt, model, depth and answer shape, then the text and
 * the ask (stored by the review itself) and the review (stored by the first reply). The writer usually
 * fixes the text between replies, which takes more than the default 5 minutes, so before this almost
 * every reply paid full price for the whole text again. Reading it back costs 5% of the price.
 */
function followUpBase(req: ReviewRequest, rv: Pick<Review, 'summary' | 'findings' | 'model' | 'effort'>): { body: Omit<Body, 'messages'>; head: BetaMessageParam[] } {
  const s = aiSettings()
  const head: BetaMessageParam[] = [
    { role: 'user', content: userBlocks(req) },
    { role: 'assistant', content: [{ type: 'text', text: reviewAsText(rv) || '(אין הערות)', cache_control: HOUR }] }
  ]
  const body: Omit<Body, 'messages'> = {
    model: modelOf(rv.model),
    max_tokens: 32000,
    system: systemPrompt(s.instructions),
    thinking: { type: 'adaptive' },
    // the review's own depth: another depth would start the cache over
    output_config: { effort: rv.effort ?? s.effort, format: { type: 'json_schema', schema: ANSWER_SCHEMA as unknown as Record<string, unknown> } }
  }
  return { body, head }
}

/** A follow-up question about a review: the same text (cached), the review, the talk so far, and the question */
export async function followUp(wc: WebContents, jobId: string, req: ReviewRequest, rv: Pick<Review, 'summary' | 'findings' | 'model' | 'effort'>, chat: ChatTurn[], question: string, engine?: Engine): Promise<{ text: string; usage: Usage }> {
  const { body, head } = followUpBase(req, rv)
  const messages: BetaMessageParam[] = [...head]
  for (const t of chat) messages.push({ role: t.role, content: t.text })
  messages.push({ role: 'user', content: `${changesNote(req)}${question}\n\n(ענה בשדה reply, בטקסט רגיל, בקצרה ולעניין. השאר את decision ריק.)\n${REPLY_FIELDS}` })
  const r = await streamOnce({ ...body, messages } as Body, jobId, (snap) => !wc.isDestroyed() && wc.send('ai:progress', jobId, snap), engine)
  return { text: parseReply(r.text).reply, usage: r.usage }
}

/** The writer's reply on one comment: the same text (cached), the review, the talk about this comment, and the reply */
export async function findingReply(wc: WebContents, jobId: string, req: ReviewRequest, rv: Pick<Review, 'summary' | 'findings' | 'model' | 'effort'>, finding: Finding, message: string, engine?: Engine): Promise<{ reply: string; decision: string; usage: Usage }> {
  const { body, head } = followUpBase(req, rv)
  const messages: BetaMessageParam[] = [...head]
  const turns = findingThreadMessages(finding, finding.thread ?? [], message)
  // round 16: what changed in the text since the review goes with the writer's latest reply
  const note = changesNote(req)
  const last = turns[turns.length - 1]
  turns[turns.length - 1] = { ...last, text: `${note}${last.text}\n${REPLY_FIELDS}` }
  for (const t of turns) messages.push({ role: t.role, content: t.text })
  const r = await streamOnce({ ...body, messages } as Body, jobId, (snap) => !wc.isDestroyed() && wc.send('ai:progress', jobId, snap), engine)
  return { ...parseReply(r.text), usage: r.usage }
}

/**
 * A short request with no progress shown (synonyms, niqqud, translation memory), on the engine the writer
 * chose, like every other request (feature 80). Returns the answer's text.
 */
export async function quickAsk(body: Omit<Body, 'stream'>): Promise<string> {
  const r = await streamOnce(body as Body, `quick-${Math.random().toString(36).slice(2)}`, () => undefined)
  return r.text
}

/** New writing prompts for the workshop */
export async function promptIdeas(jobId: string, theme: string, count: number, avoid: string[], engine?: Engine): Promise<{ prompts: string[]; usage: Usage }> {
  const s = aiSettings()
  const body: Body = {
    model: s.model,
    max_tokens: 8000,
    system: systemPrompt(s.instructions),
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: promptIdeasMessage(theme, count, avoid) }]
  }
  const r = await streamOnce(body, jobId, () => undefined, engine)
  const prompts = r.text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim())
    .filter((l) => l.length > 3)
  return { prompts, usage: r.usage }
}

/** Round 20: Claude compares a map with the book's text (the writer's model, ordinary depth) */
export async function mapCheck(jobId: string, req: MapCheckRequest, engine?: Engine): Promise<{ json: string; usage: Usage }> {
  const s = aiSettings()
  const body: Body = {
    model: s.model,
    max_tokens: 32000,
    system: mapCheckSystem(),
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: MAP_CHECK_SCHEMA as unknown as Record<string, unknown> } },
    messages: [{ role: 'user', content: mapCheckMessage(req) }]
  }
  const r = await streamOnce(body, jobId, () => undefined, engine)
  return { json: r.text, usage: r.usage }
}

/** Round 3.3 (feature 71): Claude reads one chapter for the continuity bible (the writer's model, low depth) */
export async function continuityRead(jobId: string, req: ReadRequest, engine?: Engine): Promise<{ json: string; usage: Usage }> {
  const s = aiSettings()
  const body: Body = {
    model: s.model,
    max_tokens: 32000,
    system: readSystem(),
    thinking: { type: 'adaptive' },
    output_config: { effort: 'low', format: { type: 'json_schema', schema: READ_SCHEMA as unknown as Record<string, unknown> } },
    messages: [{ role: 'user', content: readMessage(req) }]
  }
  const r = await streamOnce(body, jobId, () => undefined, engine)
  return { json: r.text, usage: r.usage }
}

/**
 * Round 3.3 (feature 72): a question about the book. The whole book goes first, marked for the cache, so
 * the next questions in the same talk read it back cheaply; then the talk so far and the question.
 */
export async function askBook(wc: WebContents, jobId: string, req: AskRequest, engine?: Engine): Promise<{ json: string; usage: Usage }> {
  const s = aiSettings()
  const messages: BetaMessageParam[] = []
  const book = askBookText(req)
  const turns = [...req.chat, { role: 'user' as const, text: req.question }]
  turns.forEach((t, i) => {
    if (i === 0) messages.push({ role: 'user', content: [{ type: 'text', text: book, cache_control: HOUR }, { type: 'text', text: t.text }] })
    else messages.push({ role: t.role, content: t.text })
  })
  const body: Body = {
    model: s.model,
    max_tokens: 16000,
    system: askSystem(),
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: ASK_SCHEMA as unknown as Record<string, unknown> } },
    messages
  }
  const r = await streamOnce(body, jobId, (snap) => !wc.isDestroyed() && wc.send('ai:progress', jobId, snap), engine)
  return { json: r.text, usage: r.usage }
}

/** Round 3.3: fills a background page from the facts gathered about it (a page made after the reading) */
export async function factsToFields(jobId: string, req: FieldsRequest, engine?: Engine): Promise<{ json: string; usage: Usage }> {
  const s = aiSettings()
  const body: Body = {
    model: s.model,
    max_tokens: 8000,
    system: fieldsSystem(),
    output_config: { effort: 'low', format: { type: 'json_schema', schema: FIELDS_SCHEMA as unknown as Record<string, unknown> } },
    messages: [{ role: 'user', content: fieldsMessage(req) }]
  }
  const r = await streamOnce(body, jobId, () => undefined, engine)
  return { json: r.text, usage: r.usage }
}
