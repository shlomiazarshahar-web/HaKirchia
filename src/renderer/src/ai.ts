// Writing review with Claude (feature 19), the window's side: review settings (a small store, like
// prefs), whether there is a key, and running a request while showing its progress.
import { tx } from '@shared/i18n'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { OpResult, Settings } from '@shared/types'
import { newId, normalizeAi, type AiSettings, type ClaudeCodeState, type Engine } from '@shared/review'
import { api } from './api'

let ai: AiSettings = normalizeAi(undefined)
let key: { has: boolean; hint: string } = { has: false, hint: '' }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const sub = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))

export function initAi(s: Settings): void {
  ai = normalizeAi(s.ai)
  // round 17: the depth moved once to the new default; remember that it did
  if (s.ai && !s.ai.r17) void api.setAiSettings({ effort: ai.effort, r17: true })
  emit()
  void api.aiKeyState().then((k) => ((key = k), emit()))
}

export function useAi(): AiSettings {
  return useSyncExternalStore(sub, () => ai)
}
export function useAiKey(): { has: boolean; hint: string } {
  return useSyncExternalStore(sub, () => key)
}
export function setAi(patch: Partial<AiSettings>): void {
  ai = { ...ai, ...patch }
  emit()
  void api.setAiSettings(patch)
}
export async function saveKey(k: string): Promise<string | null> {
  const r = await api.setAiKey(k)
  if (!r.ok || !r.value) return r.error ?? tx('לא הצלחתי לשמור את המפתח')
  key = r.value
  emit()
  return null
}

/** A request to Claude in progress: its id (to cancel it) and the answer so far */
export function useAiJob(): { jobId: string | null; partial: string; start: () => string; done: () => void; cancel: () => void } {
  const [jobId, setJobId] = useState<string | null>(null)
  const [partial, setPartial] = useState('')
  useEffect(() => {
    if (!jobId) return
    return api.onAiProgress((id, text) => id === jobId && setPartial(text))
  }, [jobId])
  return {
    jobId,
    partial,
    start: () => {
      const id = newId()
      setPartial('')
      setJobId(id)
      return id
    },
    done: () => setJobId(null),
    cancel: () => {
      if (jobId) void api.cancelAi(jobId)
    }
  }
}

// ---------------------------------------------------------------------------
// Feature 80: Claude on the writer's subscription, through Claude Code on this computer
// ---------------------------------------------------------------------------

let cc: ClaudeCodeState | null = null
let ccLoading: Promise<void> | null = null

/** Asks again whether Claude Code is installed and signed in */
export function refreshCc(): Promise<void> {
  ccLoading ??= api
    .ccStatus()
    .then((r) => {
      cc = r.ok && r.value ? r.value : { installed: false, loggedIn: false }
      emit()
    })
    .finally(() => (ccLoading = null))
  return ccLoading
}
export function setCc(s: ClaudeCodeState): void {
  cc = s
  emit()
}
/** Claude Code's state on this computer (null until known; asks the first time) */
export function useCc(): ClaudeCodeState | null {
  const s = useSyncExternalStore(sub, () => cc)
  useEffect(() => {
    if (!cc) void refreshCc()
  }, [])
  return s
}

/**
 * Can Claude be asked now? With the key: there is a key. With the subscription: Claude Code is installed
 * and signed in (while that is still being checked, yes: a request that fails says why).
 */
export function useAiReady(): { ready: boolean; why: 'key' | 'install' | 'login' | null } {
  const s = useAi()
  const k = useAiKey()
  const c = useSyncExternalStore(sub, () => cc)
  useEffect(() => {
    if (s.engine === 'sub' && !cc) void refreshCc()
  }, [s.engine])
  if (s.engine === 'api') return k.has ? { ready: true, why: null } : { ready: false, why: 'key' }
  if (!c) return { ready: true, why: null }
  if (!c.installed) return { ready: false, why: 'install' }
  if (!c.loggedIn) return { ready: false, why: 'login' }
  return { ready: true, why: null }
}

// "Run this once with the API key?": asked only when the subscription's limit is reached and a key is saved
let askOnce: { message: string; resolve: (yes: boolean) => void } | null = null
export function useApiOnceQuestion(): typeof askOnce {
  return useSyncExternalStore(sub, () => askOnce)
}
export function answerApiOnce(yes: boolean): void {
  const q = askOnce
  askOnce = null
  emit()
  q?.resolve(yes)
}

/**
 * Sends a request to Claude the way the writer chose. When the subscription's limit is reached and an API
 * key is saved, asks (each time) whether to send this one request with the key; it never switches by itself.
 */
export async function callClaude<T>(fn: (engine?: Engine) => Promise<OpResult<T>>): Promise<OpResult<T>> {
  const r = await fn()
  if (r.ok) return r
  if (r.code === 'setup') void refreshCc()
  if (r.code === 'limit' && ai.engine === 'sub' && key.has) {
    askOnce?.resolve(false)
    const yes = await new Promise<boolean>((resolve) => {
      askOnce = { message: r.error ?? '', resolve }
      emit()
    })
    if (yes) return fn('api')
  }
  return r
}
