// Writing days (feature 47): how much was written each day. Statistics only, no goals, no streaks.
// A small "today" figure in the status bar opens the window with the last month as bars, half a
// year as a calendar, and the days as a table.

import { tx, intlLocale, getLocale } from '@shared/i18n'
import { useEffect, useMemo, useState } from 'react'
import { dayKey, keyTime, lastDays, minutesOf, parseDay, summarize, type DayRow, type WritingLog } from '@shared/writinglog'
import { api } from '../api'
import { Icon } from './Icons'

/** The book's log, read again every half minute (saves keep adding to it) */
export function useWritingLog(bookPath: string | null, tick = 0): WritingLog | null {
  const [log, setLog] = useState<WritingLog | null>(null)
  useEffect(() => {
    if (!bookPath) return setLog(null)
    let alive = true
    const load = () => void api.writingLog(bookPath).then((r) => alive && r.ok && r.value && setLog(r.value))
    load()
    const t = setInterval(load, 30000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [bookPath, tick])
  return log
}

/**
 * Feature 78: counts writing time in the open book. Every key that changes text in a chapter
 * (letters, Backspace, Delete, Enter) adds the time since the key before it, unless the pause was
 * long; the sum goes to the main process every half minute and when the book or the window closes.
 */
export function useWritingTime(bookPath: string | null): void {
  useEffect(() => {
    if (!bookPath) return
    let last = 0
    let ms = 0
    const send = () => {
      if (ms >= 1000) api.writingTime(bookPath, ms / 1000)
      ms = 0
    }
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key.length !== 1 && e.key !== 'Backspace' && e.key !== 'Delete' && e.key !== 'Enter') return
      const t = e.target as HTMLElement | null
      if (!t?.isContentEditable || !t.closest('.ProseMirror')) return
      const now = Date.now()
      ms += keyTime(last, now)
      last = now
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('beforeunload', send)
    const timer = setInterval(send, 30000)
    return () => {
      send()
      clearInterval(timer)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('beforeunload', send)
    }
  }, [bookPath])
}

/** Writing time as the writer reads it: "42 דק׳" or "2:05 שעות" */
export function timeText(secs: number | undefined): string {
  const m = minutesOf(secs)
  if (m < 60) return tx('{0} דק׳', m)
  return tx('{0}:{1} שעות', Math.floor(m / 60), String(m % 60).padStart(2, '0'))
}

const fmt = (n: number) => n.toLocaleString(intlLocale())
// the sign stays in front of the number in right-to-left text (LRI … PDI)
const signed = (n: number) => `\u2066${n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '0'}\u2069`
const daysWord = (n: number) => (n === 1 ? tx('יום כתיבה אחד') : tx('{0} ימי כתיבה', n))
const DAY_NAMES = getLocale() === 'he' ? ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'] : [0, 1, 2, 3, 4, 5, 6].map((i) => new Date(2024, 0, 7 + i).toLocaleDateString(intlLocale(), { weekday: 'short' }))
function dateLabel(key: string, withYear = false): string {
  const d = parseDay(key)
  return tx('יום {0} {1}.{2}{3}', DAY_NAMES[d.getDay()], d.getDate(), d.getMonth() + 1, withYear ? `.${d.getFullYear()}` : '')
}

/** The status bar's figure */
export function TodayWords({ log, onOpen }: { log: WritingLog | null; onOpen: () => void }) {
  const today = log?.[dayKey()]
  return (
    <button className="sb-btn" title={tx('ימי כתיבה: כמה נכתב בכל יום וכמה זמן (סטטיסטיקה בלבד)')} onClick={onOpen}>
      <Icon name="chart" size={13} />
      {tx('היום: {0} מילים', today ? signed(today.net) : '0')}
      {minutesOf(today?.secs) > 0 && <span className="sb-time">{' · ' + timeText(today?.secs)}</span>}
    </button>
  )
}

export function WritingDaysDialog({ bookPath, bookTitle, onClose }: { bookPath: string; bookTitle: string; onClose: () => void }) {
  const log = useWritingLog(bookPath)
  const [hover, setHover] = useState<(DayRow & { x: number; y: number }) | null>(null)
  const [table, setTable] = useState(false)
  /** Feature 78: the month's bars show words or writing time */
  const [barsBy, setBarsBy] = useState<'words' | 'time'>('words')
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  const today = new Date()
  const todayKey = dayKey(today)
  const month = useMemo(() => (log ? lastDays(log, 30, today) : []), [log]) // eslint-disable-line react-hooks/exhaustive-deps
  const week = log ? summarize(log, dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6)), todayKey) : null
  const last30 = log ? summarize(log, month[0]?.day ?? todayKey, todayKey) : null
  const all = log ? summarize(log, '0000-00-00', '9999-99-99') : null
  const t = log?.[todayKey]

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wdays" role="dialog" aria-label={tx('ימי כתיבה')} tabIndex={-1}>
        <div className="wd-head">
          <h2>{tx('ימי כתיבה · {0}', bookTitle)}</h2>
          <span className="grow" />
          <button className="ib icon" aria-label={tx('סגירה')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <p>{tx('כמה מילים נוספו לספר בכל יום. סטטיסטיקה בלבד, בלי יעדים. נספר מכל שמירה בהכריכייה (שינויים שנעשו ב-Word לא נספרים).')}</p>
        <p className="lp-note">{tx('זמן כתיבה: הזמן שבו הקלדת בפרקים. הפסקה של יותר משתי דקות לא נספרת.')}</p>
        {!log ? (
          <p>{tx('טוען…')}</p>
        ) : (
          <>
            <div className="wd-tiles">
              <Tile label={tx('היום')} value={t ? signed(t.net) : '0'} sub={t && t.added !== t.net ? tx('נכתבו {0}, השאר נמחק או שוכתב', fmt(t.added)) : tx('מילים')} time={t?.secs} />
              <Tile label={tx('7 הימים האחרונים')} value={signed(week!.words)} sub={daysWord(week!.days)} time={week!.secs} />
              <Tile label={tx('30 הימים האחרונים')} value={signed(last30!.words)} sub={daysWord(last30!.days)} time={last30!.secs} />
              <Tile label={tx('מאז שהתחילה הספירה')} value={signed(all!.words)} sub={all!.best ? tx('היום הכי פורה: {0}, {1}', dateLabel(all!.best.day, true), fmt(all!.best.net)) : tx('עדיין אין ימים')} time={all!.secs} />
            </div>
            <section className="wd-sec">
              <div className="wd-sec-head">
                <h3>{tx('30 הימים האחרונים')}</h3>
                <span className="grow" />
                <div className="seg" role="tablist" aria-label={tx('מה העמודות מראות')}>
                  <button role="tab" aria-selected={barsBy === 'words'} onClick={() => setBarsBy('words')}>
                    {tx('מילים')}
                  </button>
                  <button role="tab" aria-selected={barsBy === 'time'} onClick={() => setBarsBy('time')}>
                    {tx('זמן כתיבה')}
                  </button>
                </div>
              </div>
              <MonthBars days={month} by={barsBy} onHover={setHover} />
            </section>
            <section className="wd-sec">
              <h3>{tx('חצי שנה')}</h3>
              <Calendar log={log} today={today} onHover={setHover} />
            </section>
            <button className="ib wd-tbl" aria-expanded={table} onClick={() => setTable(!table)}>
              <Icon name="chev" size={12} /> {table ? tx('הסתרת הטבלה') : tx('כל הימים כטבלה')}
            </button>
            {table && <DayTable log={log} />}
          </>
        )}
        {hover && (
          <div className="wd-tip" style={{ top: hover.y, left: hover.x }} role="tooltip">
            <b>{dateLabel(hover.day, true)}</b>
            <span>{tx('{0} מילים', signed(hover.net))}</span>
            {hover.added !== hover.net && hover.added > 0 && <small>{tx('נכתבו {0}', fmt(hover.added))}</small>}
            {minutesOf(hover.secs) > 0 && <small>{tx('זמן כתיבה: {0}', timeText(hover.secs))}</small>}
          </div>
        )}
      </div>
    </div>
  )
}

