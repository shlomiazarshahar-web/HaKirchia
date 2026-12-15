// Feature 79: mechanical proofreading, the window's side. While the proofreading pane is open, the
// issues are underlined in the chapter editors (a dotted line), and the pane lists them.
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMDoc, Node as PMNode } from '@tiptap/pm/model'
import type { Editor } from '@tiptap/react'
import { useSyncExternalStore } from 'react'
import { proofChapter, type ProofHit, type ProofKind } from '@shared/proof'
import { isSceneBreak } from '@shared/scenes'

interface ProofState {
  /** The proofreading pane is open: underline the issues */
  on: boolean
  /** The kinds of checks turned on in the pane */
  kinds: ProofKind[] | null
  /** Ignored issues of the book that is open */
  ignored: Set<string>
  /** The issue chosen in the list (marked more strongly) */
  active: string | null
}

let state: ProofState = { on: false, kinds: null, ignored: new Set(), active: null }
let version = 0
const listeners = new Set<() => void>()
const key = new PluginKey('proofMarks')
const editors = new Set<Editor>()

function set(patch: Partial<ProofState>) {
  state = { ...state, ...patch }
  version++
  listeners.forEach((l) => l())
  for (const e of editors) if (!e.isDestroyed) e.view.dispatch(e.state.tr.setMeta(key, true).setMeta('addToHistory', false))
}
export const getProof = (): ProofState => state
export function useProof(): ProofState {
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => version
  )
  return state
}
export const setProofOn = (on: boolean): void => {
  if (state.on !== on) set({ on })
}
export const setProofKinds = (kinds: ProofKind[] | null): void => set({ kinds })
export const setProofIgnored = (list: string[]): void => set({ ignored: new Set(list) })
export const setProofActive = (id: string | null): void => {
  if (state.active !== id) set({ active: id })
}

/** A text block of a chapter: its text (text only, footnote numbers left out) and where each character is */
export interface ProofBlock {
  text: string
  heading: boolean
  /** Editor position of each character, and of the end */
  at: number[]
}

export function proofBlocks(doc: PMDoc): ProofBlock[] {
  const out: ProofBlock[] = []
  doc.descendants((node: PMNode, pos: number) => {
    if (!node.isTextblock) return true
    let text = ''
    const at: number[] = []
    node.forEach((child, off) => {
      if (child.isText && child.text) {
        text += child.text
        for (let i = 0; i < child.text.length; i++) at.push(pos + 1 + off + i)
      }
    })
    at.push(pos + 1 + node.content.size)
    if (!isSceneBreak(text.trim())) out.push({ text, heading: node.type.name === 'heading', at })
    return false
  })
  return out
}

export interface PlacedHit extends ProofHit {
  /** A stable id in the list */
  id: string
  /** Editor positions */
  pos: number
  end: number
}

/** The issues of a chapter document, with their editor positions */
export function proofDoc(doc: PMDoc, kinds: ProofKind[] | null = state.kinds, ignored = state.ignored): PlacedHit[] {
  const blocks = proofBlocks(doc)
  return proofChapter(blocks, ignored)
    .filter((h) => !kinds || kinds.includes(h.kind))
    .map((h) => {
      const at = blocks[h.para].at
      const pos = at[Math.min(h.from, at.length - 1)]
      const end = at[Math.min(h.to, at.length - 1)]
      return { ...h, id: `${h.kind}:${pos}`, pos, end }
    })
}

/** Fixes one issue in an editor (the text there must still be what it was) */
export function fixHit(editor: Editor, h: PlacedHit): boolean {
  if (editor.isDestroyed || h.fix === undefined) return false
  editor.view.dispatch(editor.state.tr.insertText(h.fix, h.pos, h.end))
  return true
}

/** Fixes many issues at once, from the end backwards so the positions stay right; one step to undo */
export function fixAll(editor: Editor, hits: PlacedHit[]): number {
  if (editor.isDestroyed) return 0
  const list = hits.filter((h) => h.fix !== undefined).sort((a, b) => b.pos - a.pos)
  if (!list.length) return 0
  const tr = editor.state.tr
  let last = Infinity
  let n = 0
  for (const h of list) {
    if (h.end > last) continue // overlaps the one after it
    tr.insertText(h.fix!, h.pos, h.end)
    last = h.pos
    n++
  }
  editor.view.dispatch(tr)
  return n
}

/** Underlines the issues in a chapter editor while the proofreading pane is open */
export const proofMarks = Extension.create({
  name: 'proofMarks',
  onCreate() {
    editors.add(this.editor as Editor)
  },
  onDestroy() {
    editors.delete(this.editor as Editor)
  },
  addProseMirrorPlugins() {
    const build = (doc: PMDoc) => {
      if (!state.on) return DecorationSet.empty
      const decos = proofDoc(doc).map((h) =>
        Decoration.inline(Math.min(h.pos, h.end), Math.max(h.end, h.pos + 1), { class: h.id === state.active ? 'proofmark on' : 'proofmark', title: h.message })
      )
      return DecorationSet.create(doc, decos)
    }
    return [
      new Plugin({
        key,
        state: {
          init: (_, s) => build(s.doc),
          apply: (tr, old: DecorationSet, _prev, next) => (tr.docChanged || tr.getMeta(key) ? build(next.doc) : old)
        },
        props: {
          decorations: (s) => key.getState(s) as DecorationSet
        }
      })
    ]
  }
})
