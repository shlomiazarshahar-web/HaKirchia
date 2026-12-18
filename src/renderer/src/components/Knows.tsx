// Round 3.3 "Claude מכיר את הספר": the panel beside the writing (contradictions, questions, facts), and
// the "מה הספר אומר" part of a background page.
import { intlLocale, tx } from '@shared/i18n'
import { useEffect, useRef, useState } from 'react'
import type { Book } from '@shared/types'
import { KIND_ONE, materialIcon, type Material, type MaterialKind } from '@shared/background'
import { waitingLinks, type Fact, type IssuePlace } from '@shared/continuity'
import { relationInfo } from '@shared/relations'
import { api } from '../api'
import { useAiReady } from '../ai'
import { fillFromFacts, noteBook, pageInfos, placeLinks, ask, cancelAsk, cancelUpdate, jumpToQuote, linkSubject, markFactField, newTalk, pendingCount, runUpdate, setIssue, useKnows } from '../knows'
import { AiSettingsDialog } from './Review'
import { Icon } from './Icons'
import type { JumpTarget } from '../nav'

type Tab = 'issues' | 'ask' | 'facts'

interface Props {
  book: Book
  onBook: (b: Book) => void
  goTo: (chapterId: string, t?: JumpTarget) => void
  openPage: (id: string) => void
  show: (text: string, error?: boolean) => void
  onClose: () => void
}

