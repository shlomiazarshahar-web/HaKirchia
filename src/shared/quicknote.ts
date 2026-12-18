// Feature 70: the quick note's keyboard shortcut (works in every program while the app runs)

export interface QuickNoteBook {
  path: string
  title: string
}

/** Electron accelerators the writer can pick from. Alt+Shift is left out: Windows uses it to switch the keyboard language. */
export const QUICK_NOTE_KEYS = [
  { key: 'Control+Alt+N', label: 'Ctrl+Alt+N' },
  { key: 'Control+Alt+I', label: 'Ctrl+Alt+I' },
  { key: 'Control+Alt+Space', label: 'Ctrl+Alt+Space' },
  { key: 'Control+Shift+Space', label: 'Ctrl+Shift+Space' },
  { key: '', label: '' }
] as const

export const QUICK_NOTE_DEFAULT = 'Control+Alt+N'

export const quickNoteLabel = (key: string): string => QUICK_NOTE_KEYS.find((k) => k.key === key)?.label ?? key
