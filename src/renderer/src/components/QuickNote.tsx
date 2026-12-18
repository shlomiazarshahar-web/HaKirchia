// Feature 70: the small "quick note" window. It opens from a keyboard shortcut that works in every
// program; the note becomes the first card of the chosen book's idea pile (feature 59).
// Ctrl+Enter saves, Esc closes.

import { tx } from '@shared/i18n'
import { accentVars } from '@shared/accent'
import type { QuickNoteBook } from '@shared/quicknote'
import type { Theme } from '@shared/types'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { api } from '../api'
import { Icon, IconSprite } from './Icons'

export function QuickNote() {
  const [books, setBooks] = useState<QuickNoteBook[] | null>(null)
  const [bookPath, setBookPath] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [look, setLook] = useState<{ theme: Theme; accent: string }>({ theme: 'light', accent: '' })
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const textRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    void api.getSettings().then((s) => setLook({ theme: s.theme, accent: s.accent ?? '' }))
    void api.quickNoteBooks().then((b) => {
      setBooks(b)
      setBookPath(b[0]?.path ?? '')
    })
    textRef.current?.focus()
  }, [])

  const close = () => api.closeQuickNote()
  const save = async () => {
    if (saving || !bookPath || (!title.trim() && !text.trim())) return
    setSaving(true)
    setError('')
    const r = await api.saveQuickNote(bookPath, title, text)
    setSaving(false)
    if (!r.ok) return setError(r.error ?? tx('השמירה נכשלה'))
    setSaved(true)
    // a moment to see that it was saved, then the window goes
    setTimeout(close, 650)
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      void save()
    }
  }

  const empty = !title.trim() && !text.trim()
  return (
    <div className="app quicknote" data-mode={look.theme} style={(accentVars(look.accent, look.theme) ?? {}) as CSSProperties} onKeyDown={onKey}>
      <IconSprite />
      <div className="qn-head">
        <Icon name="quicknote" size={16} />
        <b>{tx('פתק מהיר לערימת הרעיונות')}</b>
        <span className="grow" />
        <button className="ib icon" aria-label={tx('סגירה')} title={tx('סגירה (Esc)')} onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {books && !books.length ? (
        <p className="lp-note qn-body">{tx('עוד אין ספרים. פותחים או יוצרים ספר בהכריכייה, ואז הפתקים נכנסים לערימת הרעיונות שלו.')}</p>
      ) : (
        <div className="qn-body">
          <label className="qn-book">
            <span>{tx('לספר')}</span>
            <select value={bookPath} onChange={(e) => setBookPath(e.target.value)} aria-label={tx('לאיזה ספר')}>
              {books?.map((b) => (
                <option key={b.path} value={b.path}>
                  {b.title}
                </option>
              ))}
            </select>
          </label>
          <input className="qn-title" dir="auto" value={title} placeholder={tx('כותרת (לא חובה)')} aria-label={tx('כותרת')} onChange={(e) => setTitle(e.target.value)} />
          <textarea ref={textRef} className="qn-text" dir="auto" value={text} placeholder={tx('מה עלה לך בראש?')} aria-label={tx('הפתק')} onChange={(e) => setText(e.target.value)} />
          <div className="qn-foot">
            {error ? <span className="qn-err">{error}</span> : saved ? <span className="qn-ok">{tx('נשמר בערימת הרעיונות ✓')}</span> : <span className="lp-note">{tx('Ctrl+Enter שומר · Esc סוגר')}</span>}
            <span className="grow" />
            <button className="btn" disabled={empty || saving || saved || !bookPath} onClick={() => void save()}>
              {tx('לערימה')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
