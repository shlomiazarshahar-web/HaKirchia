// Feature 80: Claude on the writer's own subscription, through Claude Code (`claude -p`). The pure part,
// shared with the tests: the request as one prompt, reading Claude Code's stream, and what went wrong.
import type { ClaudeCodeState, Usage } from './review'

/** The name Claude Code gives the tool it answers a JSON schema with (--json-schema) */
const STRUCTURED = 'StructuredOutput'

type Block = { type: string; text?: string }
export interface Turn {
  role: 'user' | 'assistant'
  content: string | Block[]
}

const textOf = (c: Turn['content']): string => (typeof c === 'string' ? c : c.flatMap((b) => (b.type === 'text' && b.text ? [b.text] : [])).join('\n\n'))

/**
 * `claude -p` takes one message. A follow-up (the review, then replies) becomes one message: the first
 * message as it is (the text and the ask, the same start every time, so Claude Code's cache can keep it),
 * the conversation so far marked by who said what, and the writer's new message last.
 */
export function transcriptPrompt(turns: Turn[]): string {
  if (!turns.length) return ''
  const first = textOf(turns[0].content)
  if (turns.length === 1) return first
  const last = textOf(turns[turns.length - 1].content)
  const middle = turns.slice(1, -1).map((t) => (t.role === 'assistant' ? `<התשובה_שלך>\n${textOf(t.content)}\n</התשובה_שלך>` : `<הכותב>\n${textOf(t.content)}\n</הכותב>`))
  return `${first}

<השיחה_עד_עכשיו>
${middle.join('\n')}
</השיחה_עד_עכשיו>

ההודעה החדשה של הכותב, שעליה אתה עונה עכשיו:
${last}`
}

/** `claude auth status` (JSON; it exits with 1 when not signed in, and still prints the JSON) */
export function parseAuthStatus(out: string): Pick<ClaudeCodeState, 'loggedIn' | 'method' | 'email' | 'plan'> {
  try {
    const j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)) as Record<string, unknown>
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
    const account = (j.account ?? {}) as Record<string, unknown>
    return {
      loggedIn: j.loggedIn === true,
      method: str(j.authMethod),
      email: str(j.email) ?? str(account.email) ?? str(j.emailAddress),
      plan: str(j.subscriptionType) ?? str(j.plan) ?? str(account.subscriptionType)
    }
  } catch {
    return { loggedIn: false }
  }
}

/** Signed in with a subscription, not with an Anthropic Console account or a key (paid per use) */
export function isSubscription(method?: string): boolean {
  return !method || !/console|api.?key/i.test(method)
}

export type CcProblem = { kind: 'limit'; resetsAt?: number; resetText?: string } | { kind: 'login' } | { kind: 'refusal' } | { kind: 'other'; message: string }

export type CcOutcome = { ok: true; text: string; usage: Usage; model: string } | { ok: false; problem: CcProblem }

/**
 * Reads Claude Code's output (--output-format stream-json --include-partial-messages), line by line:
 * the answer so far (the JSON being written, or the text), the plan's limit, and the result at the end.
 */
export class CcStream {
  private json = ''
  private text = ''
  private blocks = new Map<number, 'json' | 'text'>()
  private model = ''
  private limit: { resetsAt?: number } | null = null
  private result: Record<string, unknown> | null = null

  constructor(private readonly schema: boolean) {}

  /** The answer so far, as the API's stream would show it */
  get snapshot(): string {
    return this.schema ? this.json : this.text
  }

  /** One line of output. Returns true when the answer so far changed. */
  feed(line: string): boolean {
    let m: Record<string, unknown>
    try {
      m = JSON.parse(line)
    } catch {
      return false
    }
    if (m.type === 'system' && m.subtype === 'init' && typeof m.model === 'string') this.model = m.model
    else if (m.type === 'rate_limit_event') {
      const info = (m.rate_limit_info ?? {}) as { status?: string; resetsAt?: number }
      if (info.status === 'rejected') this.limit = { resetsAt: typeof info.resetsAt === 'number' ? info.resetsAt : undefined }
    } else if (m.type === 'result') this.result = m
    else if (m.type === 'stream_event') {
      const e = (m.event ?? {}) as { type?: string; index?: number; content_block?: { type?: string; name?: string }; delta?: { type?: string; partial_json?: string; text?: string } }
      if (e.type === 'message_start') this.blocks.clear()
      else if (e.type === 'content_block_start' && typeof e.index === 'number') {
        const b = e.content_block
        if (b?.type === 'tool_use' && b.name === STRUCTURED) (this.blocks.set(e.index, 'json'), (this.json = ''))
        else if (b?.type === 'text') this.blocks.set(e.index, 'text')
      } else if (e.type === 'content_block_delta' && typeof e.index === 'number') {
        const kind = this.blocks.get(e.index)
        if (kind === 'json' && e.delta?.type === 'input_json_delta') return (this.json += e.delta.partial_json ?? ''), this.schema
        if (kind === 'text' && e.delta?.type === 'text_delta') return (this.text += e.delta.text ?? ''), !this.schema
      }
    }
    return false
  }

  /** The end: the answer, or what went wrong (code: Claude Code's exit code; stderr: what it wrote there) */
  outcome(code: number | null, stderr = ''): CcOutcome {
    const r = this.result
    const said = typeof r?.result === 'string' ? (r.result as string) : ''
    const status = typeof r?.api_error_status === 'number' ? (r.api_error_status as number) : undefined
    if (this.limit) return { ok: false, problem: { kind: 'limit', ...this.limit, resetText: resetTextOf(said) } }
    if (!r || r.is_error) {
      const all = `${said}\n${stderr}`
      if (status === 429 || /hit your (?:session |usage )?limit|usage limit|limit reached/i.test(all)) return { ok: false, problem: { kind: 'limit', resetText: resetTextOf(all) } }
      if (status === 401 || status === 403 || /not logged in|\/login|log ?in again|invalid api key|oauth token|authenticat/i.test(all)) return { ok: false, problem: { kind: 'login' } }
      if (/refus/i.test(String(r?.stop_reason ?? ''))) return { ok: false, problem: { kind: 'refusal' } }
      const message = (said || stderr.trim().split(/\r?\n/).slice(-3).join(' ') || `exit ${code}`).slice(0, 400)
      return { ok: false, problem: { kind: 'other', message } }
    }
    if (r.stop_reason === 'refusal') return { ok: false, problem: { kind: 'refusal' } }
    let text: string
    if (this.schema) text = r.structured_output !== undefined && r.structured_output !== null ? JSON.stringify(r.structured_output) : this.json || said
    else text = said || this.text
    if (!text.trim()) return { ok: false, problem: { kind: 'other', message: 'empty answer' } }
    const u = (r.usage ?? {}) as Record<string, number>
    const modelUsage = r.modelUsage && typeof r.modelUsage === 'object' ? Object.keys(r.modelUsage as object) : []
    return {
      ok: true,
      text,
      model: modelUsage[0] ?? this.model,
      usage: { input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0, cost: 0, sub: true }
    }
  }
}

/** "resets 3pm (Asia/Jerusalem)" from Claude Code's limit message, when it has no exact time */
function resetTextOf(s: string): string | undefined {
  const m = /resets?\s+(?:at\s+)?([^·\n]+?)\s*(?:$|·|\n)/i.exec(s)
  return m ? m[1].trim() : undefined
}
