// Relationship map and family tree (feature 73). Pure logic: words for each kind of relation, the
// relations of one character, and the two layouts (a free map that places new characters near the
// people they are tied to, and a family tree by generations).

import { tx } from './i18n'
import type { Relation, RelationType } from './background'

export interface RelationInfo {
  /** Name of the kind, e.g. "הורה וילד" */
  name: string
  /** How it reads from a's side ("הורה של") and from b's side ("ילד של"); the same for kinds without a direction */
  fromA: string
  fromB: string
  directed: boolean
  /** Part of the family tree */
  family: boolean
  color: string
  dash?: string
}

export function relationInfo(t: RelationType): RelationInfo {
  switch (t) {
    case 'parent':
      return { name: tx('הורה וילד'), fromA: tx('הורה של'), fromB: tx('ילד או ילדה של'), directed: true, family: true, color: '#2f7a55' }
    case 'spouse':
      return { name: tx('בני זוג'), fromA: tx('בן או בת זוג של'), fromB: tx('בן או בת זוג של'), directed: false, family: true, color: '#b8742f' }
    case 'sibling':
      return { name: tx('אחים'), fromA: tx('אח או אחות של'), fromB: tx('אח או אחות של'), directed: false, family: true, color: '#7d9a2e' }
    case 'love':
      return { name: tx('אהבה'), fromA: tx('אוהב או אוהבת את'), fromB: tx('אהוב או אהובה של'), directed: true, family: false, color: '#c4457c' }
    case 'friend':
      return { name: tx('חברות'), fromA: tx('חבר או חברה של'), fromB: tx('חבר או חברה של'), directed: false, family: false, color: '#3874b4' }
    case 'enemy':
      return { name: tx('איבה'), fromA: tx('אויב או אויבת של'), fromB: tx('אויב או אויבת של'), directed: false, family: false, color: '#b53838', dash: '7 5' }
    case 'mentor':
      return { name: tx('מורה ותלמיד'), fromA: tx('מורה או חונך של'), fromB: tx('תלמיד או תלמידה של'), directed: true, family: false, color: '#8657b3' }
    default:
      return { name: tx('אחר'), fromA: tx('קשור ל'), fromB: tx('קשור ל'), directed: false, family: false, color: '#7b756a', dash: '2 4' }
  }
}

/** How a relation reads from one character's side: the writer's own words when given */
export function relationFrom(r: Relation, self: string): string {
  if (r.label.trim()) return r.label.trim()
  const info = relationInfo(r.type)
  return r.a === self ? info.fromA : info.fromB
}

/** The relations of one character, each with the other side */
export function relationsOf(list: Relation[], id: string): { rel: Relation; other: string }[] {
  return list.filter((r) => r.a === id || r.b === id).map((rel) => ({ rel, other: rel.a === id ? rel.b : rel.a }))
}

export type Point = { x: number; y: number }

// ---------------------------------------------------------------------------
// Free map: characters the writer has not placed yet are placed near the ones they are tied to
// ---------------------------------------------------------------------------

/**
 * Positions for every id: fixed ones stay where they are, the rest settle by a small spring
 * simulation (relations pull, everyone pushes away). Deterministic, so the map never jumps
 * between two openings.
 */
