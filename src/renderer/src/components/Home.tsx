import { tx, intlLocale, getLocale } from '@shared/i18n'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RecentBook } from '@shared/types'
import { Icon } from './Icons'
import { RenameField } from './Binder'
import wordmarkHe from '../assets/wordmark.svg'
import wordmarkEn from '../assets/wordmark-en.svg'
import wordmarkRu from '../assets/wordmark-ru.svg'
// feature 39: the logo follows the interface language
const wordmark = { he: wordmarkHe, en: wordmarkEn, ru: wordmarkRu }[getLocale()]
import { UpdateStatus } from './Update'

const COVER_COLORS = ['#0F3B33', '#6B2E3A', '#2D3F63', '#5A4A2A', '#3E2F57', '#2F5A4E']

function coverColor(path: string): string {
  let h = 0
  for (const ch of path) h = (h * 31 + ch.charCodeAt(0)) | 0
  return COVER_COLORS[Math.abs(h) % COVER_COLORS.length]
}

function when(ts: number): string {
  const d = new Date(ts)
  const today = new Date()
  const time = d.toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === today.toDateString()) return tx('נפתח היום ב־{0}', time)
  const y = new Date(today)
  y.setDate(today.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return tx('נפתח אתמול')
  return tx('נפתח ב־{0}.{1}', d.getDate(), d.getMonth() + 1)
}

interface Props {
  books: RecentBook[]
  onOpen: (path: string) => void
  onNew: () => void
  onOpenFolder: () => void
  /** A new book from an existing manuscript in Word (feature 42) */
  onImport: () => void
  onForget: (path: string) => void
  onRename: (path: string, title: string) => void
  onArchive: (path: string, archived: boolean) => void
  /** Round 16: the book's folder is not here; choose where it is on this computer */
  onRelocate: (path: string) => void
}

const ARCH_KEY = 'hakirchia.archiveOpen'

