// Feature 79: the proofreading pane. Mechanical checks only (no Claude): double spaces, a space
// before punctuation, quotes or brackets left open, a word written twice, a paragraph without
// punctuation at its end. The issues of the chapter in focus are listed (and underlined in the
// text while the pane is open); each can be fixed or ignored. The whole book can be checked too.

import { tx } from '@shared/i18n'
import { useEffect, useMemo, useState } from 'react'
import type { Editor } from '@tiptap/react'
import type { Book, Chapter } from '@shared/types'
import { PROOF_KINDS, ignoreKey, proofChapter, proofLabel, type ProofHit, type ProofKind } from '@shared/proof'
import { api, flushAll } from '../api'
import { editorsFor, useEditorsVersion, type JumpTarget } from '../nav'
import { centerCursor } from '../editor'
import { fixAll, fixHit, proofBlocks, proofDoc, setProofActive, setProofIgnored, setProofKinds, setProofOn, useProof, type PlacedHit } from '../proof'
import { Icon } from './Icons'

interface Props {
  book: Book
  /** The chapter in focus */
  chapter: Chapter | null
  onBook: (b: Book) => void
  goTo: (chapterId: string, t: JumpTarget) => void
  show: (msg: string, error?: boolean) => void
}

/** These are fixed by "תיקון הכול" (a paragraph's end is better looked at one by one) */
const BULK: ProofKind[] = ['double-space', 'space-before', 'doubled-word']

function Snippet({ h, text }: { h: ProofHit; text: string }) {
  const mid = text.slice(h.from, h.to)
  return (
    <span className="pf-snip" dir="auto">
      {h.from > 24 ? '…' : ''}
      {h.before}
      <mark>{mid.replace(/ /g, '·') || ' '}</mark>
      {h.after}
      {h.to + 24 < text.length ? '…' : ''}
    </span>
  )
}