export function placeOnMap(ids: string[], rels: Relation[], fixed: Record<string, Point>, rounds = 260): Record<string, Point> {
  const out: Record<string, Point> = {}
  const free = ids.filter((id) => !fixed[id])
  for (const id of ids) if (fixed[id]) out[id] = { ...fixed[id] }
  if (!free.length) return out
  const inSet = new Set(ids)
  const edges = rels.filter((r) => inSet.has(r.a) && inSet.has(r.b))
  // start: around a circle, next to a placed neighbour when there is one
  const R = 140 + free.length * 22
  const placed = ids.filter((id) => fixed[id]).map((id) => fixed[id])
  const { x: cx, y: cy } = avg(placed)
  free.forEach((id, i) => {
    const near = edges.map((r) => (r.a === id ? r.b : r.b === id ? r.a : null)).find((o) => o && out[o])
    const ang = (2 * Math.PI * i) / free.length
    out[id] = near ? { x: out[near].x + 160 * Math.cos(ang), y: out[near].y + 100 * Math.sin(ang) } : { x: cx + R * 1.5 * Math.cos(ang), y: cy + R * 0.7 * Math.sin(ang) }
  })
  const isFree = new Set(free)
  const IDEAL = 150
  const PUSH = 115
  for (let k = 0; k < rounds; k++) {
    const step = 0.2 * (1 - k / rounds) + 0.02
    const f: Record<string, Point> = {}
    for (const id of free) f[id] = { x: 0, y: 0 }
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const p = out[ids[i]], q = out[ids[j]]
        let dx = p.x - q.x, dy = p.y - q.y
        let d2 = dx * dx + dy * dy
        if (d2 < 1) (dx = 1 + i - j * 0.5), (dy = 1), (d2 = dx * dx + dy * dy)
        if (d2 > 450 * 450) continue
        const push = (PUSH * PUSH) / d2
        if (f[ids[i]]) (f[ids[i]].x += dx * push * 0.5), (f[ids[i]].y += dy * push * 0.5)
        if (f[ids[j]]) (f[ids[j]].x -= dx * push * 0.5), (f[ids[j]].y -= dy * push * 0.5)
      }
    for (const r of edges) {
      const p = out[r.a], q = out[r.b]
      const dx = q.x - p.x, dy = q.y - p.y
      const d = Math.max(1, Math.hypot(dx, dy))
      const pull = (d - IDEAL) / d
      if (isFree.has(r.a)) (f[r.a].x += dx * pull * 0.5), (f[r.a].y += dy * pull * 0.5)
      if (isFree.has(r.b)) (f[r.b].x -= dx * pull * 0.5), (f[r.b].y -= dy * pull * 0.5)
    }
    // a light pull to the middle keeps loose characters from drifting away; stronger up and down,
    // because the screen is wider than it is tall
    for (const id of free) {
      f[id].x += (cx - out[id].x) * 0.015
      f[id].y += (cy - out[id].y) * 0.04
      const m = Math.hypot(f[id].x, f[id].y)
      const cap = 40
      const s = m > cap ? cap / m : 1
      out[id] = { x: out[id].x + f[id].x * s * step * 4, y: out[id].y + f[id].y * s * step * 4 }
    }
  }
  for (const id of free) out[id] = { x: Math.round(out[id].x), y: Math.round(out[id].y) }
  return out
}

function avg(ps: Point[]): Point {
  if (!ps.length) return { x: 0, y: 0 }
  return { x: ps.reduce((n, p) => n + p.x, 0) / ps.length, y: ps.reduce((n, p) => n + p.y, 0) / ps.length }
}

// ---------------------------------------------------------------------------
// Family tree: generations from parent relations, couples side by side, children under their parents
// ---------------------------------------------------------------------------

export interface TreeLayout {
  pos: Record<string, Point>
  /** Generation of each person in the tree (0 = oldest) */
  gen: Record<string, number>
  /** People with no family relation: listed apart */
  loose: string[]
  width: number
  height: number
}

export const TREE_W = 150
export const TREE_GAP = 36
export const TREE_ROW = 150

