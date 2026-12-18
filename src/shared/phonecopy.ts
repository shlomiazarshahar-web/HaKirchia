// Feature 77: the book on the phone. A copy of the whole book (ePub and/or PDF) that updates by
// itself in a folder; when the folder is in Google Drive, the phone (or a Kindle, by "Send to
// Kindle") always has the latest version to read.

export interface PhoneCopy {
  on: boolean
  epub: boolean
  pdf: boolean
  /** Where the copies go; empty = the folder PHONE_DIR inside the book's folder */
  folder: string
}

/** The default folder, inside the book's folder (so a book in Google Drive syncs it as is) */
export const PHONE_DIR = 'לטלפון'

/** How long after the last change the copy is made (while writing, it would run all the time) */
export const PHONE_QUIET_MS = 3 * 60_000

export const DEFAULT_PHONE_COPY: PhoneCopy = { on: false, epub: true, pdf: false, folder: '' }

export function normalizePhoneCopy(raw: unknown): PhoneCopy {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PHONE_COPY }
  const o = raw as Record<string, unknown>
  const epub = o.epub !== false
  const pdf = o.pdf === true
  return {
    on: o.on === true && (epub || pdf),
    epub,
    pdf,
    folder: typeof o.folder === 'string' ? o.folder.slice(0, 1000) : ''
  }
}

export interface PhoneStatus {
  /** The folder the copies go to */
  folder: string
  /** The copies there now, with when each was last written (ms) */
  files: { format: 'epub' | 'pdf'; path: string; at: number }[]
  running: boolean
  /** A copy is waiting for the writer to stop typing (ms when it will run) */
  dueAt: number
  error: string
}
