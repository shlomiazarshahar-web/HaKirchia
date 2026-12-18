// The workshop (feature 22): short writing exercises outside any book, a list of prompts waiting to
// be written (the writer's own, imported, or suggested by Claude), and a review of each exercise.
import { tx, intlLocale } from '@shared/i18n'
import { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import type { LoadedChapter } from '@shared/types'
import { splitPrompts, type Exercise, type ExercisePrompt, type Workshop as WorkshopData } from '@shared/review'
import { api } from '../api'
import { callClaude, useAiJob, useAiReady } from '../ai'
import { Icon } from './Icons'
import { ChapterBody, type SaveState } from './ChapterEditor'
import { FormatBar } from './FormatBar'
import { ReviewPanel, AiSettingsDialog } from './Review'

function when(ts: number): string {
  const d = new Date(ts)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return tx('היום ב־{0}', d.toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' }))
  return `${d.getDate()}.${d.getMonth() + 1}.${String(d.getFullYear()).slice(2)}`
}

const UNAVAILABLE = 'WORKSHOP_UNAVAILABLE:'

const SOURCE_LABEL: Record<ExercisePrompt['source'], string> = { mine: '', claude: tx('הצעה של Claude'), import: tx('מיובא') }

export function Workshop({ show, openId, onOpen }: { show: (t: string, e?: boolean) => void; openId: string | null; onOpen: (id: string | null) => void }) {
  const [ws, setWs] = useState<WorkshopData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () => void api.openWorkshop().then((r) => (r.ok && r.value ? (setWs(r.value), setError(null)) : setError(r.error ?? tx('לא הצלחתי לפתוח את הסדנה'))))
  useEffect(load, [])
  // round 16: the workshop's state came from another computer
  useEffect(() => api.onAppStateChanged(load), [])
  const picked = (r: { ok: boolean; value?: WorkshopData | null; error?: string }) => (r.ok && r.value ? (setWs(r.value), setError(null)) : r.error && show(r.error, true))
  if (error?.startsWith(UNAVAILABLE))
    return (
      <div className="paper-state ws-missing">
        <p>
          {tx('התיקייה של הסדנה לא זמינה במחשב הזה:')}
          <br />
          <bdi className="mono" dir="ltr">
            {error.slice(UNAVAILABLE.length)}
          </bdi>
        </p>
        <p className="lp-note">{tx('כנראה שהיא נשמרה בכונן של מחשב אחר. אפשר לבחור איפה היא נמצאת כאן (למשל בגוגל דרייב), וזה ישתנה רק במחשב הזה.')}</p>
        <div className="ws-missing-actions">
          <button className="btn" onClick={() => void api.moveWorkshop().then(picked)}>
            {tx('בחירת התיקייה של הסדנה…')}
          </button>
          <button className="btn ghost" onClick={load}>
            {tx('לנסות שוב')}
          </button>
        </div>
      </div>
    )
  if (error) return <div className="paper-state">{error}</div>
  if (!ws) return <div className="paper-state">{tx('פותח את הסדנה…')}</div>
  const open = openId ? ws.exercises.find((e) => e.id === openId) : null
  if (open) return <ExerciseView key={open.id} ws={ws} exercise={open} onWs={setWs} onBack={() => onOpen(null)} show={show} />
  return <WorkshopHome ws={ws} onWs={setWs} onOpen={onOpen} show={show} />
}

function WorkshopHome({ ws, onWs, onOpen, show }: { ws: WorkshopData; onWs: (w: WorkshopData) => void; onOpen: (id: string) => void; show: (t: string, e?: boolean) => void }) {
  const [adding, setAdding] = useState(false)
  const [paste, setPaste] = useState('')
  const [theme, setTheme] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [aiSettings, setAiSettings] = useState(false)
  const ready = useAiReady()
  const job = useAiJob()

  const newExercise = async (prompt = '', fromPromptId?: string) => {
    const r = await api.createExercise(prompt, undefined, fromPromptId)
    if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי ליצור תרגיל'), true)
    onWs(r.value.workshop)
    onOpen(r.value.value.id)
  }
  const addPasted = async () => {
    const list = splitPrompts(paste)
    if (!list.length) return
    const r = await api.addPrompts(list, 'mine')
    if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי להוסיף'), true)
    onWs(r.value.workshop)
    setPaste('')
    setAdding(false)
    show(r.value.value === 1 ? tx('נוסף תרגיל אחד לרשימה') : tx('נוספו {0} תרגילים לרשימה', r.value.value))
  }
  const suggest = async () => {
    if (!ready.ready) return setAiSettings(true)
    const id = job.start()
    const avoid = [...ws.prompts.map((p) => p.text), ...ws.exercises.map((e) => e.prompt).filter(Boolean)]
    const r = await callClaude((engine) => api.promptIdeas(id, theme, 5, avoid, engine))
    job.done()
    if (!r.ok || !r.value) return show(r.error ?? tx('לא התקבלו הצעות'), true)
    const a = await api.addPrompts(r.value.prompts, 'claude')
    if (a.ok && a.value) onWs(a.value.workshop)
  }
  const importFiles = async () => {
    const r = await api.importExercises()
    if (!r.ok) return show(r.error ?? tx('הייבוא נכשל'), true)
    if (!r.value) return
    onWs(r.value.workshop)
    show(r.value.value === 1 ? tx('יובא תרגיל אחד') : tx('יובאו {0} תרגילים', r.value.value))
  }

  return (
    <div className="workshop">
      <section className="ws-prompts">
        <div className="hhead">
          <h3>{tx('תרגילים שמחכים לכתיבה')}</h3>
          <span className="grow" />
          <button className="ib" onClick={() => setAdding(!adding)} aria-expanded={adding}>
            <Icon name="plus" /> {tx('הוספה')}
          </button>
        </div>
        {adding && (
          <div className="ws-add">
            <textarea dir="auto" rows={5} value={paste} autoFocus placeholder={tx('אפשר להדביק כמה תרגילים בבת אחת, כל אחד בשורה או בפסקה משלו (למשל מהפרויקט ב־claude.ai).')} onChange={(e) => setPaste(e.target.value)} />
            <div className="set-row">
              <button className="btn" disabled={!paste.trim()} onClick={() => void addPasted()}>
                {tx('הוספה לרשימה')}
              </button>
              <button className="ib" onClick={() => (setAdding(false), setPaste(''))}>
                {tx('ביטול')}
              </button>
            </div>
          </div>
        )}
        <div className="ws-plist">
          {ws.prompts.length === 0 && !adding && <div className="lp-note">{tx('אין עדיין תרגילים ברשימה. אפשר להוסיף בעצמך, להדביק מ־claude.ai, או לבקש הצעות מ־Claude.')}</div>}
          {ws.prompts.map((p) => (
            <div key={p.id} className="ws-prompt">
              {editing === p.id ? (
                <textarea
                  dir="auto"
                  rows={3}
                  autoFocus
                  defaultValue={p.text}
                  onBlur={(e) => {
                    setEditing(null)
                    const t = e.target.value.trim()
                    if (t && t !== p.text) void api.editPrompt(p.id, t).then((r) => r.ok && r.value && onWs(r.value.workshop))
                  }}
                  onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                />
              ) : (
                <div className="ws-ptext" dir="auto" onDoubleClick={() => setEditing(p.id)}>
                  {p.text}
                </div>
              )}
              <div className="dw-actions">
                <button className="ib" onClick={() => void newExercise(p.text, p.id)}>
                  <Icon name="pen" /> {tx('לכתוב עכשיו')}
                </button>
                {SOURCE_LABEL[p.source] && <small>{SOURCE_LABEL[p.source]}</small>}
                <button className="ib icon" title={tx('עריכה')} aria-label={tx('עריכה')} onClick={() => setEditing(p.id)}>
                  <Icon name="rename" />
                </button>
                <button className="ib icon" title={tx('הסרה מהרשימה')} aria-label={tx('הסרה מהרשימה')} onClick={() => void api.removePrompt(p.id).then((r) => r.ok && r.value && onWs(r.value.workshop))}>
                  <Icon name="trash" />
                </button>
              </div>
            </div>
          ))}
        </div>
        <div className="ws-suggest">
          <input dir="auto" value={theme} placeholder={tx('נושא או מיקוד (לא חובה): דיאלוג, תיאור מקום, נקודת מבט…')} onChange={(e) => setTheme(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !job.jobId && void suggest()} />
          {job.jobId ? (
            <button className="ib" onClick={job.cancel}>
              {tx('מחפש רעיונות… ביטול')}
            </button>
          ) : (
            <button className="ib" title={tx('Claude יציע 5 תרגילים חדשים')} onClick={() => void suggest()}>
              <Icon name="spark" /> {tx('הצעות מ־Claude')}
            </button>
          )}
        </div>
      </section>

      <section className="ws-list">
        <div className="hhead">
          <h3>{tx('התרגילים שלי')}</h3>
          <span className="grow" />
          <button className="btn ghost" title={tx('קובצי Word או טקסט שכבר כתבת')} onClick={() => void importFiles()}>
            {tx('ייבוא מקבצים')}
          </button>
          <button className="btn" onClick={() => void newExercise()}>
            <Icon name="plus" /> {tx('תרגיל חדש')}
          </button>
        </div>
        {ws.exercises.length === 0 && <div className="welcome">{tx('כאן כותבים תרגילים קצרים, בלי לפתוח ספר. כל תרגיל נשמר כקובץ Word בתיקיית הסדנה (')}<bdi dir="ltr">{ws.path}</bdi>{tx('), ואפשר לבקש עליו ביקורת מ־Claude.')}</div>}
        <div className="ws-cards">
          {ws.exercises.map((ex) => {
            const open = ex.reviews?.[0]?.findings.filter((f) => f.status === 'open').length ?? 0
            return (
              <button key={ex.id} className="ws-card" onClick={() => onOpen(ex.id)}>
                <b>{ex.title}</b>
                {ex.prompt && (
                  <span className="ws-cprompt" dir="auto">
                    {ex.prompt}
                  </span>
                )}
                <small>
                  {tx('{0} · {1} מילים{2}', when(ex.updated), ex.words.toLocaleString(intlLocale()), ex.reviews?.length ? ` · ${ex.reviews.length === 1 ? tx('ביקורת אחת') : tx('{0} ביקורות', ex.reviews.length)}${open ? tx(' ({0} הערות פתוחות)', open) : ''}` : '')}
                </small>
              </button>
            )
          })}
        </div>
        <div className="lp-note ws-folder">
          {tx('התיקייה:')} <bdi className="mono" dir="ltr">{ws.path}</bdi>{' '}
          <button className="ib" onClick={() => void api.openPath(ws.path)}>
            {tx('פתיחה')}
          </button>
          <button className="ib" title={tx('להעביר את הסדנה לתיקייה אחרת (התרגילים הקיימים נשארים במקום הישן)')} onClick={() => void api.moveWorkshop().then((r) => r.ok && r.value && onWs(r.value))}>
            {tx('תיקייה אחרת…')}
          </button>
        </div>
      </section>
      {aiSettings && <AiSettingsDialog onClose={() => setAiSettings(false)} />}
    </div>
  )
}

function ExerciseView({ ws, exercise, onWs, onBack, show }: { ws: WorkshopData; exercise: Exercise; onWs: (w: WorkshopData) => void; onBack: () => void; show: (t: string, e?: boolean) => void }) {
  const [loaded, setLoaded] = useState<LoadedChapter | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [words, setWords] = useState(exercise.words)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [title, setTitle] = useState(exercise.title)
  const [prompt, setPrompt] = useState(exercise.prompt)
  const [confirmDel, setConfirmDel] = useState(false)
  const latest = useRef(exercise)
  latest.current = exercise

  useEffect(() => {
    void api.loadExercise(exercise.id).then((r) => (r.ok && r.value ? setLoaded(r.value) : setLoadError(r.error ?? tx('לא הצלחתי לפתוח את התרגיל'))))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const saveMeta = async (patch: { title?: string; prompt?: string }) => {
    const r = await api.updateExercise(exercise.id, patch)
    if (!r.ok || !r.value) return show(r.error ?? tx('השמירה נכשלה'), true)
    onWs(r.value.workshop)
  }
  const back = async () => {
    // the word count and date on the card come from the last save
    const r = await api.openWorkshop()
    if (r.ok && r.value) onWs(r.value)
    onBack()
  }
  const del = async () => {
    const r = await api.deleteExercise(exercise.id)
    if (!r.ok || !r.value) return show(r.error ?? tx('המחיקה נכשלה'), true)
    onWs(r.value.workshop)
    onBack()
    show(tx('התרגיל עבר לסל המחזור'))
  }

  return (
    <div className="exercise">
      <div className="ex-bar">
        <button className="ib" onClick={() => void back()}>
          <Icon name="next" /> {tx('לכל התרגילים')}
        </button>
        <span className="grow" />
        <span className={`saved ${saveState}`}>
          <i />
          <span>{saveState === 'saved' ? tx('נשמר') : saveState === 'saving' ? tx('שומר…') : saveState === 'error' ? tx('השמירה נכשלה') : tx('יש שינויים…')}</span>
        </span>
        <span className="lp-note">{tx('{0} מילים', words.toLocaleString(intlLocale()))}</span>
        <button className="ib icon" title={tx('הצגת הקובץ בתיקייה')} aria-label={tx('הצגת הקובץ בתיקייה')} onClick={() => void api.showExerciseFile(exercise.id)}>
          <Icon name="folder" />
        </button>
        <button className="ib icon" title={tx('מחיקת התרגיל')} aria-label={tx('מחיקת התרגיל')} onClick={() => setConfirmDel(true)}>
          <Icon name="trash" />
        </button>
        <button className="ib" aria-pressed={reviewOpen} title={tx('ביקורת על התרגיל עם Claude')} onClick={() => setReviewOpen(!reviewOpen)}>
          <Icon name="review" /> {tx('ביקורת')}
        </button>
      </div>
      {confirmDel && (
        <div className="rv-confirm ex-confirm">
          {tx('למחוק את "{0}"? הקובץ יעבור לסל המחזור.', exercise.title)}
          <button className="ib" onClick={() => void del()}>
            {tx('מחיקה')}
          </button>
          <button className="ib" onClick={() => setConfirmDel(false)}>
            {tx('לא')}
          </button>
        </div>
      )}
      <FormatBar editor={editor} />
      <div className="body">
        <main className="desk">
          <article className="paper">
            <div className="docfile">
              <Icon name="workshop" />
              <span className="fname">{tx('תרגיל · {0}', exercise.file)}</span>
            </div>
            <input className="ch-title ex-title" dir="auto" value={title} aria-label={tx('שם התרגיל')} onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() !== exercise.title && void saveMeta({ title })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            <label className="ex-prompt">
              <span>{tx('ההנחיה')}</span>
              <textarea dir="auto" rows={2} value={prompt} placeholder={tx('מה התרגיל? (לא חובה, אבל עוזר לביקורת)')} onChange={(e) => setPrompt(e.target.value)} onBlur={() => prompt !== exercise.prompt && void saveMeta({ prompt })} />
            </label>
            {loadError && <div className="paper-state">{loadError}</div>}
            {!loaded && !loadError && <div className="paper-state">{tx('פותח את התרגיל…')}</div>}
            {loaded && (
              <ChapterBody
                bookPath={ws.path}
                chapterId={exercise.id}
                exerciseId={exercise.id}
                initial={loaded.doc}
                warnings={loaded.warnings}
                autoFocus={!exercise.words}
                activateOn="mount"
                onEditor={setEditor}
                onWords={setWords}
                onSaveState={setSaveState}
                onError={(m) => show(m, true)}
                title={exercise.title}
              />
            )}
          </article>
        </main>
        {reviewOpen && (
          <ReviewPanel
            target={{
              mode: 'exercise',
              exercise: { ...exercise, title, prompt },
              editor,
              onSaved: (reviews) => onWs({ ...ws, exercises: ws.exercises.map((e) => (e.id === exercise.id ? { ...latest.current, reviews } : e)) })
            }}
            onClose={() => setReviewOpen(false)}
            show={show}
          />
        )}
      </div>
    </div>
  )
}