export function KnowsPanel({ book, onBook, goTo, openPage, show, onClose }: Props) {
  const k = useKnows(book)
  const [tab, setTab] = useState<Tab>('issues')
  const [pending, setPending] = useState<number | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const aiReady = useAiReady()
  const no = (id: string) => book.chapters.findIndex((c) => c.id === id) + 1
  const read = Object.keys(k.c.read).filter((id) => no(id) > 0).length
  const open = k.c.issues.filter((x) => x.status === 'open')

  // how many chapters the next update reads (new or changed since)
  const chapterKey = book.chapters.map((c) => c.id).join()
  useEffect(() => {
    let alive = true
    const check = () => void pendingCount(book).then((n) => alive && setPending(n))
    check()
    const t = setInterval(check, 8000)
    return () => {
      alive = false
      clearInterval(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.path, chapterKey, k.c, k.loaded])

  const update = async (again = false) => {
    if (!aiReady.ready) return setAiOpen(true)
    const err = await runUpdate(book, onBook, again)
    if (err) show(err, true)
    void pendingCount(book).then(setPending)
  }

  const chip = (p: IssuePlace) =>
    p.chapterId ? (
      <button className="kn-chip" title={tx('קפיצה למקום בפרק')} onClick={() => void jumpToQuote(book, p.chapterId, p.quote, goTo)}>
        {tx('פרק {0}', no(p.chapterId))}
        <Icon name="jump" />
      </button>
    ) : (
      <span className="kn-chip plain">{tx('דף הרקע')}</span>
    )

  return (
    <aside className="kn-panel" aria-label={tx('Claude מכיר את הספר')}>
      <div className="kn-head">
        <Icon name="spark" />
        <strong>{tx('Claude מכיר את הספר')}</strong>
        <span className="grow" />
        <button className="ib icon" title={tx('סגירה')} aria-label={tx('סגירה')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="kn-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'issues'} onClick={() => setTab('issues')}>
          {tx('סתירות')}
          {open.length > 0 && <span className="kn-count">{open.length}</span>}
        </button>
        <button role="tab" aria-selected={tab === 'ask'} onClick={() => setTab('ask')}>
          {tx('שאלות')}
        </button>
        <button role="tab" aria-selected={tab === 'facts'} onClick={() => setTab('facts')}>
          {tx('עובדות')}
        </button>
      </div>

      {tab !== 'ask' && (
        <div className="kn-status">
          {k.run ? (
            <>
              <span>{k.run.pages ? tx('מכניס את העובדות לדפי הרקע ולמפת הקשרים…') : tx('קורא את פרק "{0}" ({1} מתוך {2})…', k.run.title, k.run.i, k.run.n)}</span>
              <span className="grow" />
              <button className="ib" onClick={cancelUpdate}>
                {tx('עצירה')}
              </button>
            </>
          ) : (
            <>
              <span>
                {tx('נקראו {0} מתוך {1} פרקים', read, book.chapters.length)}
                {pending ? ` · ${tx('{0} חדשים או שהשתנו', pending)}` : ''}
              </span>
              <span className="grow" />
              {pending === 0 && read > 0 && (
                <button className="ib" disabled={!k.loaded} onClick={() => void update(true)} title={tx('Claude קורא שוב את כל הפרקים: עובדות, שדות וקשרים מחדש. סתירות שסימנת "בסדר" נשארות')}>
                  {tx('קריאה מחדש')}
                </button>
              )}
              <button className="btn kn-update" disabled={!k.loaded || pending === 0} onClick={() => void update()} title={tx('Claude קורא רק פרקים חדשים או כאלה שהשתנו מאז העדכון הקודם')}>
                {pending ? tx('עדכון ({0} פרקים)', pending) : tx('עדכון')}
              </button>
            </>
          )}
        </div>
      )}
      {tab !== 'ask' && k.note && !k.run && <p className="kn-note">{k.note}</p>}

      <div className="kn-body">
        {tab === 'issues' &&
          (open.length === 0 ? (
            <div className="bempty">{read ? tx('לא נמצאו סתירות פתוחות.') : tx('Claude עוד לא קרא את הספר. לוחצים "עדכון", והוא קורא כל פרק פעם אחת, רושם עובדות על הדמויות, המקומות והעולם, ומתריע כשמשהו לא מסתדר.')}</div>
          ) : (
            open.map((x) => (
              <div key={x.id} className="kn-card">
                <h4>
                  <span className="kn-dot" />
                  {x.title}
                </h4>
                {x.text && <p>{x.text}</p>}
                <div className="kn-vs">
                  <div>
                    {chip(x.a)}
                    {x.a.quote && <q>{x.a.quote}</q>}
                  </div>
                  {x.b && (
                    <div>
                      {chip(x.b)}
                      {x.b.quote && <q>{x.b.quote}</q>}
                    </div>
                  )}
                </div>
                <div className="kn-acts">
                  <button className="ib" title={tx('Claude יזכור ולא יעלה אותה שוב')} onClick={() => void setIssue(book, x.id, 'dismissed').catch((e) => show(String(e), true))}>
                    {tx('זו לא סתירה')}
                  </button>
                  <button className="ib" onClick={() => void setIssue(book, x.id, 'fixed').catch((e) => show(String(e), true))}>
                    <Icon name="check" /> {tx('תיקנתי')}
                  </button>
                </div>
              </div>
            ))
          ))}

        {tab === 'facts' && <FactsTab book={book} onBook={onBook} openPage={openPage} show={show} goTo={goTo} />}

        {tab === 'ask' && <AskTab book={book} goTo={goTo} onSettings={() => setAiOpen(true)} />}
      </div>
      {k.usage.cost > 0 || k.usage.sub ? <p className="kn-foot">{k.usage.sub && !k.usage.cost ? tx('על חשבון המנוי') : tx('עלות בחלון הזה: ${0}', k.usage.cost.toFixed(2))}</p> : null}
      {aiOpen && <AiSettingsDialog onClose={() => setAiOpen(false)} />}
    </aside>
  )
}

function FactsTab({ book, onBook, openPage, show, goTo }: { book: Book; onBook: (b: Book) => void; openPage: (id: string) => void; show: (t: string, e?: boolean) => void; goTo: (id: string, t?: JumpTarget) => void }) {
  const k = useKnows(book)
  const ids = new Set(book.chapters.map((c) => c.id))
  const facts = k.c.facts.filter((f) => ids.has(f.chapterId))
  const byPage = new Map<string, Fact[]>()
  const loose = new Map<string, Fact[]>()
  for (const f of facts) {
    const page = f.pageId && book.materials.some((m) => m.id === f.pageId) ? f.pageId : null
    if (page) byPage.set(page, [...(byPage.get(page) ?? []), f])
    else if (f.kind !== 'other' && f.subject) loose.set(f.subject, [...(loose.get(f.subject) ?? []), f])
  }
  const no = (id: string) => book.chapters.findIndex((c) => c.id === id) + 1
  const create = async (subject: string, list: Fact[]) => {
    const kind = (list[0].kind === 'other' || list[0].kind === 'research' ? 'character' : list[0].kind) as MaterialKind
    const r = await api.createMaterial(book.path, kind, subject)
    if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי ליצור את הדף'), true)
    onBook(r.value.book)
    await linkSubject(book, subject, r.value.value.id).catch(() => undefined)
    openPage(r.value.value.id)
    // ties to the new character that waited for its page go on the relationship map
    await placeLinks(r.value.book, onBook)
    // the facts gathered before the page existed fill it (Claude names the fields)
    const err = await fillFromFacts(r.value.book, r.value.value.id, onBook)
    if (err) show(err, true)
  }
  // v3.5: ties Claude read whose people have no character page yet
  const waiting = waitingLinks(k.c, pageInfos(book.materials))
  const missing = [...new Set(waiting.flatMap((w) => w.missing))]
  const createPerson = async (name: string) => {
    const r = await api.createMaterial(book.path, 'character', name)
    if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי ליצור את הדף'), true)
    onBook(r.value.book)
    await linkSubject(book, name, r.value.value.id).catch(() => undefined)
    await placeLinks(r.value.book, onBook)
  }
  const waitingCard = waiting.length > 0 && (
    <div className="kn-card">
      <h4>{tx('קשרים שמחכים לדף דמות')}</h4>
      <div className="kn-mini">{tx('קשר נכנס למפת הקשרים כששתי הדמויות שלו הן דפי דמות. יוצרים דף, או מוסיפים את השם כ"שם נוסף" בדף קיים.')}</div>
      {waiting.map(({ link }) => (
        <div key={link.id} className="kn-row">
          <span className="grow">
            <strong>{link.a}</strong> ↔ <strong>{link.b}</strong> · {link.label || relationInfo(link.type).name}
          </span>
          <button className="kn-chip" onClick={() => void jumpToQuote(book, link.chapterId, link.quote, goTo)}>
            {tx('פרק {0}', no(link.chapterId))}
          </button>
        </div>
      ))}
      <div className="kn-row">
        <span className="grow kn-mini">{tx('אין דף ל:')}</span>
        {missing.map((name) => (
          <button key={name} className="ib" onClick={() => void createPerson(name)}>
            <Icon name="plus" /> {name}
          </button>
        ))}
      </div>
    </div>
  )
  if (!facts.length) return waitingCard || <div className="bempty">{tx('עוד אין עובדות. לוחצים "עדכון", ו-Claude קורא את הפרקים.')}</div>
  return (
    <>
      {waitingCard}
      {loose.size > 0 && (
        <div className="kn-card">
          <h4>{tx('בלי דף רקע')}</h4>
          {[...loose.entries()].map(([subject, list]) => (
            <div key={subject} className="kn-row">
              <span className="grow">
                <strong>{subject}</strong> · {KIND_ONE[(list[0].kind === 'other' ? 'character' : list[0].kind) as MaterialKind]} · {list.length === 1 ? tx('עובדה אחת') : tx('{0} עובדות', list.length)}
                <span className="kn-mini">{[...new Set(list.map((f) => no(f.chapterId)))].sort((a, b) => a - b).map((n) => tx('פרק {0}', n)).join(', ')}</span>
              </span>
              <button className="ib" onClick={() => void create(subject, list)}>
                <Icon name="plus" /> {tx('יצירת דף')}
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="kn-card">
        <h4>{tx('לפי דף')}</h4>
        {[...byPage.entries()].map(([id, list]) => {
          const m = book.materials.find((x) => x.id === id)!
          return (
            <details key={id} className="kn-page">
              <summary>
                <Icon name={materialIcon(m)} />
                <span className="grow">{m.name}</span>
                <span className="kn-count">{list.length}</span>
                <button className="ib icon" title={tx('פתיחת הדף')} aria-label={tx('פתיחת הדף')} onClick={(e) => (e.preventDefault(), openPage(id))}>
                  <Icon name="file" />
                </button>
              </summary>
              {list.map((f) => (
                <div key={f.id} className="kn-row">
                  <span className="grow">{f.text}</span>
                  <button className="kn-chip" onClick={() => void jumpToQuote(book, f.chapterId, f.quote, goTo)}>
                    {tx('פרק {0}', no(f.chapterId))}
                  </button>
                </div>
              ))}
            </details>
          )
        })}
        {byPage.size === 0 && <div className="kn-mini">{tx('אין עדיין עובדות שקשורות לדפי רקע.')}</div>}
      </div>
    </>
  )
}

function AskTab({ book, goTo, onSettings }: { book: Book; goTo: (id: string, t?: JumpTarget) => void; onSettings: () => void }) {
  const k = useKnows(book)
  const aiReady = useAiReady()
  const [q, setQ] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [k.chat.length, k.asking])
  const send = () => {
    if (!aiReady.ready) return onSettings()
    if (!q.trim() || k.asking) return
    void ask(book, q)
    setQ('')
  }
  const sourceChapter = (n: number) => book.chapters[n - 1]
  return (
    <div className="kn-ask">
      <div className="kn-chat">
        {k.chat.length === 0 && <div className="bempty">{tx('שואלים על הספר, למשל "באיזה פרק נועה מגלה את המכתב?" או "כמה זמן עבר בין פרק 3 לפרק 7?". Claude מקבל את כל הספר עם כל שאלה, ועונה עם קישורים למקומות.')}</div>}
        {k.chat.map((x, i) => (
          <div key={i}>
            <div className="kn-you">{x.q}</div>
            {x.a ? (
              <div className="kn-ans">
                <p>{withBold(x.a.answer)}</p>
                {x.a.sources
                  .filter((s) => sourceChapter(s.chapter))
                  .map((s, j) => (
                    <div key={j} className="kn-src">
                      <button className="kn-chip" title={tx('קפיצה למקום בפרק')} onClick={() => void jumpToQuote(book, sourceChapter(s.chapter).id, s.quote, goTo)}>
                        {tx('פרק {0}', s.chapter)}
                        <Icon name="jump" />
                      </button>
                      {s.quote && <q>{s.quote}</q>}
                    </div>
                  ))}
              </div>
            ) : x.error ? (
              <p className="err">{x.error}</p>
            ) : (
              <div className="kn-ans kn-wait">
                {tx('Claude קורא את הספר…')}
                <button className="ib" onClick={cancelAsk}>
                  {tx('ביטול')}
                </button>
              </div>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="kn-input">
        <textarea
          rows={2}
          value={q}
          placeholder={k.chat.length ? tx('שאלת המשך…') : tx('שאלה על הספר…')}
          aria-label={tx('שאלה על הספר')}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
        />
        <div className="kn-input-row">
          {k.chat.length > 0 && (
            <button className="ib" onClick={newTalk} disabled={!!k.asking}>
              {tx('שיחה חדשה')}
            </button>
          )}
          <span className="grow" />
          <button className="btn" disabled={!q.trim() || !!k.asking} onClick={send}>
            <Icon name="send" /> {tx('שאלה')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** "מה הספר אומר" in a background page: the facts Claude found about it, each with its chapter */
export function PageFacts({ book, material: m, goTo, onBook, show }: { book: Book; material: Material; goTo: (id: string, t?: JumpTarget) => void; onBook: (b: Book) => void; show: (t: string, e?: boolean) => void }) {
  const k = useKnows(book)
  noteBook(book)
  // a character page made in the binder (or given another name): ties Claude read that waited for it go on the map
  useEffect(() => {
    if (m.kind === 'character') void placeLinks(book, onBook)
  }, [m.id, k.c.links.length, m.name, m.aliases.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
  const ids = new Set(book.chapters.map((c) => c.id))
  const facts = k.c.facts.filter((f) => f.pageId === m.id && ids.has(f.chapterId))
  if (!facts.length) return null
  const loose = facts.some((f) => !f.field)
  const fill = async () => {
    const err = await fillFromFacts(book, m.id, onBook)
    if (err) show(err, true)
  }
  const no = (id: string) => book.chapters.findIndex((c) => c.id === id) + 1
  const sorted = [...facts].sort((a, b) => no(a.chapterId) - no(b.chapterId))
  const toField = async (f: Fact) => {
    // "גיל: 16" becomes the field גיל; anything else a field without a name yet
    const at = f.text.indexOf(':')
    const label = at > 0 && at < 30 ? f.text.slice(0, at).trim() : ''
    const value = at > 0 && at < 30 ? f.text.slice(at + 1).trim() : f.text
    const r = await api.updateMaterial(book.path, m.id, { fields: [...m.fields, { label, value }] })
    if (!r.ok || !r.value) return show(r.error ?? tx('השמירה נכשלה'), true)
    onBook(r.value.book)
    await markFactField(book, f.id, label).catch(() => undefined)
  }
  const last = Math.max(...Object.values(k.c.read).map((x) => x.at), 0)
  return (
    <section className="msec kn-facts">
      <h4>
        <Icon name="spark" />
        {tx('מה הספר אומר')}
        <span className="kn-mini">{last ? tx('Claude, עודכן {0}', new Date(last).toLocaleDateString(intlLocale())) : 'Claude'}</span>
        <span className="grow" />
        {loose && (
          <button className="ib" disabled={!!k.filling} title={tx('Claude ממלא את הדף מהעובדות: שדות ריקים, ושדות חדשים שהוא בוחר. שדה שכתוב בו משהו לא משתנה.')} onClick={() => void fill()}>
            <Icon name="spark" /> {k.filling === m.id ? tx('ממלא…') : tx('מילוי מהעובדות')}
          </button>
        )}
      </h4>
      {sorted.map((f) => (
        <div key={f.id} className="kn-row">
          <span className="grow">
            {f.text}
            {f.field && f.field !== '·' && <span className="kn-mini"> · {tx('נכתב בשדה "{0}"', f.field)}</span>}
          </span>
          <button className="kn-chip" title={tx('קפיצה למקום בפרק')} onClick={() => void jumpToQuote(book, f.chapterId, f.quote, goTo)}>
            {tx('פרק {0}', no(f.chapterId))}
          </button>
          {!f.field && (
            <button className="ib" title={tx('הוספת העובדה כשדה בדף')} onClick={() => void toField(f)}>
              {tx('לשדה')}
            </button>
          )}
        </div>
      ))}
    </section>
  )
}

/** **bold** in an answer (Claude sometimes writes it) shown as bold, never as stars */
function withBold(text: string) {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part.replace(/\*\*/g, '')))
}