export function Home({ books, onOpen, onNew, onOpenFolder, onImport, onForget, onRename, onArchive, onRelocate }: Props) {
  const [menu, setMenu] = useState<{ book: RecentBook; x: number; y: number } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [archOpen, setArchOpen] = useState(() => {
    try {
      return localStorage.getItem(ARCH_KEY) === '1'
    } catch {
      return false
    }
  })
  const menuRef = useRef<HTMLDivElement>(null)
  // RTL: the menu opens to the left of the pointer, and stays inside the window.
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!menu || !el) return
    const { width, height } = el.getBoundingClientRect()
    const left = menu.x - width >= 8 ? menu.x - width : Math.min(menu.x, window.innerWidth - width - 8)
    const top = Math.min(menu.y, window.innerHeight - height - 8)
    el.style.left = `${Math.max(8, left)}px`
    el.style.top = `${Math.max(8, top)}px`
    el.style.visibility = 'visible'
  }, [menu])
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    return () => (window.removeEventListener('click', close), window.removeEventListener('blur', close))
  }, [menu])
  const toggleArch = () => {
    setArchOpen(!archOpen)
    try {
      localStorage.setItem(ARCH_KEY, archOpen ? '0' : '1')
    } catch {
      /* not remembered */
    }
  }
  const shelf = books.filter((b) => !b.archived)
  const archived = books.filter((b) => b.archived)
  const card = (b: RecentBook) => (
    <div key={b.path} className={`book${b.exists ? '' : ' missing'}${b.archived ? ' archived' : ''}`}>
      <button
        className="book-btn"
        title={b.exists ? tx('{0}\nקליק ימני: שינוי שם, ארכוב', b.path) : tx('התיקייה לא זמינה במחשב הזה:\n{0}\nלחיצה: בחירת המקום שלה במחשב הזה. קליק ימני: עוד אפשרויות', b.path)}
        onClick={() => (b.exists ? onOpen(b.path) : onRelocate(b.path))}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setMenu({ book: b, x: e.clientX, y: e.clientY })
        }}
      >
        <div className="cover" style={{ backgroundColor: coverColor(b.id ?? b.path) }}>
          <div>
            <div className="ct">{b.title}</div>
            <div className="band" />
          </div>
          <div className="cs">{tx('{0} פרקים', b.chapterCount)}</div>
        </div>
      </button>
      <div className="meta">
        {renaming === b.path ? (
          <RenameField
            initial={b.title}
            label={tx('שם הספר')}
            onDone={(t) => {
              setRenaming(null)
              if (t && t !== b.title) onRename(b.path, t)
            }}
          />
        ) : (
          <b>{b.title}</b>
        )}
        {b.exists ? when(b.lastOpened) : tx('לא זמין במחשב הזה. לחיצה לבחירת המקום')}
      </div>
    </div>
  )
  return (
    <section className="home">
      <img className="wordmark" src={wordmark} alt={tx('הַכְּרִיכִיָּה')} />
      <div className="app-version">{tx('גרסה')} {__APP_VERSION__}</div>
      <UpdateStatus />
      <div className="hhead">
        <h2>{tx('הספרים שלי')}</h2>
        <span className="grow" />
        <button className="btn ghost" title={tx('ספר חדש מקובץ Word ארוך (למשל ספר שהורד מגוגל דוקס), מחולק לפרקים לפי הכותרות')} onClick={onImport}>
          {tx('ייבוא כתב יד מ־Word')}
        </button>
        <button className="btn ghost" onClick={onOpenFolder}>
          {tx('פתיחת תיקיית ספר קיימת')}
        </button>
      </div>
      {books.length === 0 && (
        <div className="welcome">
          {tx('ברוכים הבאים ל')}<b>{tx('הכריכייה')}</b>{tx('. כל ספר הוא תיקייה במחשב, וכל פרק בו הוא קובץ Word נפרד בתוך התיקייה "פרקים". אפשר להתחיל ב')}<b>{tx('ספר חדש')}</b>.
        </div>
      )}
      <div className="shelf">
        {shelf.map(card)}
        <button className="book new" onClick={onNew}>
          <div className="cover">
            <Icon name="plus" size={28} />
            <span>{tx('ספר חדש')}</span>
          </div>
          <div className="meta">
            <b>&nbsp;</b>{tx('תיקייה חדשה עם פרק ראשון')}
          </div>
        </button>
      </div>
      {archived.length > 0 && (
        <div className="archive">
          <button className="ib arch-toggle" aria-expanded={archOpen} onClick={toggleArch}>
            <span className={`chev${archOpen ? '' : ' closed'}`}>
              <Icon name="chev" size={12} />
            </span>
            {tx('ארכיון')} <span className="count">{archived.length}</span>
          </button>
          {archOpen && <div className="shelf">{archived.map(card)}</div>}
        </div>
      )}
      {menu && (
        <div ref={menuRef} className="menu" role="menu" style={{ position: 'fixed', left: menu.x, top: menu.y, visibility: 'hidden' }} onClick={(e) => e.stopPropagation()}>
          {!menu.book.exists && (
            <button role="menuitem" onClick={() => (setMenu(null), onRelocate(menu.book.path))}>
              <Icon name="folder" /> {tx('בחירת נתיב מחדש (במחשב הזה)…')}
            </button>
          )}
          {menu.book.exists && (
            <button role="menuitem" onClick={() => (setMenu(null), onOpen(menu.book.path))}>
              <Icon name="book" /> {tx('פתיחה')}
            </button>
          )}
          {menu.book.exists && (
            <button role="menuitem" onClick={() => (setMenu(null), setRenaming(menu.book.path))}>
              <Icon name="rename" /> {tx('שינוי שם (גם שם התיקייה)')}
            </button>
          )}
          <button role="menuitem" onClick={() => (setMenu(null), onArchive(menu.book.path, !menu.book.archived))}>
            <Icon name="folder" /> {menu.book.archived ? tx('החזרה מהארכיון למדף') : tx('העברה לארכיון')}
          </button>
          <button role="menuitem" onClick={() => (setMenu(null), onForget(menu.book.path))}>
            <Icon name="close" /> {tx('הסרה מהרשימה (הקבצים נשארים)')}
          </button>
        </div>
      )}
    </section>
  )
}
