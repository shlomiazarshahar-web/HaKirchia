// Feature 80: Claude on the writer's own Claude subscription. הכריכייה runs Claude Code (installed and
// signed in by the writer, on this computer) once for every request: `claude -p`, with no tools, our own
// system prompt, and the answer in the same JSON shape as the API's. Nothing is kept between runs.
// הכריכייה never sees the writer's sign-in: Claude Code keeps it.
import { tx } from '../shared/i18n'
import { spawn, execFile, type ChildProcess } from 'child_process'
import { existsSync, promises as fs } from 'fs'
import { homedir, tmpdir } from 'os'
import { delimiter, join } from 'path'
import { CcStream, parseAuthStatus, transcriptPrompt, type CcProblem, type Turn } from '../shared/claudecode'
import type { ClaudeCodeState, Usage } from '../shared/review'

const WIN = process.platform === 'win32'

/** Where Claude Code usually is: the official installer's place, npm's place, then the PATH */
export function findClaude(): string | null {
  const own = process.env.HAKIRCHIA_CLAUDE_PATH
  if (own && existsSync(own)) return own
  const exe = WIN ? 'claude.exe' : 'claude'
  const places: string[] = [join(homedir(), '.local', 'bin', exe)]
  if (WIN) {
    if (process.env.APPDATA) places.push(join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'))
    if (process.env.LOCALAPPDATA) places.push(join(process.env.LOCALAPPDATA, 'Programs', 'claude', 'claude.exe'))
  }
  for (const dir of (process.env.PATH ?? '').split(delimiter)) if (dir) places.push(join(dir, exe))
  return places.find((p) => existsSync(p)) ?? null
}

/**
 * Claude Code's surroundings: without an API key (Claude Code would use it, and bill it, instead of the
 * subscription), and without the writer's CLAUDE.md files (they are about code, not about the book).
 */
function ccEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  // nothing of another Claude Code session (when הכריכייה was started from one) reaches this run
  for (const k of Object.keys(env)) if (/^(CLAUDE_CODE_|CLAUDECODE$|CLAUDE_AGENT_SDK)/.test(k)) delete env[k]
  env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = '1'
  delete env.ANTHROPIC_API_KEY
  delete env.ANTHROPIC_AUTH_TOKEN
  // the tests run Claude Code against a fake server, with a fake key of their own
  if (process.env.HAKIRCHIA_TEST_CC_KEY) env.ANTHROPIC_API_KEY = process.env.HAKIRCHIA_TEST_CC_KEY
  return env
}

/** An empty folder to run in, so Claude Code reads no project of the writer's */
async function workDir(): Promise<string> {
  const dir = join(tmpdir(), 'hakirchia-claude')
  await fs.mkdir(dir, { recursive: true })
  return dir
}

function run(file: string, args: string[], timeout = 20_000): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { env: ccEnv(), timeout, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0
      resolve({ code, out: String(stdout ?? '') })
    })
  })
}

/** Is Claude Code installed here, and signed in? */
export async function status(): Promise<ClaudeCodeState> {
  const exe = findClaude()
  if (!exe) return { installed: false, loggedIn: false }
  const [v, a] = await Promise.all([run(exe, ['--version']), run(exe, ['auth', 'status', '--json'])])
  const version = /\d+\.\d+\.\d+/.exec(v.out)?.[0]
  return { installed: true, version, ...parseAuthStatus(a.out) }
}

/**
 * Installs Claude Code with Anthropic's official command for Windows (no administrator rights needed).
 * Takes a minute or two; the window shows a spinner meanwhile.
 */
export async function install(): Promise<ClaudeCodeState> {
  if (!WIN) throw new Error(tx('ההתקנה האוטומטית עובדת רק ב־Windows.'))
  await new Promise<void>((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'],
      { windowsHide: true, timeout: 10 * 60_000, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
      (err, _out, errOut) => (err ? reject(new Error(tx('ההתקנה לא הצליחה: {0}', String(errOut || err.message).trim().split(/\r?\n/).slice(-2).join(' ')))) : resolve())
    )
  })
  const s = await status()
  if (!s.installed) throw new Error(tx('ההתקנה הסתיימה, אבל Claude Code לא נמצא. כדאי לסגור את הכריכייה ולפתוח אותה מחדש.'))
  return s
}

/**
 * Opens Claude Code's sign-in in its own window: it opens the browser at Claude's sign-in page, and the
 * writer signs in there with their claude.ai account. The window polls status() until it is done.
 */
