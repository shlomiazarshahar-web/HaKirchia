// Round 22 (v3.1.0): feature 74 world pages, feature 73 relationship map and family tree.
import { describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { normalizeBackground, worldTemplate, type Material, type Relation } from '../src/shared/background'
import { familyTree, placeOnMap, relationFrom, relationsOf, treeFamilies, TREE_ROW } from '../src/shared/relations'
import { backgroundText } from '../src/shared/review'

vi.mock('electron', () => ({ shell: { trashItem: async () => undefined } }))
const project = await import('../src/main/project')

const mat = (id: string, p: Partial<Material> = {}): Material => ({ id, kind: 'character', name: id, aliases: [], tags: [], fields: [], file: `דמויות/${id}.docx`, attachments: [], at: 0, ...p })
let n = 0
const rel = (a: string, type: Relation['type'], b: string, label = ''): Relation => ({ id: `r${n++}`, a, b, type, label, note: '' })

describe('feature 74: world pages', () => {
  it('a new world page has the ready fields of its kind and its own folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hk-'))
    const book = await project.createBook(root, 'ספר')
    const r = await project.createMaterial(book.path, 'world', undefined, 'magic')
    expect(r.value).toMatchObject({ kind: 'world', template: 'magic', name: 'מערכת קסם חדשה', file: 'עולם/מערכת קסם חדשה.docx' })
    expect(r.value.fields.map((f) => f.label)).toEqual(worldTemplate('magic').fields)
    expect(existsSync(join(book.path, 'חומרי רקע', 'עולם', 'מערכת קסם חדשה.docx'))).toBe(true)
    // the kind survives reopening the book; a blank page is "free"
    const blank = await project.createMaterial(book.path, 'world')
    expect(blank.value.template).toBe('free')
    expect(blank.value.fields).toEqual([])
    const again = await project.openBook(book.path)
    expect(again.materials.find((m) => m.id === r.value.id)?.template).toBe('magic')
  })

  it('a character page no longer starts with a free "relations" field (it has its own section)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hk-'))
    const book = await project.createBook(root, 'ספר')
    const r = await project.createMaterial(book.path, 'character')
    expect(r.value.fields.map((f) => f.label)).not.toContain('קשרים')
  })

  it('reaches Claude reviews with its kind', () => {
    const text = backgroundText([{ kind: 'world', what: 'מערכת קסם', name: 'אש הכוכבים', aliases: [], tags: [], fields: [{ label: 'המחיר', value: 'שנה מהחיים' }], notes: '', relations: [] }], [])
    expect(text).toContain('[עולם: מערכת קסם] אש הכוכבים')
    expect(text).toContain('המחיר: שנה מהחיים')
  })
})

describe('feature 73: relations', () => {
  it('reads valid relations only and drops those of deleted pages', () => {
    const bg = normalizeBackground(
      {
        materials: [mat('a'), mat('b')],
        relations: [rel('a', 'parent', 'b'), rel('a', 'friend', 'gone'), rel('a', 'friend', 'a'), { id: 'x', a: 'b', b: 'a', type: 'weird' }],
        relPos: { a: { x: 1, y: 2 }, gone: { x: 0, y: 0 }, b: { x: 'no' } }
      },
      []
    )
    expect(bg.relations.map((r) => r.type)).toEqual(['parent', 'other'])
    expect(bg.relPos).toEqual({ a: { x: 1, y: 2 } })
  })

  it('reads each side in words, and the writer’s own words win', () => {
    const r = rel('mom', 'parent', 'kid')
    expect(relationFrom(r, 'mom')).toBe('הורה של')
    expect(relationFrom(r, 'kid')).toBe('ילד או ילדה של')
    expect(relationFrom({ ...r, label: 'אמא חורגת' }, 'kid')).toBe('אמא חורגת')
    expect(relationsOf([r, rel('x', 'friend', 'y')], 'kid')).toEqual([{ rel: r, other: 'mom' }])
  })

  it('deleting a character removes its relations and its place on the map', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hk-'))
    let book = await project.createBook(root, 'ספר')
    const a = (await project.createMaterial(book.path, 'character', 'אבא')).value
    const b = (await project.createMaterial(book.path, 'character', 'בת')).value
    book = (await project.setRelations(book.path, [rel(a.id, 'parent', b.id)], { [a.id]: { x: 5, y: 5 }, [b.id]: { x: 50, y: 5 } })).book
    expect(book.relations).toHaveLength(1)
    book = (await project.deleteMaterial(book.path, a.id)).book
    expect(book.relations).toEqual([])
    expect(Object.keys(book.relPos)).toEqual([b.id])
  })

  it('places new characters on the map without moving the placed ones', () => {
    const fixed = { a: { x: 0, y: 0 } }
    const pos = placeOnMap(['a', 'b', 'c'], [rel('a', 'friend', 'b'), rel('b', 'enemy', 'c')], fixed)
    expect(pos.a).toEqual({ x: 0, y: 0 })
    expect(Object.keys(pos).sort()).toEqual(['a', 'b', 'c'])
    const d = (p: string, q: string) => Math.hypot(pos[p].x - pos[q].x, pos[p].y - pos[q].y)
    expect(d('a', 'b')).toBeGreaterThan(80)
    expect(d('b', 'c')).toBeGreaterThan(80)
    // the same every time
    expect(placeOnMap(['a', 'b', 'c'], [rel('a', 'friend', 'b'), rel('b', 'enemy', 'c')], fixed)).toEqual(pos)
  })

  it('builds a family tree by generations: couples side by side, children under their parents', () => {
    const rels = [
      rel('grandpa', 'spouse', 'grandma'),
      rel('grandpa', 'parent', 'dad'),
      rel('grandma', 'parent', 'dad'),
      rel('grandpa', 'parent', 'aunt'),
      rel('dad', 'sibling', 'aunt'),
      rel('dad', 'spouse', 'mom'),
      rel('dad', 'parent', 'noa'),
      rel('mom', 'parent', 'noa'),
      rel('mom', 'parent', 'tom'),
      rel('noa', 'friend', 'ben')
    ]
    const ids = ['noa', 'tom', 'ben', 'mom', 'dad', 'aunt', 'grandma', 'grandpa']
    const t = familyTree(ids, rels)
    expect(t.gen).toMatchObject({ grandpa: 0, grandma: 0, dad: 1, aunt: 1, mom: 1, noa: 2, tom: 2 })
    expect(t.loose).toEqual(['ben'])
    expect(t.pos.noa.y).toBe(2 * TREE_ROW)
    // no two people of a generation overlap
    for (const g of [0, 1, 2]) {
      const xs = ids.filter((id) => t.gen[id] === g).map((id) => t.pos[id].x).sort((a, b) => a - b)
      for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(150)
    }
    // the couple stands side by side
    expect(Math.abs(t.pos.dad.x - t.pos.mom.x)).toBeLessThan(200)
    expect(treeFamilies(ids, rels)).toContainEqual({ parents: ['dad', 'mom'], kids: ['noa'] })
  })

  it('a loop of parents does not hang', () => {
    const t = familyTree(['a', 'b'], [rel('a', 'parent', 'b'), rel('b', 'parent', 'a')])
    expect(Object.keys(t.pos)).toHaveLength(2)
  })
})