export function familyTree(ids: string[], rels: Relation[]): TreeLayout {
  const inSet = new Set(ids)
  const fam = rels.filter((r) => relationInfo(r.type).family && inSet.has(r.a) && inSet.has(r.b))
  const people = ids.filter((id) => fam.some((r) => r.a === id || r.b === id))
  const loose = ids.filter((id) => !people.includes(id))
  const gen: Record<string, number> = {}
  for (const id of people) gen[id] = 0
  // parents above children; couples and siblings on the same row. A loop (someone their own
  // grandparent) stops after enough rounds instead of growing forever.
  for (let k = 0; k < people.length * 2 + 2; k++) {
    let changed = false
    for (const r of fam) {
      if (r.type === 'parent') {
        if (gen[r.b] < gen[r.a] + 1) (gen[r.b] = gen[r.a] + 1), (changed = true)
      } else if (gen[r.a] !== gen[r.b]) {
        const g = Math.max(gen[r.a], gen[r.b])
        gen[r.a] = gen[r.b] = g
        changed = true
      }
    }
    if (!changed) break
  }
  // pull parents down to just above their highest child, so in-laws do not float at the top
  for (let k = 0; k < people.length; k++) {
    let changed = false
    for (const id of people) {
      const kids = fam.filter((r) => r.type === 'parent' && r.a === id).map((r) => gen[r.b])
      const partners = fam.filter((r) => r.type === 'spouse' && (r.a === id || r.b === id))
      const hasParents = fam.some((r) => r.type === 'parent' && r.b === id)
      const hasSibs = fam.some((r) => r.type === 'sibling' && (r.a === id || r.b === id))
      if (!kids.length || hasParents || hasSibs || partners.length) continue
      const want = Math.min(...kids) - 1
      if (want > gen[id]) (gen[id] = want), (changed = true)
    }
    if (!changed) break
  }
  const rows: string[][] = []
  for (const id of people) (rows[gen[id]] ??= []).push(id)
  const spouses = (id: string) => fam.filter((r) => r.type === 'spouse' && (r.a === id || r.b === id)).map((r) => (r.a === id ? r.b : r.a))
  const parentsOf = (id: string) => fam.filter((r) => r.type === 'parent' && r.b === id).map((r) => r.a)
  const sibsOf = (id: string) => fam.filter((r) => r.type === 'sibling' && (r.a === id || r.b === id)).map((r) => (r.a === id ? r.b : r.a))
  const pos: Record<string, Point> = {}
  const order = (id: string) => ids.indexOf(id)
  for (let g = 0; g < rows.length; g++) {
    const row = (rows[g] ?? []).slice().sort((x, y) => order(x) - order(y))
    // units: a couple (or one person) sits together
    const unitOf = new Map<string, string[]>()
    const units: string[][] = []
    for (const id of row) {
      if (unitOf.has(id)) continue
      const unit = [id]
      for (let i = 0; i < unit.length; i++) for (const s of spouses(unit[i])) if (!unit.includes(s) && gen[s] === g) unit.push(s)
      for (const u of unit) unitOf.set(u, unit)
      units.push(unit)
    }
    // where each unit wants to be: under its parents, or next to its siblings already placed
    const want = (unit: string[]): number => {
      const xs: number[] = []
      for (const id of unit) for (const p of parentsOf(id)) if (pos[p]) xs.push(pos[p].x)
      if (!xs.length) for (const id of unit) for (const s of sibsOf(id)) if (pos[s]) xs.push(pos[s].x)
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Number.NaN
    }
    const wanted = units.map((u, i) => ({ u, w: want(u), i }))
    const anchored = wanted.filter((x) => !Number.isNaN(x.w))
    // a unit with no anchor stays in its first-come order, after the anchored ones
    const sorted = [...anchored.sort((a, b) => a.w - b.w || a.i - b.i), ...wanted.filter((x) => Number.isNaN(x.w))]
    let end = -Infinity
    for (const { u, w } of sorted) {
      // a child of these parents stands first; the partner who married in stands beside
      const kidFirst = [...u].sort((x, y) => (parentsOf(y).length ? 1 : 0) - (parentsOf(x).length ? 1 : 0))
      const span = u.length * TREE_W + (u.length - 1) * (TREE_GAP / 2)
      let start = Number.isNaN(w) ? (end === -Infinity ? 0 : end + TREE_GAP) : w + TREE_W / 2 - span / 2
      if (end !== -Infinity && start < end + TREE_GAP) start = end + TREE_GAP
      kidFirst.forEach((id, k) => (pos[id] = { x: start + k * (TREE_W + TREE_GAP / 2), y: g * TREE_ROW }))
      end = start + span
    }
  }
  // shift so the left edge is at 0
  const xs = people.map((id) => pos[id].x)
  const min = xs.length ? Math.min(...xs) : 0
  for (const id of people) pos[id] = { x: Math.round(pos[id].x - min), y: pos[id].y }
  const width = xs.length ? Math.max(...people.map((id) => pos[id].x)) + TREE_W : 0
  return { pos, gen, loose, width, height: rows.length * TREE_ROW }
}

/** The children of a couple (or one parent) in the tree, for drawing one line down to them */
export function treeFamilies(ids: string[], rels: Relation[]): { parents: string[]; kids: string[] }[] {
  const inSet = new Set(ids)
  const par = rels.filter((r) => r.type === 'parent' && inSet.has(r.a) && inSet.has(r.b))
  const byKid = new Map<string, string[]>()
  for (const r of par) byKid.set(r.b, [...(byKid.get(r.b) ?? []), r.a])
  const fams = new Map<string, { parents: string[]; kids: string[] }>()
  for (const [kid, ps] of byKid) {
    const key = [...ps].sort().join('|')
    const f = fams.get(key) ?? { parents: [...ps].sort(), kids: [] }
    f.kids.push(kid)
    fams.set(key, f)
  }
  return [...fams.values()]
}