function Tile({ label, value, sub, time }: { label: string; value: string; sub: string; time?: number }) {
  return (
    <div className="wd-tile">
      <span className="wd-tl">{label}</span>
      <span className="wd-tv">{value}</span>
      <span className="wd-ts">{sub}</span>
      <span className="wd-ts wd-time">
        <Icon name="clock" size={11} /> {timeText(time)}
      </span>
    </div>
  )
}

type Hover = (h: (DayRow & { x: number; y: number }) | null) => void
const tipAt = (e: React.MouseEvent, host: Element | null) => {
  const r = (e.currentTarget as Element).getBoundingClientRect()
  const box = host?.getBoundingClientRect() ?? { left: 0, top: 0 }
  // the window scrolls: the tip is placed inside its content
  return { x: r.left + r.width / 2 - box.left, y: r.top - box.top + (host?.scrollTop ?? 0) - 8 }
}

/** One bar a day, oldest on the right (reading order). Days that removed words dip below the line. */
function MonthBars({ days, by, onHover }: { days: DayRow[]; by: 'words' | 'time'; onHover: Hover }) {
  const W = 600
  const H = 150
  // feature 78: by time, a bar is the day's minutes (never below the line)
  const val = (d: DayRow) => (by === 'time' ? minutesOf(d.secs) : d.net)
  const max = Math.max(1, ...days.map(val))
  const min = Math.min(0, ...days.map(val))
  const span = max - min || 1
  const base = 8 + ((H - 28) * max) / span
  const slot = W / days.length
  const bw = Math.max(4, slot - 6)
  const y = (v: number) => base - ((H - 28) * v) / span
  return (
    <svg className="wd-bars" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={by === 'time' ? tx('דקות כתיבה בכל יום ב-30 הימים האחרונים') : tx('מילים בכל יום ב-30 הימים האחרונים')} onMouseLeave={() => onHover(null)}>
      <line x1="0" x2={W} y1={base} y2={base} className="wd-base" />
      <text x={W - 2} y={14} className="wd-ax" textAnchor="end">
        {by === 'time' ? timeText(max * 60) : fmt(max)}
      </text>
      {days.map((d, i) => {
        // the oldest day is at the right, so the month reads like a Hebrew line
        const x = W - (i + 1) * slot + (slot - bw) / 2
        const v = val(d)
        const h = Math.abs(y(v) - base)
        const up = v >= 0
        const top = up ? base - h : base
        const r = Math.min(4, bw / 2, h)
        const path = !v
          ? ''
          : up
            ? `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${base} Z`
            : `M${x},${base} V${base + h - r} Q${x},${base + h} ${x + r},${base + h} H${x + bw - r} Q${x + bw},${base + h} ${x + bw},${base + h - r} V${base} Z`
        const isToday = i === days.length - 1
        const d0 = parseDay(d.day)
        return (
          <g key={d.day} onMouseEnter={(e) => onHover({ ...d, ...tipAt(e, (e.currentTarget as Element).closest('.wdays')) })}>
            <rect x={W - (i + 1) * slot} y={0} width={slot} height={H} fill="transparent" />
            {path && <path d={path} className={up ? (by === 'time' ? 'wd-bar time' : 'wd-bar') : 'wd-bar neg'} />}
            {(d0.getDate() === 1 || isToday || i === 0) && (
              <text x={x + bw / 2} y={H - 4} className={`wd-ax${isToday ? ' today' : ''}`} textAnchor="middle">
                {isToday ? tx('היום') : `${d0.getDate()}.${d0.getMonth() + 1}`}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

/** Half a year, a column per week (the newest on the left), a row per weekday; darker = more words */
function Calendar({ log, today, onHover }: { log: WritingLog; today: Date; onHover: Hover }) {
  const weeks = 26
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (6 - today.getDay()))
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - weeks * 7 + 1)
  const cells: (DayRow & { col: number; row: number; future: boolean })[] = []
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    const k = dayKey(d)
    cells.push({ day: k, net: log[k]?.net ?? 0, added: log[k]?.added ?? 0, secs: log[k]?.secs ?? 0, col: Math.floor(i / 7), row: d.getDay(), future: d > today })
  }
  // shades by the writer's own best day in this half year, never a fixed target
  const top = Math.max(0, ...cells.map((c) => c.net))
  const level = (n: number) => (n <= 0 || !top ? 0 : Math.max(1, Math.ceil((4 * n) / top)))
  const S = 14
  const G = 3
  const W = 22 + weeks * (S + G)
  const H = 7 * (S + G) + 18
  let lastMonth = -1
  return (
    <div className="wd-cal-wrap">
      <svg className="wd-cal" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={tx('ימי כתיבה בחצי השנה האחרונה')} onMouseLeave={() => onHover(null)}>
        {[0, 2, 4, 6].map((r) => (
          <text key={r} x={W - 2} y={18 + r * (S + G) + S - 3} className="wd-ax" textAnchor="end">
            {DAY_NAMES[r]}
          </text>
        ))}
        {cells.map((c) => {
          const x = W - 22 - (c.col + 1) * (S + G)
          const yy = 18 + c.row * (S + G)
          const d = parseDay(c.day)
          let label = null
          if (c.row === 0 && d.getMonth() !== lastMonth) {
            lastMonth = d.getMonth()
            label = (
              <text x={x + S} y={11} className="wd-ax" textAnchor="end">
                {d.toLocaleDateString(intlLocale(), { month: 'short' })}
              </text>
            )
          }
          return (
            <g key={c.day}>
              {label}
              {!c.future && (
                <rect
                  x={x}
                  y={yy}
                  width={S}
                  height={S}
                  rx={3}
                  className={`wd-c l${level(c.net)}${c.day === dayKey(today) ? ' today' : ''}`}
                  onMouseEnter={(e) => onHover({ day: c.day, net: c.net, added: c.added, secs: c.secs, ...tipAt(e, (e.currentTarget as Element).closest('.wdays')) })}
                />
              )}
            </g>
          )
        })}
      </svg>
      <div className="wd-legend" aria-hidden="true">
        {tx('פחות')} <i className="wd-c l0" />
        <i className="wd-c l1" />
        <i className="wd-c l2" />
        <i className="wd-c l3" />
        <i className="wd-c l4" /> {tx('יותר')}
      </div>
    </div>
  )
}

function DayTable({ log }: { log: WritingLog }) {
  const rows = Object.entries(log)
    .filter(([, e]) => e.net || e.added || minutesOf(e.secs))
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
  if (!rows.length) return <p>{tx('עדיין אין ימים רשומים.')}</p>
  return (
    <div className="wd-table-wrap">
      <table className="wd-table">
        <thead>
          <tr>
            <th>{tx('יום')}</th>
            <th>{tx('מילים (נטו)')}</th>
            <th>{tx('נכתבו')}</th>
            <th>{tx('זמן כתיבה')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, e]) => (
            <tr key={k}>
              <td>{dateLabel(k, true)}</td>
              <td>{signed(e.net)}</td>
              <td>{fmt(e.added)}</td>
              <td>{minutesOf(e.secs) ? timeText(e.secs) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