export function ProofPane({ book, chapter, onBook, goTo, show }: Props) {
  const proof = useProof()
  const [scope, setScope] = useState<'chapter' | 'book'>('chapter')
  const [off, setOff] = useState<ProofKind[]>([])
  const kinds = PROOF_KINDS.filter((k) => !off.includes(k))

  // underline the issues in the text while the pane is open
  useEffect(() => {
    setProofOn(true)
    return () => {
      setProofOn(false)
      setProofActive(null)
    }
  }, [])
  useEffect(() => setProofIgnored(book.proofIgnore ?? []), [book.proofIgnore])
  useEffect(() => setProofKinds(off.length ? kinds : null), [off.join()])

  useEditorsVersion()
  const editor = chapter ? (editorsFor(book.path, chapter.id)[0] as Editor | undefined) : undefined
  const [docVersion, setDocVersion] = useState(0)
  useEffect(() => {
    if (!editor) return
    const on = () => setDocVersion((v) => v + 1)
    editor.on('update', on)
    return () => {
      editor.off('update', on)
    }
  }, [editor])

  // all kinds, so the counts on the filter stay right; the list shows the kinds turned on
  const live = useMemo(() => (editor && !editor.isDestroyed ? proofDoc(editor.state.doc, null, proof.ignored) : []), [editor, docVersion, proof.ignored])
  const blocks = useMemo(() => (editor && !editor.isDestroyed ? proofBlocks(editor.state.doc) : []), [editor, docVersion])

  // the whole book: read from the files (open chapters are saved first)
  const [bookHits, setBookHits] = useState<{ id: string; title: string; hits: ProofHit[]; texts: string[] }[] | null>(null)
  const [busy, setBusy] = useState(false)
  const checkBook = async () => {
    setBusy(true)
    await flushAll()
    const r = await api.proofTexts(book.path).finally(() => setBusy(false))
    if (!r.ok || !r.value) return show(r.error ?? tx('הבדיקה נכשלה'), true)
    const out = book.chapters
      .filter((c) => r.value![c.id])
      .map((c) => {
        const paras = r.value![c.id]
        return { id: c.id, title: c.title, hits: proofChapter(paras, proof.ignored), texts: paras.map((p) => p.text) }
      })
    setBookHits(out)
  }
  useEffect(() => {
    if (scope === 'book') void checkBook()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope])

  const ignore = async (key: string) => {
    const r = await api.setProofIgnore(book.path, [...(book.proofIgnore ?? []), key])
    if (!r.ok || !r.value) return show(r.error ?? tx('השמירה נכשלה'), true)
    onBook(r.value)
    setBookHits((list) => list && list.map((c) => ({ ...c, hits: c.hits.filter((h) => ignoreKey(h, c.texts[h.para]) !== key) })))
  }
  const unignoreAll = async () => {
    const r = await api.setProofIgnore(book.path, [])
    if (!r.ok || !r.value) return show(r.error ?? tx('השמירה נכשלה'), true)
    onBook(r.value)
    if (scope === 'book') void checkBook()
  }

  const select = (h: PlacedHit) => {
    if (!editor || editor.isDestroyed) return
    editor.chain().focus().setTextSelection({ from: h.pos, to: Math.max(h.end, h.pos) }).run()
    requestAnimationFrame(() => !editor.isDestroyed && centerCursor(editor.view, true, h.pos))
  }
  const fix = (h: PlacedHit) => {
    if (editor) fixHit(editor, h)
  }
  const shownLive = live.filter((h) => kinds.includes(h.kind))
  const bulk = shownLive.filter((h) => BULK.includes(h.kind) && h.fix !== undefined)
  const counts = (list: ProofHit[]) => Object.fromEntries(PROOF_KINDS.map((k) => [k, list.filter((h) => h.kind === k).length])) as Record<ProofKind, number>
  const n = scope === 'chapter' ? counts(live) : counts((bookHits ?? []).flatMap((c) => c.hits))

  return (
    <div className="proofpane">
      <div className="pdf-bar">
        <strong className="bi-title">{tx('הגהה')}</strong>
        <button className="fchip" aria-pressed={scope === 'chapter'} disabled={!chapter} onClick={() => setScope('chapter')}>
          {chapter ? tx('הפרק: {0}', chapter.title) : tx('הפרק')}
        </button>
        <button className="fchip" aria-pressed={scope === 'book'} onClick={() => setScope('book')}>
          {tx('כל הספר')}
        </button>
        <span className="grow" />
        {scope === 'book' && (
          <button className="ib icon" title={tx('בדיקה מחדש')} aria-label={tx('בדיקה מחדש')} disabled={busy} onClick={() => void checkBook()}>
            <Icon name="reload" />
          </button>
        )}
      </div>
      <div className="pf-kinds" role="group" aria-label={tx('אילו בדיקות')}>
        {PROOF_KINDS.map((k) => (
          <button key={k} className="fchip" aria-pressed={!off.includes(k)} onClick={() => setOff((o) => (o.includes(k) ? o.filter((x) => x !== k) : [...o, k]))}>
            {proofLabel(k)} <b>{n[k]}</b>
          </button>
        ))}
      </div>
      <div className="pf-list">
        {scope === 'chapter' ? (
          !chapter ? (
            <p className="pf-empty">{tx('פתחו פרק באחד החלונות, והבדיקה תעבור עליו.')}</p>
          ) : !editor ? (
            <p className="pf-empty">{tx('פתחו את הפרק "{0}" באחד החלונות כדי לבדוק אותו.', chapter.title)}</p>
          ) : shownLive.length === 0 ? (
            <p className="pf-empty">{tx('לא נמצא כלום בבדיקות שנבחרו. הבדיקות מכניות בלבד: הן לא מוצאות שגיאות כתיב או ניסוח.')}</p>
          ) : (
            <>
              {bulk.length > 1 && (
                <button className="btn ghost pf-all" onClick={() => editor && show(tx('תוקנו {0} מקומות. Ctrl+Z מבטל.', fixAll(editor, bulk)))}>
                  {tx('תיקון אוטומטי של {0} (רווחים ומילים כפולות)', bulk.length)}
                </button>
              )}
              {shownLive.map((h) => (
                <div key={h.id} className={`pf-item${proof.active === h.id ? ' on' : ''}`} onMouseEnter={() => setProofActive(h.id)} onMouseLeave={() => setProofActive(null)}>
                  <button className="pf-go" title={tx('סימון המקום בטקסט')} onClick={() => select(h)}>
                    <small>{h.message}</small>
                    <Snippet h={h} text={blocks[h.para]?.text ?? ''} />
                  </button>
                  <span className="pf-tools">
                    {h.fix !== undefined && (
                      <button className="ib" onClick={() => fix(h)}>
                        <Icon name="check" />
                        {tx('תיקון')}
                      </button>
                    )}
                    <button className="ib" title={tx('לא לסמן את המקום הזה שוב')} onClick={() => void ignore(ignoreKey(h, blocks[h.para]?.text ?? ''))}>
                      {tx('התעלמות')}
                    </button>
                  </span>
                </div>
              ))}
            </>
          )
        ) : !bookHits ? (
          <p className="pf-empty">{tx('בודק את כל הפרקים…')}</p>
        ) : (
          <>
            {bookHits.every((c) => !c.hits.some((h) => kinds.includes(h.kind))) && <p className="pf-empty">{tx('לא נמצא כלום בבדיקות שנבחרו.')}</p>}
            {bookHits.map((c) => {
              const hits = c.hits.filter((h) => kinds.includes(h.kind))
              if (!hits.length) return null
              return (
                <section key={c.id} className="pf-ch">
                  <h4>
                    {c.title} <small>{hits.length}</small>
                  </h4>
                  {hits.map((h, i) => (
                    <div key={i} className="pf-item">
                      <button className="pf-go" title={tx('מעבר למקום בפרק')} onClick={() => goTo(c.id, { pos: 0, to: h.to - h.from, before: h.before, after: c.texts[h.para].slice(h.from, h.to + 24) })}>
                        <small>{h.message}</small>
                        <Snippet h={h} text={c.texts[h.para]} />
                      </button>
                      <span className="pf-tools">
                        <button className="ib" title={tx('לא לסמן את המקום הזה שוב')} onClick={() => void ignore(ignoreKey(h, c.texts[h.para]))}>
                          {tx('התעלמות')}
                        </button>
                      </span>
                    </div>
                  ))}
                </section>
              )
            })}
          </>
        )}
        {(book.proofIgnore?.length ?? 0) > 0 && (
          <button className="linkbtn pf-unignore" onClick={() => void unignoreAll()}>
            {tx('{0} מקומות שסומנו "התעלמות" · להחזיר את כולם', book.proofIgnore.length)}
          </button>
        )}
      </div>
    </div>
  )
}