export function login(): void {
  const exe = findClaude()
  if (!exe) throw new Error(tx('Claude Code עדיין לא מותקן.'))
  const child = spawn(exe, ['auth', 'login', '--claudeai'], { env: ccEnv(), detached: true, stdio: 'ignore', windowsHide: false })
  child.on('error', () => undefined)
  child.unref()
}

/** What went wrong, in words, plus what the window needs to offer the next step */
export class CcError extends Error {
  constructor(
    message: string,
    readonly code: 'limit' | 'setup' | 'other',
    readonly resetsAt?: number
  ) {
    super(message)
  }
}

function problemError(p: CcProblem): CcError {
  if (p.kind === 'limit') {
    const when = p.resetsAt ? new Date(p.resetsAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : p.resetText
    return new CcError(when ? tx('הגעת למכסת המנוי. היא מתחדשת ב־{0}.', when) : tx('הגעת למכסת המנוי. היא מתחדשת תוך כמה שעות.'), 'limit', p.resetsAt)
  }
  if (p.kind === 'login') return new CcError(tx('Claude Code לא מחובר למנוי. אפשר להתחבר בהגדרות ← Claude.'), 'setup')
  if (p.kind === 'refusal') return new CcError(tx('Claude סירב להתייחס לטקסט הזה. אפשר לנסות קטע קצר יותר או ניסוח אחר של השאלה.'), 'other')
  return new CcError(tx('שגיאה מ־Claude Code: {0}', p.message), 'other')
}

/** One request, as the API would get it: the system prompt, the conversation, the model, depth and answer shape */
export interface CcRequest {
  system: string
  messages: Turn[]
  model: string
  effort?: string
  /** A JSON schema the answer must follow; none: plain text */
  schema?: Record<string, unknown>
}

const running = new Map<string, ChildProcess>()

export function cancel(jobId: string): boolean {
  const c = running.get(jobId)
  if (!c) return false
  running.delete(jobId)
  c.kill()
  return true
}

/** Runs one request on the subscription. onText gets the answer so far, a few times a second. */
export async function ask(req: CcRequest, jobId: string, onText: (snapshot: string) => void): Promise<{ text: string; usage: Usage; model: string }> {
  const exe = findClaude()
  if (!exe) throw new CcError(tx('Claude Code לא מותקן במחשב הזה. אפשר להתקין אותו בהגדרות ← Claude, או לעבור שם למפתח API.'), 'setup')
  const dir = await workDir()
  // the system prompt goes in a file and the text through stdin: Windows limits a command line's length
  const sysFile = join(dir, `system-${jobId}.txt`)
  await fs.writeFile(sysFile, req.system, 'utf8')
  const args = ['-p', '--system-prompt-file', sysFile, '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands', '--model', req.model, '--output-format', 'stream-json', '--verbose', '--include-partial-messages']
  if (req.effort) args.push('--effort', req.effort)
  if (req.schema) args.push('--json-schema', JSON.stringify(req.schema))
  const stream = new CcStream(!!req.schema)
  try {
    const { code, stderr } = await new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
      const child = spawn(exe, args, { cwd: dir, env: ccEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      running.set(jobId, child)
      let buf = ''
      let errBuf = ''
      let last = 0
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (d: string) => {
        buf += d
        let nl: number
        let changed = false
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim()
          buf = buf.slice(nl + 1)
          if (line && stream.feed(line)) changed = true
        }
        // at most a few updates a second to the window
        const now = Date.now()
        if (changed && now - last > 120) {
          last = now
          onText(stream.snapshot)
        }
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (d: string) => (errBuf = (errBuf + d).slice(-4000)))
      child.on('error', (e) => reject(e))
      child.on('close', (c) => {
        if (buf.trim()) stream.feed(buf.trim())
        resolve({ code: c, stderr: errBuf })
      })
      child.stdin.on('error', () => undefined)
      child.stdin.end(transcriptPrompt(req.messages), 'utf8')
    })
    if (!running.has(jobId)) throw new CcError(tx('בוטל'), 'other')
    const out = stream.outcome(code, stderr)
    if (!out.ok) throw problemError(out.problem)
    return { text: out.text, usage: out.usage, model: out.model || req.model }
  } finally {
    running.delete(jobId)
    await fs.rm(sysFile, { force: true }).catch(() => undefined)
  }
}

/** A short request that shows the whole way works: installed, signed in, and answering */
export async function test(model: string): Promise<string> {
  const r = await ask({ system: 'ענה במילה אחת.', messages: [{ role: 'user', content: 'כתוב רק את המילה: עובד' }], model, effort: 'low' }, `test-${Date.now()}`, () => undefined)
  return r.model
}

