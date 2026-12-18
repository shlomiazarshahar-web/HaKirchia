// Feature 77: the book on the phone. The writer turns on a copy of the book (ePub and/or PDF) that
// updates by itself in a folder a few minutes after writing stops. The default folder is inside the
// book's folder, so a book kept in Google Drive is on the phone with no more setup.

import { tx, intlLocale } from '@shared/i18n'
import { useEffect, useState } from 'react'
import { PHONE_DIR, type PhoneCopy, type PhoneStatus } from '@shared/phonecopy'
import type { Book } from '@shared/types'
import { api } from '../api'
import { Icon } from './Icons'

const when = (ms: number) => new Date(ms).toLocaleString(intlLocale(), { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })

export function PhoneCopyDialog({ book, onBook, onClose }: { book: Book; onBook: (b: Book) => void; onClose: () => void }) {
  const [p, setP] = useState<PhoneCopy>(book.phoneCopy)
  const [st, setSt] = useState<PhoneStatus | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () => void api.phoneStatus(book.path).then((r) => r.ok && r.value && setSt(r.value))
  useEffect(() => {
    load()
    const t = setInterval(load, 3000)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => {
      clearInterval(t)
      window.removeEventListener('keydown', esc)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (next: PhoneCopy) => {
    // at least one kind of file
    if (!next.epub && !next.pdf) next = { ...next, epub: true }
    setP(next)
    const r = await api.setPhoneCopy(book.path, next)
    if (!r.ok || !r.value) return setError(r.error ?? tx('השמירה נכשלה'))
    setError('')
    onBook(r.value)
    load()
  }
  const now = async () => {
    setBusy(true)
    setError('')
    load()
    const r = await api.runPhoneCopy(book.path)
    setBusy(false)
    if (!r.ok) setError(tx('העדכון נכשל: {0}', r.error ?? ''))
    load()
  }
  const choose = async () => {
    const f = await api.choosePhoneFolder(book.path)
    if (f) await save({ ...p, folder: f })
  }
  const running = busy || !!st?.running

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog phone-dlg" role="dialog" aria-label={tx('הספר בטלפון')}>
        <h2>
          <Icon name="phone" /> {tx('הספר בטלפון')}
        </h2>
        <p>{tx('עותק של כל הספר שמתעדכן לבד בתיקייה, כמה דקות אחרי שמפסיקים לכתוב. כשהתיקייה בגוגל דרייב, פותחים את הקובץ בטלפון מאפליקציית Drive (או שולחים אותו לקינדל עם Send to Kindle).')}</p>
        <label className="set-row">
          <input type="checkbox" checked={p.on} onChange={(e) => void save({ ...p, on: e.target.checked })} />
          <b>{tx('לעדכן עותק לקריאה בטלפון')}</b>
        </label>
        <div className={`phone-opts${p.on ? '' : ' off'}`}>
          <div className="set-sub">{tx('סוג הקובץ')}</div>
          <label className="set-row">
            <input type="checkbox" checked={p.epub} disabled={!p.on} onChange={(e) => void save({ ...p, epub: e.target.checked })} />
            <span>ePub</span>
            <span className="set-ex">{tx('הטקסט זורם לפי המסך. הכי נוח בטלפון ובקינדל')}</span>
          </label>
          <label className="set-row">
            <input type="checkbox" checked={p.pdf} disabled={!p.on} onChange={(e) => void save({ ...p, pdf: e.target.checked })} />
            <span>PDF</span>
            <span className="set-ex">{tx('עמודי הספר כמו בהדפסה. לוקח יותר זמן להכין')}</span>
          </label>
          <div className="set-sub">{tx('תיקייה')}</div>
          <div className="phone-folder">
            <span className="phone-path" dir="ltr" title={st?.folder}>
              {st?.folder ?? '…'}
            </span>
            <button className="ib" disabled={!p.on} onClick={() => void choose()}>
              {tx('שינוי…')}
            </button>
            {p.folder && (
              <button className="ib" disabled={!p.on} title={tx('בחזרה לתיקייה "{0}" שבתוך תיקיית הספר', PHONE_DIR)} onClick={() => void save({ ...p, folder: '' })}>
                {tx('ברירת המחדל')}
              </button>
            )}
          </div>
          {!p.folder && <p className="lp-note">{tx('התיקייה "{0}" בתוך תיקיית הספר. אם הספר בגוגל דרייב, היא כבר מסונכרנת.', PHONE_DIR)}</p>}
        </div>

        <section className="phone-status">
          {running ? (
            <span>{tx('מעדכן את העותק…')}</span>
          ) : st?.files.length ? (
            st.files.map((f) => (
              <span key={f.format}>{tx('{0} עודכן {1}', f.format === 'epub' ? 'ePub' : 'PDF', when(f.at))}</span>
            ))
          ) : (
            <span className="lp-note">{tx('עוד אין עותק בתיקייה.')}</span>
          )}
          {!running && p.on && st && st.dueAt > Date.now() && <span className="lp-note">{tx('העדכון הבא בעוד {0} דק׳ (אחרי שמפסיקים לכתוב)', Math.max(1, Math.round((st.dueAt - Date.now()) / 60000)))}</span>}
          {(error || st?.error) && <span className="qn-err">{error || tx('העדכון האחרון נכשל: {0}', st!.error)}</span>}
        </section>

        <div className="actions">
          {st?.files[0] && (
            <button className="btn ghost" onClick={() => void api.showFile(st.files[0].path)}>
              {tx('פתיחת התיקייה')}
            </button>
          )}
          <button className="btn ghost" disabled={running || !p.on} onClick={() => void now()}>
            {tx('עדכון עכשיו')}
          </button>
          <button className="btn" onClick={onClose} autoFocus>
            {tx('סגירה')}
          </button>
        </div>
      </div>
    </div>
  )
}
