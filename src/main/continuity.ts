// Round 3.3 (feature 71): the continuity bible's file in the book folder, "ספר המשכיות.json"
import { promises as fs } from 'fs'
import { join } from 'path'
import { CONTINUITY_FILE, normalizeContinuity, type Continuity } from '../shared/continuity'
import { serial } from './project'

export async function readContinuity(bookPath: string): Promise<Continuity> {
  try {
    return normalizeContinuity(JSON.parse(await fs.readFile(join(bookPath, CONTINUITY_FILE), 'utf8')))
  } catch {
    return normalizeContinuity(null)
  }
}

export function writeContinuity(bookPath: string, c: Continuity): Promise<Continuity> {
  return serial(bookPath, async () => {
    const file = join(bookPath, CONTINUITY_FILE)
    const clean = normalizeContinuity(c)
    await fs.writeFile(file + '.tmp', JSON.stringify({ app: 'hakirchia', ...clean }, null, 2), 'utf8')
    await fs.rename(file + '.tmp', file)
    return clean
  })
}
