// Round 3.3: connect Claude Desktop to the book (read only). Claude Desktop reads its MCP servers from
// claude_desktop_config.json; we add (or remove) one entry, "hakirchia", that starts out/main/mcp.js with
// this app's own exe running as plain Node. Nothing else in the file is touched.
//   regular install:   %APPDATA%\Claude\claude_desktop_config.json
//   Microsoft Store:   %LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude\claude_desktop_config.json
import { tx } from '../shared/i18n'
import { app } from 'electron'
import { promises as fs, existsSync, readdirSync } from 'fs'
import { join } from 'path'
import type { DesktopState } from '../shared/types'
const SERVER_NAME = 'hakirchia'


function claudeDirs(): string[] {
  const dirs: string[] = []
  const roaming = process.env.APPDATA ?? (process.platform === 'darwin' ? join(app.getPath('home'), 'Library', 'Application Support') : app.getPath('appData'))
  dirs.push(join(roaming, 'Claude'))
  const local = process.env.LOCALAPPDATA
  if (local)
    try {
      for (const d of readdirSync(join(local, 'Packages'))) if (/^Claude_/i.test(d)) dirs.push(join(local, 'Packages', d, 'LocalCache', 'Roaming', 'Claude'))
    } catch {
      /* no Store apps folder */
    }
  // HAKIRCHIA_CLAUDE_DESKTOP_DIR: tests
  if (process.env.HAKIRCHIA_CLAUDE_DESKTOP_DIR) return [process.env.HAKIRCHIA_CLAUDE_DESKTOP_DIR]
  return dirs.filter((d) => existsSync(d))
}

const configFile = (dir: string) => join(dir, 'claude_desktop_config.json')

async function readConfig(dir: string): Promise<Record<string, unknown>> {
  try {
    const raw = await fs.readFile(configFile(dir), 'utf8')
    if (!raw.trim()) return {}
    const j = JSON.parse(raw)
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('bad')
    return j
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw new Error(tx('קובץ ההגדרות של Claude Desktop פגום, ולכן לא שיניתי אותו: {0}', configFile(dir)))
  }
}

async function writeConfig(dir: string, cfg: Record<string, unknown>): Promise<void> {
  const file = configFile(dir)
  // a copy of the file as it was, the first time
  if (existsSync(file) && !existsSync(file + '.before-hakirchia')) await fs.copyFile(file, file + '.before-hakirchia').catch(() => undefined)
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(cfg, null, 2), 'utf8')
  await fs.rename(tmp, file)
}

const isPortable = () => !!process.env.PORTABLE_EXECUTABLE_DIR

/** The entry Claude Desktop runs */
export function serverEntry(): { command: string; args: string[]; env: Record<string, string> } {
  return {
    command: process.execPath,
    args: [join(app.getAppPath(), 'out', 'main', 'mcp.js')],
    env: { ELECTRON_RUN_AS_NODE: '1', HAKIRCHIA_MCP: '1', HAKIRCHIA_USERDATA: app.getPath('userData') }
  }
}

const servers = (cfg: Record<string, unknown>): Record<string, unknown> => (cfg.mcpServers && typeof cfg.mcpServers === 'object' ? (cfg.mcpServers as Record<string, unknown>) : {})

export async function status(): Promise<DesktopState> {
  const dirs = claudeDirs()
  let connected = false
  for (const d of dirs) {
    try {
      if (servers(await readConfig(d))[SERVER_NAME]) connected = true
    } catch {
      /* unreadable: not connected */
    }
  }
  return { installed: dirs.length > 0, connected, portable: isPortable() }
}

export async function connect(): Promise<DesktopState> {
  if (isPortable()) throw new Error(tx('החיבור ל־Claude Desktop עובד רק בגרסה המותקנת של הכריכייה, לא בגרסה הניידת.'))
  const dirs = claudeDirs()
  if (!dirs.length) throw new Error(tx('Claude Desktop לא נמצא במחשב הזה. אפשר להוריד אותו מ־claude.ai/download, לפתוח אותו פעם אחת, ואז לחזור לכאן.'))
  for (const d of dirs) {
    const cfg = await readConfig(d)
    cfg.mcpServers = { ...servers(cfg), [SERVER_NAME]: serverEntry() }
    await writeConfig(d, cfg)
  }
  return status()
}

export async function disconnect(): Promise<DesktopState> {
  for (const d of claudeDirs()) {
    const cfg = await readConfig(d).catch(() => null)
    if (!cfg || !servers(cfg)[SERVER_NAME]) continue
    const rest = { ...servers(cfg) }
    delete rest[SERVER_NAME]
    cfg.mcpServers = rest
    await writeConfig(d, cfg)
  }
  return status()
}

/** At start: when connected, keep the entry pointing at this exe (the app may have moved) */
export async function refreshEntry(): Promise<void> {
  if (isPortable()) return
  const want = JSON.stringify(serverEntry())
  for (const d of claudeDirs()) {
    try {
      const cfg = await readConfig(d)
      const cur = servers(cfg)[SERVER_NAME]
      if (cur && JSON.stringify(cur) !== want) {
        cfg.mcpServers = { ...servers(cfg), [SERVER_NAME]: serverEntry() }
        await writeConfig(d, cfg)
      }
    } catch {
      /* leave it */
    }
  }
}
