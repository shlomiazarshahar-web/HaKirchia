import { tx, intlLocale, getLocale } from '@shared/i18n'
import { saveBookMaps } from './mapexport'
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Editor } from '@tiptap/react'
import type { Book, Bookmark, Chapter, ChapterStatus, OpResult, OutlineNode, PartNode, RecentBook, Theme } from '@shared/types'
import { STATUS_LABELS } from '@shared/types'
import { toggleLabelId, type ChapterLabel } from '@shared/labels'
import { accentVars } from '@shared/accent'
import { LabelsDialog, LabelsSubmenu } from './components/Labels'
import { newPartTitle, partOf, parts, moveNode, startPartAt, ungroupPart, withOutline } from '@shared/outline'
import { CHAPTERS_DIR } from '@shared/constants'
import { addPane, closePane, MAX_PANES, nextContent, normalizeLayout, setPaneContent, splitPane, translationLayout, type PaneContent, type PaneLayout } from '@shared/panes'
import { loadParagraphCounts, sendToTranslate, useParagraphCounts } from './translate'
import { bookProgress } from '@shared/translation'
import { MASTER_LABEL } from './labels'
import { api, flushAll, onWordsReport, setPendingStop } from './api'
import { SideResizer } from './components/SideResizer'
import { IconSprite, Icon } from './components/Icons'
import { ContextMenu } from './components/ContextMenu'
import { KnowsPanel } from './components/Knows'
import { Home } from './components/Home'
import { UpdateBanner } from './components/Update'
import { Binder } from './components/Binder'
import { type SaveState } from './components/ChapterEditor'
import { MasterView } from './components/MasterView'
import { PlanArea } from './components/PlanArea'
import { SplitView } from './components/SplitView'
import { FormatBar } from './components/FormatBar'
import { fitClass, useFit } from './fit'
import { Inspector } from './components/Inspector'
import { ConfirmDialog, NewBookDialog } from './components/Dialogs'
import { NiqqudAtCursor, WritingSettings } from './components/HebrewTools'
import { SynonymsHost } from './components/WordTools'
import { FocusBar, StopCard, StopDialog } from './components/Focus'
import { getPrefs, initPrefs, setTypewriterNow, usePrefs } from './prefs'
import { stopHere, centerCursor, contextAt } from './editor'
import { addBookmark, applyJump, bookmarkAt, bookmarkPos, bookmarkText, editorChapter, editorsFor, getBookmarks, loadBookmarks, removeBookmark, sceneAt, scenesIn, setPendingJump, useBookmarks, useEditorsVersion, type JumpTarget, type SceneItem } from './nav'
import { SearchPanel } from './components/SearchPanel'
import { QuickOpen, type QuickEntry } from './components/QuickOpen'
import { BookmarkList, BookmarkNamer } from './components/Bookmarks'
import type { StopPoint } from '@shared/stoppoint'
import iconHe from './assets/icon.png'
import iconEn from './assets/icon-en.png'
import iconRu from './assets/icon-ru.png'
// feature 39: the logo follows the interface language
const appIcon = { he: iconHe, en: iconEn, ru: iconRu }[getLocale()]
import { addNote, loadDrawer, loadNotes, moveSelectionToDrawer } from './drafts'
import { CompareDialog, DrawerPanel, type CompareRequest } from './components/Drafts'
import { ReadingView, ElementStyleFields, ElementsSection, TEXT_KEYS } from './components/ReadingView'
import { ManuscriptDialog } from './components/Manuscript'
import { editorStyleCss } from '@shared/bookhtml'
import { MatterDialog } from './components/MatterDialog'
import { elStyle, type ElementKey, type PublishSettings } from '@shared/publish'
import { KIND_NEW, KIND_ONE, materialIcon, namesOf, type Material, type MaterialKind, type WorldTemplate } from '@shared/background'
import { BgContext, type BgActions } from './components/bgctx'
import { Inspiration, PlanSwitch, Timeline, type PlanMode } from './components/Plan'
import { MapView } from './components/MapView'
import { AppearanceMap, PaceView, PayoffDialog, PlotGrid, SetupsView } from './components/Overview'
import { RelationsView } from './components/Relations'
import { titleFromQuote, type Setup, type StoryPlace } from '@shared/overview'
import { PlanPane, rememberPlanPaneMode } from './components/PlanPane'
import { PhoneCopyDialog } from './components/PhoneCopy'
import { TodayWords, useWritingLog, useWritingTime, WritingDaysDialog } from './components/WritingDays'
import { SoundsButton, SoundsPanel } from './components/Sounds'
import { initSounds } from './sounds'
import { setGlossaryTerms, setTermClick } from './background'
import { ApiOnceDialog, ReviewPanel } from './components/Review'
import { ProofPane } from './components/Proof'
import { Workshop } from './components/Workshop'
import { initAi } from './ai'
import { BackupDialog, BackupStatus, RecoveryDialog } from './components/Safety'
import { ImportDialog } from './components/Import'
import { SESSION } from './recovery'
import type { RecoveryItem } from '@shared/recovery'

type Toast = { text: string; error?: boolean } | null
type Dialog =
  | { kind: 'newBook' }
  | { kind: 'settings' }
  | { kind: 'matter'; pageId?: string }
  | { kind: 'titleStyle' }
  | { kind: 'paraStyles'; el: ElementKey }
  | { kind: 'manuscript' }
  | { kind: 'delete'; chapter: Chapter }
  | { kind: 'deletePart'; part: PartNode }
  | { kind: 'deleteMaterial'; material: Material }
  | { kind: 'payoff'; place: StoryPlace }
  | { kind: 'import'; into: boolean }
  | { kind: 'backups' }
  | { kind: 'labels' }
  | { kind: 'writingDays' }
  | { kind: 'phone' }
  | null
type Menu = { chapter: Chapter; x: number; y: number } | { part: PartNode; x: number; y: number } | { material: Material; x: number; y: number } | null
type View = 'write' | 'master' | 'board' | 'map' | 'read'

const SAVE_LABEL: Record<SaveState, string> = { saved: tx('נשמר'), dirty: tx('יש שינויים…'), saving: tx('שומר…'), error: tx('השמירה נכשלה') }
const ZOOMS = [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6]

/** The book's chapter-title look, for the title above the text in the editor */
function titleVars(book: Book | null): CSSProperties | undefined {
  if (!book) return undefined
  const t = elStyle(book.publish.layout, 'chapterTitle')
  return {
    ...(t.font ? { '--title-font': `'${t.font.replace(/'/g, '')}', var(--editor-font)` } : {}),
    '--title-weight': t.bold ? 700 : 500,
    '--title-align': t.align === 'auto' ? 'center' : t.align
  } as CSSProperties
}

export default function App() {
  const [theme, setTheme] = useState<Theme>('light')
  const [books, setBooks] = useState<RecentBook[]>([])
  const [book, setBook] = useState<Book | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [view, setView] = useState<View>('write')
  /** In the master: the chapter being edited (shown in the inspector and status bar) */
  const [masterFocusId, setMasterFocusId] = useState<string | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [words, setWords] = useState(0)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [toast, setToast] = useState<Toast>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  /** Round 9: unsaved text left by an earlier run (feature 41); the status bar's backup line refreshes on tick (feature 49) */
  const [recovery, setRecovery] = useState<RecoveryItem[] | null>(null)
  const [backupTick, setBackupTick] = useState(0)
  const [menu, setMenu] = useState<Menu>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  /** Writing view: its panes (one, or 2–3 side by side), and the one in focus (by its stable key) */
  const [split, setSplit] = useState<PaneLayout | null>(null)
  const [focusKey, setFocusKey] = useState('')
  /** With more than one pane, "על הפרק" is hidden; it slides out inside one pane (this one) on demand */
  const [infoKey, setInfoKey] = useState<string | null>(null)
  const [zoom, setZoomState] = useState(1)
  /** Focused writing mode: only the text being written, full screen (feature 7) */
  const [focusMode, setFocusMode] = useState(false)
  /** Words of every chapter of the open book (from the files, kept live while typing) */
  const [bookWords, setBookWords] = useState<Record<string, number>>({})
  /** Words in the selected text, when there is a selection */
  const [selWords, setSelWords] = useState(0)
  /** The "what next" note from last time, shown when the book opens */
  const [stopCard, setStopCard] = useState<StopPoint | null>(null)
  /** Asking "what next?" before closing the book (going to the library) or the app */
  const [stopAsk, setStopAsk] = useState<{ closingApp: boolean; resolve: (close: boolean) => void } | null>(null)
  const [niqqudOpen, setNiqqudOpen] = useState(false)
  /** Find and replace panel (feature 24): open with the replace field or not, and the text to look for */
  const [find, setFind] = useState<{ replace: boolean; seed: { text: string; n: number; rep?: string } } | null>(null)
  /** Round 7: the planning tab's view (cards, timeline, inspiration), and the background page just created */
  const [planMode, setPlanMode] = useState<PlanMode>('cards')
  const [freshMaterial, setFreshMaterial] = useState<string | null>(null)
  /** Ctrl+P quick jump (feature 33) */
  const [quick, setQuick] = useState(false)
  /** A bookmark just added, asking for its name (feature 30) */
  const [namer, setNamer] = useState<Bookmark | null>(null)
  /** Scenes of the chapter being written (feature 29), listed in the binder */
  const [scenes, setScenes] = useState<{ chapterId: string; items: SceneItem[]; current: number } | null>(null)
  /** Round 4: a comparison on screen (versions, alternative drafts), the drawer panel, a note just added */
  const [compare, setCompare] = useState<CompareRequest | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  /** Round 8: the review side panel (feature 19); the library's workshop tab and the exercise open in it (feature 22) */
  const [reviewOpen, setReviewOpen] = useState(false)
  const [homeTab, setHomeTab] = useState<'books' | 'workshop'>('books')
  const [exerciseId, setExerciseId] = useState<string | null>(null)
  const [focusNote, setFocusNote] = useState<string | null>(null)
  const bookmarks = useBookmarks()
  /** Feature 47: words written today, for the status bar (refreshed as the save state settles) */
  const [logTick, setLogTick] = useState(0)
  /** Feature 56: the sounds panel */
  const [soundsOpen, setSoundsOpen] = useState(false)
  const writingLog = useWritingLog(book?.path ?? null, logTick)
  // feature 78: minutes of writing per day
  useWritingTime(book?.path ?? null)
  useEffect(() => {
    if (saveState !== 'saved') return
    const t = setTimeout(() => setLogTick((n) => n + 1), 1500)
    return () => clearTimeout(t)
  }, [saveState])
  const editorsVersion = useEditorsVersion()
  const prefs = usePrefs()
  /** Round 21: the top bar (screens, search, export, settings) stays on one line at any width and language */
  const topRef = useRef<HTMLDivElement>(null)
  const topFit = useFit(topRef, 3, `${book?.path ?? ''}|${book?.chapters.length ? 1 : 0}|${view}`)
  const paraCounts = useParagraphCounts(book?.path)
  const splitSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const savedLayouts = useRef<Record<string, PaneLayout>>({})
  // The translation screen (feature 12): the writing view with its own panes (chapter, PDF, Google Translate)
  const [trMode, setTrMode] = useState(false)
  const savedTr = useRef<Record<string, PaneLayout>>({})
  const lastChapter = useRef<Record<string, string>>({})
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const show = useCallback((text: string, error = false) => {
    setToast({ text, error })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), error ? 9000 : 5000)
  }, [])

  const refreshLibrary = useCallback(() => api.listLibrary().then(setBooks), [])
  // Round 16: where the writer stands in each book, as the settings have it now (also after another computer changed them)
  const reloadBookState = useCallback(async () => {
    const s = await api.getSettings()
    initPrefs(s)
    lastChapter.current = s.lastChapter ?? {}
    savedLayouts.current = s.splitLayout ?? {}
    savedTr.current = s.translateLayout ?? {}
    await refreshLibrary()
  }, [refreshLibrary])
  useEffect(() => api.onAppStateChanged(() => void reloadBookState()), [reloadBookState])
  // feature 70: a quick note went into a book's idea pile from the small window
  useEffect(() => api.onIdeas((p, ideas) => setBook((b) => (b && b.path === p ? { ...b, ideas } : b))), [])

  useEffect(() => {
    api.getSettings().then((s) => {
      initSounds(s.sounds)
      setTheme(s.theme)
      initPrefs(s)
      initAi(s)
      lastChapter.current = s.lastChapter ?? {}
      savedLayouts.current = s.splitLayout ?? {}
      savedTr.current = s.translateLayout ?? {}
      if (s.zoom && s.zoom !== 1) {
        setZoomState(s.zoom)
        void api.setZoom(s.zoom)
      }
    })
    void refreshLibrary()
    api.onBeforeClose((wait) => beforeClose.current(wait))
    // Text that an earlier run did not manage to save (a crash, a power cut, a drive that went away)
    void api.listRecovery(SESSION).then((r) => r.ok && r.value?.length && setRecovery(r.value))
  }, [refreshLibrary])

  // Live word counts of the open book
  const bookPathRef = useRef<string | null>(null)
  bookPathRef.current = book?.path ?? null
  useEffect(
    () =>
      onWordsReport((bookPath, id, w) => {
        if (bookPath !== bookPathRef.current) return
        openCounts.current.add(id)
        setBookWords((m) => (m[id] === w ? m : { ...m, [id]: w }))
      }),
    []
  )
  const refreshWords = (path: string) => {
    void loadParagraphCounts(path)
    return api.wordCounts(path).then((r) => {
      if (r.ok && r.value && bookPathRef.current === path) setBookWords((m) => ({ ...r.value, ...pickOpen(m) }))
    })
  }
  // counts reported by editors that are open now are newer than the files on disk
  const openCounts = useRef<Set<string>>(new Set())
  const pickOpen = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).filter(([id]) => openCounts.current.has(id)))

  // Words in the selection
  useEffect(() => {
    if (!editor) return setSelWords(0)
    const upd = () => {
      const { from, to, empty } = editor.state.selection
      setSelWords(empty ? 0 : (editor.state.doc.textBetween(from, to, ' ', ' ').match(/[^\s\u05BE\u2013\u2014]+/g)?.length ?? 0))
    }
    upd()
    editor.on('selectionUpdate', upd)
    return () => {
      editor.off('selectionUpdate', upd)
    }
  }, [editor])

  // Scenes of the chapter being written, and which one the cursor is in. Before the text was clicked,
  // the editor of the chapter in the pane in focus.
  const focusedChapterId = (() => {
    const p = split?.panes.find((x) => x.key === focusKey)
    return p?.content.kind === 'chapter' ? p.content.id : null
  })()
  const sceneEditor = editor ?? (book && focusedChapterId ? (editorsFor(book.path, focusedChapterId).find((e) => e.view.dom.closest(`[data-pane="${focusKey}"]`)) ?? null) : null)
  useEffect(() => {
    const editor = sceneEditor
    const ch = editorChapter(editor)
    if (!editor || !ch || view !== 'write') return setScenes(null)
    let t: ReturnType<typeof setTimeout> | null = null
    const upd = () => {
      if (editor.isDestroyed) return
      const items = scenesIn(editor.state.doc)
      const current = sceneAt(items, editor.state.selection.head)
      setScenes((old) =>
        old && old.chapterId === ch.chapterId && old.current === current && JSON.stringify(old.items) === JSON.stringify(items) ? old : { chapterId: ch.chapterId, items, current }
      )
    }
    const later = () => {
      if (t) clearTimeout(t)
      t = setTimeout(upd, 250)
    }
    upd()
    editor.on('update', later)
    editor.on('selectionUpdate', later)
    return () => {
      if (t) clearTimeout(t)
      editor.off('update', later)
      editor.off('selectionUpdate', later)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneEditor, view, editorsVersion])

  // The "what next" note steps aside once writing starts
  useEffect(() => {
    if (saveState === 'dirty') setStopCard(null)
  }, [saveState])

  // Typewriter scrolling is on while focus mode is on and wants it
  useEffect(() => {
    setTypewriterNow(focusMode && prefs.focus.typewriter)
  }, [focusMode, prefs.focus.typewriter])

  /** Applies a result that returns the updated book; shows errors and notices. */
  const applyBook = (r: OpResult<Book>): Book | null => {
    if (!r.ok || !r.value) {
      show(r.error ?? tx('משהו השתבש'), true)
      return null
    }
    setBook(r.value)
    if (r.notice) show(r.notice, true)
    return r.value
  }

  const enterBook = (b: Book) => {
    setBook(b)
    bookPathRef.current = b.path
    setBookWords({})
    openCounts.current = new Set()
    void refreshWords(b.path)
    setView('write')
    setTrMode(false)
    setMasterFocusId(null)
    setInfoKey(null)
    // Where the writer stopped last time wins over the last chapter shown
    const sp = b.stopPoint && b.chapters.some((c) => c.id === b.stopPoint!.chapterId) ? b.stopPoint : null
    const last = sp?.chapterId ?? lastChapter.current[b.path]
    const active = b.chapters.some((c) => c.id === last) ? last : (b.chapters[0]?.id ?? null)
    setActiveId(active)
    // The panes as they were last left in this book, or just the chapter being written
    let l = normalizeLayout(savedLayouts.current[b.path], b, active)
    let pane = l.panes.find((p) => p.content.kind === 'chapter' && p.content.id === active)
    if (!pane && active) {
      l = setPaneContent(l, 0, { kind: 'chapter', id: active })
      pane = l.panes[0]
    }
    setSplit(l)
    setFocusKey((pane ?? l.panes[0]).key)
    setPendingStop(b.path, sp)
    setStopCard(sp && sp.note ? sp : null)
    loadBookmarks(b.path, b.bookmarks ?? [])
    loadNotes(b.path, b.notes ?? [])
    void loadDrawer(b.path)
    setDrawerOpen(false)
    setCompare(null)
    setFind(null)
    setNamer(null)
  }

  /** Remembers where the writer is now (the chapter and the cursor), with an optional note. */
  const saveStop = async (note: string) => {
    if (!book) return
    let chapterId: string | null = null
    let place: Pick<StopPoint, 'pos' | 'before' | 'after'> = { pos: 1, before: '', after: '' }
    const pane = split?.panes.find((p) => p.key === focusKey)
    if (view === 'write' && pane?.content.kind === 'chapter') chapterId = pane.content.id
    else if (masterFocusId) chapterId = masterFocusId
    else chapterId = activeId
    if (editor && !editor.isDestroyed && chapterId && (view === 'write' ? pane?.content.kind === 'chapter' : masterFocusId === chapterId)) place = stopHere(editor)
    if (!chapterId) return
    const sp: StopPoint = { chapterId, ...place, note, at: Date.now() }
    const r = await api.setStopPoint(book.path, sp)
    if (r.ok) setBook((b) => (b && b.path === book.path ? { ...b, stopPoint: sp } : b))
  }

  /** Before leaving the book: asks "what next?" (if wanted), saves the stopping point. false = stay. */
  const leaveBook = async (closingApp: boolean, wait?: () => void): Promise<boolean> => {
    if (!book || book.chapters.length === 0) return true
    let note = ''
    if (getPrefs().askStopNote) {
      wait?.()
      if (focusMode) exitFocus()
      const answer = await new Promise<string | null>((resolve) =>
        setStopAsk({ closingApp, resolve: (ok) => resolve(ok ? (stopNoteRef.current ?? '') : null) })
      )
      setStopAsk(null)
      if (answer === null) return false
      note = answer
    }
    await saveStop(note)
    return true
  }
  const stopNoteRef = useRef<string | null>(null)
  const beforeClose = useRef<(wait: () => void) => Promise<boolean>>(async () => true)
  beforeClose.current = async (wait) => {
    if (!(await leaveBook(true, wait))) return false
    await flushAll()
    return true
  }

  const openBook = async (path: string) => {
    await flushAll()
    const r = await api.openBook(path)
    if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי לפתוח את הספר'), true)
    enterBook(r.value)
  }

  const openFolder = async () => {
    const p = await api.chooseFolder('open')
    if (p) await openBook(p)
  }

  const goHome = async () => {
    if (!book) return
    if (!(await leaveBook(false))) return
    exitFocus()
    await flushAll()
    setBook(null)
    setActiveId(null)
    void refreshLibrary()
  }

  /**
   * The panes of the writing view (tr = false) or of the translation screen (tr = true), as they
   * were last left in this book, showing the chapter being worked on.
   */
  const layoutFor = (b: Book, tr: boolean, active: string | null): { layout: PaneLayout; focus: string } => {
    const saved = (tr ? savedTr : savedLayouts).current[b.path]
    let l = normalizeLayout(saved, b, active)
    if (tr && !saved) l = translationLayout(b, active)
    let pane = l.panes.find((p) => p.content.kind === 'chapter' && p.content.id === active)
    if (!pane && active) {
      const at = l.panes.findIndex((p) => p.content.kind === 'chapter')
      l = setPaneContent(l, Math.max(0, at), { kind: 'chapter', id: active })
      pane = l.panes[Math.max(0, at)]
    }
    return { layout: l, focus: (pane ?? l.panes[0]).key }
  }

  const switchView = async (v: View) => {
    if (!book || (v === view && !(v === 'write' && trMode))) return
    // Save everything first, so the other view reads the files exactly as they are now
    await flushAll()
    setEditor(null)
    setMasterFocusId(null)
    if (trMode) {
      // leaving the translation screen: the writing view comes back as it was
      const { layout, focus } = layoutFor(book, false, activeId)
      setTrMode(false)
      setSplit(layout)
      setFocusKey(focus)
      setInfoKey(null)
    }
    setView(v)
    void refreshWords(book.path)
  }

  /**
   * "התחלת תרגום" (round 11, instead of a separate translation tab): in the writing view, the
   * original (PDF / ePub / Word) and Google Translate open beside the chapter. A book without an
   * original yet asks for the file first and links it to the chapter in focus.
   */
  const startTranslation = async () => {
    if (!book || !split || book.chapters.length === 0) return
    if (view !== 'write') {
      await flushAll()
      setEditor(null)
      setMasterFocusId(null)
      setView('write')
    }
    if (focusMode) exitFocus()
    let b = book
    const chId = (() => {
      const p = split.panes.find((x) => x.key === focusKey)
      return p?.content.kind === 'chapter' ? p.content.id : (activeId ?? b.chapters[0].id)
    })()
    if (!b.sources?.[chId]) {
      const files = await api.listSourcePdfs(b.path)
      let pdf: string | null = files.length === 1 ? files[0] : null
      if (!files.length) {
        const r = await api.addSourcePdf(b.path)
        if (!r.ok) return show(r.error ?? tx('לא הצלחתי להוסיף את הקובץ'), true)
        pdf = r.value ?? null
      }
      if (pdf && !Object.values(b.sources ?? {}).some((s) => s.pdf === pdf)) {
        const r = await api.setSource(b.path, chId, { pdf })
        if (r.ok && r.value) {
          b = r.value
          setBook(b)
        }
      }
    }
    let l = split
    let i = l.panes.findIndex((p) => p.content.kind === 'chapter' && p.content.id === chId)
    if (i < 0) {
      i = Math.max(0, l.panes.findIndex((p) => p.key === focusKey))
      l = setPaneContent(l, i, { kind: 'chapter', id: chId })
    }
    const chapterKey = l.panes[i].key
    const add = (content: PaneContent, besideKind?: string) => {
      if (l.panes.some((p) => p.content.kind === content.kind)) return
      if (l.panes.length >= MAX_PANES) {
        // full: the original takes the place of a pane that is not the chapter
        const at = [...l.panes.keys()].reverse().find((j) => l.panes[j].key !== chapterKey && l.panes[j].content.kind !== 'pdf') ?? -1
        if (at >= 0) l = setPaneContent(l, at, content)
        return
      }
      const host = besideKind ? l.panes.findIndex((p) => p.content.kind === besideKind) : -1
      l = splitPane(l, host >= 0 ? host : l.panes.findIndex((p) => p.key === chapterKey), content, 'h')
    }
    add({ kind: 'pdf' })
    add({ kind: 'web' }, 'pdf')
    updateSplit(l)
    focusPane(chapterKey)
    void refreshWords(b.path)
  }

  /** Text was sent to Google Translate but no such pane is open: open one */
  const needTranslatePane = () => {
    if (!book || !split || split.panes.some((p) => p.content.kind === 'web')) return
    if (split.panes.length < MAX_PANES) updateSplit(addPane(split, { kind: 'web' }))
    else {
      const at = [...split.panes.keys()].reverse().find((i) => split.panes[i].key !== focusKey && split.panes[i].content.kind !== 'pdf') ?? split.panes.length - 1
      updateSplit(setPaneContent(split, at, { kind: 'web' }))
    }
    show(tx('נפתח חלון של גוגל תרגום'))
  }

  /** Ctrl+Shift+T: the selected text (in the PDF or in a chapter) goes to Google Translate */
  const sendSelection = () => {
    const text = window.getSelection()?.toString() ?? ''
    if (!text.trim()) return show(tx('סמנו קודם את הטקסט שרוצים לתרגם'))
    if (!sendToTranslate(text)) needTranslatePane()
  }

  const exitFocus = () => {
    setFocusMode((on) => {
      if (on) void api.setFullScreen(false)
      return false
    })
  }
  const toggleFocus = () => {
    if (!book || book.chapters.length === 0) return
    if (focusMode) return exitFocus()
    if (view !== 'write') void switchView('write')
    setInfoKey(null)
    setMenu(null)
    setFocusMode(true)
    void api.setFullScreen(true)
  }

  /** Changes the panes of the writing view. Saved (a moment later) so the book opens the same way next time. */
  const updateSplit = (l: PaneLayout) => {
    if (!book) return
    setSplit(l)
    if (!l.panes.some((p) => p.key === focusKey)) setFocusKey(l.panes[0].key)
    const path = book.path
    const tr = trMode
    ;(tr ? savedTr : savedLayouts).current[path] = l
    if (splitSaveTimer.current) clearTimeout(splitSaveTimer.current)
    splitSaveTimer.current = setTimeout(() => void (tr ? api.setTranslateLayout(path, l) : api.setSplitLayout(path, l)), 400)
  }

  const focusPane = (key: string) => {
    if (!split) return
    setFocusKey(key)
    const p = split.panes.find((x) => x.key === key)
    if (p?.content.kind === 'chapter' && book) {
      setActiveId(p.content.id)
      lastChapter.current[book.path] = p.content.id
      void api.setLastChapter(book.path, p.content.id)
    }
  }

  /** Shows a chapter in the pane in focus. If that pane shows the whole book, the chapter opens next to it. */
  const showInSplit = (id: string, fromMaster = false) => {
    if (!book || !split) return
    let l = split
    let i = l.panes.findIndex((p) => p.key === focusKey)
    if (i < 0) i = 0
    if (l.panes.length > 1 && (fromMaster || l.panes[i].content.kind !== 'chapter')) {
      // the pane of the chapter being written first (round 13: a chapter opened from the plan pane takes its place)
      const writing = l.panes.findIndex((p, j) => j !== i && p.content.kind === 'chapter' && p.content.id === activeId)
      const other = writing >= 0 ? writing : l.panes.findIndex((p, j) => j !== i && p.content.kind === 'chapter')
      if (other >= 0) i = other
      else if (l.panes.length < MAX_PANES) {
        l = addPane(l, { kind: 'chapter', id }, i)
        i = i + 1
      } else {
        // full: never over the original, Google Translate or the review
        const j = l.panes.findIndex((p, k) => k !== i && !['pdf', 'web', 'review', 'bilingual', 'proof', 'knows'].includes(p.content.kind))
        i = j >= 0 ? j : l.panes.findIndex((_, k) => k !== i)
      }
    }
    l = setPaneContent(l, i, { kind: 'chapter', id })
    updateSplit(l)
    setFocusKey(l.panes[i].key)
    setActiveId(id)
    lastChapter.current[book.path] = id
    void api.setLastChapter(book.path, id)
  }

  /**
   * Goes to a chapter, and to a place in it (a search result, a bookmark, a scene): in the pane that
   * already shows it, or in the whole-book view when that is what is on screen, or opens it.
   */
  const goTo = async (chapterId: string, target?: JumpTarget, bookmarkId?: string) => {
    if (!book || !book.chapters.some((c) => c.id === chapterId)) return
    const jumpIn = (ed: ReturnType<typeof editorsFor>[number]) => {
      if (!target) return ed.commands.focus()
      const exact = bookmarkId !== undefined ? bookmarkPos(ed, bookmarkId) : undefined
      applyJump(ed, exact !== undefined ? { pos: exact, focus: target.focus } : target)
    }
    if (view === 'board' || view === 'map') {
      await flushAll()
      setEditor(null)
      setView('write')
    } else {
      const pane = split?.panes.find((p) => p.key === focusKey)
      const masterNow = view === 'master' || (view === 'write' && pane?.content.kind === 'master')
      if (masterNow) {
        const scope = view === 'master' ? '#master-desk' : `[data-pane="${pane!.key}"]`
        const ed = editorsFor(book.path, chapterId).find((e) => e.view.dom.closest(scope))
        setMasterFocusId(chapterId)
        if (ed) return jumpIn(ed)
        document.getElementById(`m-${chapterId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        return
      }
      // already on screen in one of the panes: jump there
      const shownIn = split?.panes.find((p) => p.content.kind === 'chapter' && p.content.id === chapterId)
      if (shownIn) {
        const ed = editorsFor(book.path, chapterId).find((e) => e.view.dom.closest(`[data-pane="${shownIn.key}"]`))
        if (ed) {
          if (shownIn.key !== focusKey) focusPane(shownIn.key)
          return jumpIn(ed)
        }
      }
    }
    if (target) setPendingJump(book.path, chapterId, target)
    showInSplit(chapterId)
  }

  /** Adds a bookmark at the cursor, or removes the one that is there already (Ctrl+Shift+ל) */
  const toggleBookmark = () => {
    if (!book || !editor || editor.isDestroyed || !editorChapter(editor)) return
    const here = bookmarkAt(editor)
    if (here) {
      removeBookmark(here.id)
      return show(tx('הסימנייה "{0}" הוסרה', bookmarkText(here)))
    }
    const b = addBookmark(editor)
    if (b) setNamer(b)
  }

  const openFind = (replace: boolean) => {
    if (!book) return
    if (focusMode) exitFocus()
    setDrawerOpen(false)
    let text = ''
    if (editor && !editor.isDestroyed) {
      const { from, to, empty } = editor.state.selection
      const t = empty ? '' : editor.state.doc.textBetween(from, to, ' ')
      if (t.length <= 80 && !t.includes('\n')) text = t.trim()
    }
    setFind((f) => ({ replace: replace || (f?.replace ?? false), seed: { text, n: (f?.seed.n ?? 0) + 1 } }))
  }

  const closeFind = () => {
    setFind(null)
    if (editor && !editor.isDestroyed) editor.commands.focus()
  }

  /** Everything Ctrl+P can jump to */
  const quickEntries = (): QuickEntry[] => {
    if (!book) return []
    const out: QuickEntry[] = []
    const partTitle = new Map<string, string>()
    for (const p of parts(book.outline)) for (const id of p.children) partTitle.set(id, p.title)
    book.chapters.forEach((c, i) =>
      out.push({ kind: 'chapter', id: c.id, label: c.title, extra: tx('פרק {0}{1}', i + 1, partTitle.has(c.id) ? ` · ${partTitle.get(c.id)}` : ''), run: () => void goTo(c.id) })
    )
    for (const p of parts(book.outline)) {
      if (!p.children.length) continue
      out.push({
        kind: 'part',
        id: p.id,
        label: p.title,
        extra: tx('{0} פרקים', p.children.length),
        run: () => {
          if (view === 'master') document.getElementById(`m-${p.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          else void goTo(p.children[0])
        }
      })
    }
    const titles = new Map(book.chapters.map((c) => [c.id, c.title]))
    for (const b of getBookmarks()) {
      if (!titles.has(b.chapterId)) continue
      out.push({ kind: 'bookmark', id: b.id, label: bookmarkText(b), extra: titles.get(b.chapterId), run: () => void goTo(b.chapterId, { pos: b.pos, before: b.before, after: b.after }, b.id) })
    }
    if (scenes && scenes.items.length > 1) {
      const ed = sceneEditor
      scenes.items.forEach((sc, i) =>
        out.push({ kind: 'scene', id: `${scenes.chapterId}-${i}`, label: sc.label, extra: tx('סצנה {0} · {1}', i + 1, titles.get(scenes.chapterId) ?? ''), run: () => ed && !ed.isDestroyed && applyJump(ed, { pos: sc.pos }) })
      )
    }
    for (const m of book.materials) out.push({ kind: 'material', id: m.id, label: m.name, extra: `${KIND_ONE[m.kind]}${m.aliases.length ? ` · ${m.aliases.join(', ')}` : ''}`, run: () => void openBeside({ kind: 'material', id: m.id }) })
    out.push({ kind: 'view', id: 'glossary', label: tx('מילון מונחים ושמות'), extra: tx('חומרי רקע'), run: () => void openBeside({ kind: 'glossary' }) })
    out.push({ kind: 'view', id: 'master', label: MASTER_LABEL, extra: tx('כל הפרקים ברצף'), run: () => void switchView('master') })
    out.push({ kind: 'view', id: 'board', label: tx('תכנון'), extra: tx('כרטיסים, ציר זמן והשראה'), run: () => void switchView('board') })
    out.push({ kind: 'view', id: 'map', label: tx('מפות'), extra: tx('מפות העולם של הספר'), run: () => void switchView('map') })
    out.push({ kind: 'view', id: 'planpane', label: tx('תכנון בצד'), extra: tx('הכרטיסים או ציר הזמן בחלון ליד הכתיבה'), run: () => void openBeside({ kind: 'plan' }) })
    return out
  }

  const goToScene = (pos: number) => {
    const ed = sceneEditor
    if (!ed || ed.isDestroyed) return
    ed.chain().focus().setTextSelection(pos).run()
    requestAnimationFrame(() => centerCursor(ed.view, true))
  }

  const addPaneNow = () => {
    if (!book || !split || split.panes.length >= MAX_PANES) return
    if (view !== 'write') void switchView('write')
    const i = Math.max(0, split.panes.findIndex((p) => p.key === focusKey))
    const l = addPane(split, nextContent(split, book, i), i)
    updateSplit(l)
    focusPane(l.panes[i + 1].key)
  }

  /** Opens an alternative draft (feature 35) in a pane next to the one in focus */
  const openAlt = (altId: string) => {
    if (!book || !split) return
    const shown = split.panes.find((p) => p.content.kind === 'alt' && p.content.id === altId)
    if (view !== 'write') {
      void switchView('write')
    }
    if (shown) return focusPane(shown.key)
    const i = Math.max(0, split.panes.findIndex((p) => p.key === focusKey))
    let l: PaneLayout
    let at: number
    if (split.panes.length < MAX_PANES) {
      l = addPane(split, { kind: 'alt', id: altId }, i)
      at = i + 1
    } else {
      at = split.panes.findIndex((_, j) => j !== i)
      l = setPaneContent(split, at, { kind: 'alt', id: altId })
    }
    updateSplit(l)
    setFocusKey(l.panes[at].key)
  }

  /** A private note on the selected words, or about the chapter (Ctrl+Alt+M); its field opens */
  const addNoteHere = () => {
    if (!book || !editor || editor.isDestroyed) return
    const ch = editorChapter(editor)
    if (!ch || ch.bookPath !== book.path) return
    if (focusMode) exitFocus()
    const n = addNote(ch.chapterId, '', editor)
    setFind(null)
    setDrawerOpen(false)
    if (split && split.panes.length > 1 && view === 'write') {
      const pane = editor.view.dom.closest('[data-pane]')?.getAttribute('data-pane')
      if (pane) setInfoKey(pane)
    }
    setFocusNote(n.id)
    setTimeout(() => setFocusNote(null), 800)
    show(n.anchor ? tx('הערה פרטית חדשה על המילים המסומנות') : tx('הערה פרטית חדשה לפרק'))
  }

  const toggleDrawer = () => {
    if (!book) return
    if (focusMode) exitFocus()
    setFind(null)
    setReviewOpen(false)
    setDrawerOpen((o) => !o)
  }
  /** Feature 67: the plan as a pane beside the writing, or closed again */
  const togglePlanPane = () => {
    if (!book) return
    if (focusMode) exitFocus()
    const at = split ? split.panes.findIndex((p) => p.content.kind === 'plan') : -1
    if (split && at >= 0 && view === 'write') return updateSplit(closePane(split, at))
    void openBeside({ kind: 'plan' })
  }
  /** From the plan pane: a chapter already on screen gets the focus; otherwise it opens in the pane being written in */
  const openFromPlan = (id: string) => {
    const shown = split?.panes.find((p) => p.content.kind === 'chapter' && p.content.id === id)
    if (!shown) return void openChapter(id)
    focusPane(shown.key)
    editorsFor(book!.path, id)[0]?.commands.focus()
  }
  /** From the planning tab: the same view as a pane beside the writing */
  const planBeside = () => {
    rememberPlanPaneMode(planMode === 'timeline' ? 'timeline' : 'cards')
    void openBeside({ kind: 'plan' })
  }
  /** From the plan pane: the planning tab, in the same view */
  const openInPlan = (mode: PlanMode) => {
    setPlanMode(mode)
    void switchView('board')
  }
  /** Feature 73: the relationship map, with one character picked when coming from their page */
  const [relFocus, setRelFocus] = useState<{ id: string; n: number } | null>(null)
  const openRelations = async (id?: string) => {
    setPlanMode('relations')
    if (id) setRelFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }))
    if (view !== 'board') await switchView('board')
  }

  const toggleReview = () => {
    if (!book) return
    if (focusMode) exitFocus()
    setFind(null)
    setDrawerOpen(false)
    if (view === 'master') return setReviewOpen((o) => !o)
    // in the writing view the review is a pane of the split, placed and sized like any other
    setReviewOpen(false)
    const at = split ? split.panes.findIndex((p) => p.content.kind === 'review') : -1
    if (split && at >= 0 && view === 'write') return updateSplit(closePane(split, at))
    void openBeside({ kind: 'review' })
  }

  /** Round 3.3: "Claude מכיר את הספר" (continuity bible and questions), beside the chapter */
  const toggleKnows = () => {
    if (!book) return
    if (focusMode) exitFocus()
    const at = split ? split.panes.findIndex((p) => p.content.kind === 'knows') : -1
    if (split && at >= 0 && view === 'write') return updateSplit(closePane(split, at))
    void openBeside({ kind: 'knows' })
  }

  /** Feature 79: the proofreading pane, beside the chapter */
  const toggleProof = () => {
    if (!book) return
    if (focusMode) exitFocus()
    const at = split ? split.panes.findIndex((p) => p.content.kind === 'proof') : -1
    if (split && at >= 0 && view === 'write') return updateSplit(closePane(split, at))
    void openBeside({ kind: 'proof' })
  }

  /** Moves the selected text to the drawer (Ctrl+Shift+M); without a selection, opens the drawer */
  const toDrawer = () => {
    if (!book) return
    if (editor && !editor.isDestroyed && !editor.state.selection.empty) {
      const ch = editorChapter(editor)
      const title = book.chapters.find((c) => c.id === ch?.chapterId)?.title ?? ''
      if (moveSelectionToDrawer(editor, title)) return show(tx('הטקסט הועבר למגירה (בצד שמאל של המסך: מגירה)'))
    }
    toggleDrawer()
  }

  const closeFocusedPane = () => {
    if (!split || split.panes.length <= 1) return
    const i = Math.max(0, split.panes.findIndex((p) => p.key === focusKey))
    const l = closePane(split, i)
    updateSplit(l)
    focusPane(l.panes[Math.min(i, l.panes.length - 1)].key)
  }

  const setZoom = (z: number) => {
    const v = Math.round(Math.min(ZOOMS[ZOOMS.length - 1], Math.max(ZOOMS[0], z)) * 100) / 100
    setZoomState(v)
    void api.setZoom(v)
  }
  const stepZoom = (dir: 1 | -1) => {
    const i = ZOOMS.findIndex((z) => z >= zoom - 0.001)
    const at = i < 0 ? ZOOMS.length - 1 : i
    setZoom(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (ZOOMS[at] > zoom + 0.001 && dir === 1 ? at - 1 : at) + dir))])
  }

  // Keyboard shortcuts of the window. e.code, so they work with a Hebrew keyboard layout too.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e: KeyboardEvent) => {
    if (e.code === 'F11' && !e.ctrlKey && !e.altKey) return e.preventDefault(), toggleFocus()
    if (e.key === 'Escape' && focusMode && !document.querySelector('.pop, .scrim, .pdrawer')) return e.preventDefault(), exitFocus()
    // Ctrl+Alt+M: private note (as Word's new comment)
    if (e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && e.code === 'KeyM' && book && editor) return e.preventDefault(), addNoteHere()
    // Ctrl+Alt+F: footnote (as in Word). Caught here by the key's place: on Windows Ctrl+Alt is also AltGr,
    // and with a Hebrew keyboard the editor's own shortcut never sees an "f"
    if (e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && e.code === 'KeyF' && book && editor) {
      e.preventDefault()
      e.stopPropagation()
      if (!editor.isDestroyed && editor.isEditable) editor.chain().focus().insertFootnote().run()
      return
    }
    if (e.code === 'F3' && find && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      document.querySelector<HTMLButtonElement>(`.findpanel [aria-label="${e.shiftKey ? tx('המופע הקודם') : tx('המופע הבא')}"]`)?.click()
      return
    }
    if (!e.ctrlKey || e.altKey || e.metaKey) return
    if (book && !e.shiftKey && !document.querySelector('.scrim')) {
      if (e.code === 'KeyF') return e.preventDefault(), openFind(false)
      if (e.code === 'KeyH') return e.preventDefault(), openFind(true)
      if (e.code === 'KeyP') return e.preventDefault(), setQuick((q) => !q)
      // Ctrl+W closes the pane in focus too (when there is more than one)
      if (e.code === 'KeyW' && view === 'write' && !focusMode && split && split.panes.length > 1) return e.preventDefault(), closeFocusedPane()
    }
    if (e.shiftKey) {
      if (e.code === 'KeyK' && book && editor && !editor.isDestroyed) return e.preventDefault(), toggleBookmark()
      if (e.code === 'KeyM' && book) return e.preventDefault(), toDrawer()
      if (e.code === 'KeyD') return e.preventDefault(), toggleTheme()
      if (e.code === 'KeyF' && book) return e.preventDefault(), toggleFocus()
      if (e.code === 'KeyB' && editor && editor.isEditable && !editor.isDestroyed) return e.preventDefault(), setNiqqudOpen((o) => !o)
      if (e.code === 'KeyT' && book) return e.preventDefault(), sendSelection()
    }
    if (e.shiftKey && book && view === 'write' && !focusMode) {
      if (e.code === 'KeyN') return e.preventDefault(), addPaneNow()
      // by the key's place, or by its letter (X, or ס on a Hebrew keyboard) in case the place is reported differently
      if (e.code === 'KeyX' || e.key === 'x' || e.key === 'X' || e.key === 'ס') return e.preventDefault(), closeFocusedPane()
      if (e.code === 'KeyI' && split && split.panes.length > 1) {
        e.preventDefault()
        const p = split.panes.find((x) => x.key === focusKey)
        if (p?.content.kind === 'chapter') setInfoKey((k) => (k === p.key ? null : p.key))
        return
      }
    }
    if (!e.shiftKey || e.code === 'Equal') {
      if (e.code === 'Equal' || e.code === 'NumpadAdd') return e.preventDefault(), stepZoom(1)
      if (e.code === 'Minus' || e.code === 'NumpadSubtract') return e.preventDefault(), stepZoom(-1)
      if (e.code === 'Digit0' || e.code === 'Numpad0') return e.preventDefault(), setZoom(1)
    }
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [])

  // Chapters deleted (or the book changed): drop panes that showed them
  useEffect(() => {
    if (!book || !split) return
    const next = normalizeLayout(split, book, activeId)
    if (JSON.stringify(next) !== JSON.stringify(split)) updateSplit(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.chapters, book?.alts, book?.materials])

  // The glossary and the names of characters and places are marked in the chapter editors (feature 20)
  // Correct spellings get a purple line only for the background page open beside the chapter (or all terms while the glossary is open)
  const openBg = (split?.panes ?? []).flatMap((p) => (p.content.kind === 'material' ? [p.content.id] : p.content.kind === 'glossary' ? ['glossary'] : [])).join('|')
  useEffect(() => {
    if (book) setGlossaryTerms(book, openBg ? openBg.split('|') : [])
  }, [book, openBg])

  // ---------------------------------------------------------------------------
  // Background materials (round 7)
  // ---------------------------------------------------------------------------

  /** Shows something next to the pane in focus (a background page, the glossary), or brings it forward when already shown */
  const openBeside = async (content: { kind: 'material'; id: string } | { kind: 'glossary' } | { kind: 'review' } | { kind: 'plan' } | { kind: 'proof' } | { kind: 'knows' }) => {
    if (!book || !split) return
    if (view !== 'write') {
      await flushAll()
      setEditor(null)
      setMasterFocusId(null)
      setView('write')
    }
    const isIt = (p: (typeof split.panes)[number]) => p.content.kind === content.kind && ('id' in content ? 'id' in p.content && p.content.id === content.id : true)
    const shown = split.panes.find(isIt)
    if (shown) return setFocusKey(shown.key)
    const i = Math.max(0, split.panes.findIndex((p) => p.key === focusKey))
    let l: PaneLayout
    let at: number
    const isPage = content.kind === 'material' || content.kind === 'glossary'
    const aside = isPage ? split.panes.findIndex((p) => p.content.kind === 'material' || p.content.kind === 'glossary') : -1
    // the original and Google Translate are never pushed out (round 11: a new background page used to open over the PDF)
    const kept = (k: string) => k === 'pdf' || k === 'web' || k === 'bilingual'
    if (aside >= 0) {
      // a background page is already open: it makes way for this one
      at = aside
      l = setPaneContent(split, at, content)
    } else if (content.kind === 'plan' && split.panes.length < MAX_PANES) {
      // feature 67: the plan goes right beside the pane being written in, narrow, and the keyboard stays in the text
      l = splitPane(split, i, content, 'h', 0.3)
      updateSplit(l)
      return
    } else if (split.panes.length < MAX_PANES) {
      // next to the translation panes it goes under Google Translate (or the PDF); else beside the pane in focus
      const host = ['web', 'pdf'].map((k) => split.panes.findIndex((p) => p.content.kind === k)).find((j) => j >= 0) ?? -1
      l = host >= 0 ? splitPane(split, host, content, 'v') : splitPane(split, i, content, 'h')
      at = l.panes.findIndex((p) => !split.panes.some((q) => q.key === p.key))
    } else {
      at = [...split.panes.keys()].reverse().find((j) => j !== i && !kept(split.panes[j].content.kind) && split.panes[j].content.kind !== 'chapter') ?? [...split.panes.keys()].reverse().find((j) => j !== i && !kept(split.panes[j].content.kind)) ?? -1
      if (at < 0) return show(tx('אין מקום לחלון נוסף. סגרו אחד החלונות ונסו שוב'), true)
      l = setPaneContent(split, at, content)
    }
    updateSplit(l)
    setFocusKey(l.panes[at].key)
  }

  const newMaterial = async (kind: MaterialKind, template?: WorldTemplate) => {
    if (!book) return
    const r = await api.createMaterial(book.path, kind, undefined, template)
    if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי ליצור את הדף'), true)
    setBook(r.value.book)
    setFreshMaterial(r.value.value.id)
    setTimeout(() => setFreshMaterial(null), 1500)
    void openBeside({ kind: 'material', id: r.value.value.id })
  }

  /** Right-click on selected words: a background page named by them, or a glossary entry */
  const [freshTerm, setFreshTerm] = useState<string | null>(null)
  const fromSelection = async (kind: string, text: string) => {
    if (!book) return
    // feature 81: "open the character's page" from the right-click menu
    if (kind.startsWith('open:')) return void openBeside({ kind: 'material', id: kind.slice(5) })
    if (kind === 'setup' || kind === 'payoff') return markSetup(kind, text)
    if (kind === 'character' || kind === 'place' || kind === 'research' || kind === 'world') {
      const r = await api.createMaterial(book.path, kind, text)
      if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי ליצור את הדף'), true)
      setBook(r.value.book)
      void openBeside({ kind: 'material', id: r.value.value.id })
      return show(tx('נוצר דף ל"{0}" בחומרי הרקע', text))
    }
    const known = book.glossary.find((g) => (kind === 'term' ? g.term : g.original).trim() === text)
    let id = known?.id
    if (!known) {
      id = crypto.randomUUID()
      const list = [...book.glossary, { id, term: kind === 'term' ? text : '', original: kind === 'original' ? text : '', variants: [], accepted: [], note: '' }]
      const r = await api.setGlossary(book.path, list)
      if (!r.ok || !r.value) return show(r.error ?? tx('השמירה נכשלה'), true)
      setBook(r.value.book)
    }
    setFreshTerm(id!)
    setTimeout(() => setFreshTerm(null), 1500)
    void openBeside({ kind: 'glossary' })
    if (known) show(tx('"{0}" כבר במילון המונחים', text))
  }
  /** Feature 65: the marked words are where a hint is planted, or where one pays off */
  const placeOfSelection = (text: string): StoryPlace | null => {
    const ch = editorChapter(editor)
    if (!book || !editor || editor.isDestroyed || !ch || ch.bookPath !== book.path) return null
    const { from, to } = editor.state.selection
    const quote = (from < to ? editor.state.doc.textBetween(from, to, ' ') : text).replace(/\s+/g, ' ').trim().slice(0, 400)
    return { chapterId: ch.chapterId, ...contextAt(editor.state.doc, from), quote }
  }
  const saveSetups = async (list: Setup[]) => {
    if (!book) return false
    const r = await api.setPlan(book.path, { setups: list })
    if (!r.ok || !r.value) return (show(r.error ?? tx('השמירה נכשלה'), true), false)
    setBook(r.value)
    return true
  }
  const markSetup = async (kind: 'setup' | 'payoff', text: string) => {
    if (!book) return
    const place = placeOfSelection(text)
    if (!place) return show(tx('צריך לסמן מילים בתוך פרק'), true)
    if (kind === 'payoff' && (book.setups ?? []).length) return setDialog({ kind: 'payoff', place })
    const s: Setup = { id: crypto.randomUUID(), title: titleFromQuote(place.quote ?? ''), note: '', at: Date.now(), ...(kind === 'setup' ? { plant: place } : { payoff: place }) }
    if (await saveSetups([s, ...(book.setups ?? [])]))
      show(kind === 'setup' ? tx('הרמז נשתל. הוא מחכה לתשלום ברשימת הרמזים (תכנון ← רמזים)') : tx('נשמר כתשלום של רמז חדש. אפשר לבחור איפה הוא נשתל ברשימת הרמזים (תכנון ← רמזים)'))
  }
  const pickPayoff = async (place: StoryPlace, id: string | null) => {
    if (!book) return
    setDialog(null)
    const list = book.setups ?? []
    const next = id ? list.map((s) => (s.id === id ? { ...s, payoff: place } : s)) : [{ id: crypto.randomUUID(), title: titleFromQuote(place.quote ?? ''), note: '', at: Date.now(), payoff: place }, ...list]
    if (await saveSetups(next)) show(id ? tx('התשלום נשמר. הרמז סומן ששולם') : tx('נשמר כתשלום של רמז חדש. אפשר לבחור איפה הוא נשתל ברשימת הרמזים'))
  }
  const fromSelectionRef = useRef(fromSelection)
  fromSelectionRef.current = fromSelection
  useEffect(() => api.onContextBackground((k, t) => void fromSelectionRef.current(k, t)), [])
  // feature 81: the right-click menu knows the pages' names, to offer opening a character's page
  const pageNames = JSON.stringify((book?.materials ?? []).map((m) => ({ id: m.id, kind: m.kind, names: namesOf(m) })))
  useEffect(() => api.contextPages(JSON.parse(pageNames)), [pageNames])
  const openBesideRef = useRef(openBeside)
  openBesideRef.current = openBeside
  useEffect(() => {
    setTermClick((ref) => void openBesideRef.current(ref.startsWith('m:') ? { kind: 'material', id: ref.slice(2) } : { kind: 'glossary' }))
    return () => setTermClick(null)
  }, [])

  /** Renames the book and its folder; the book opens again from its new place */
  const renameBook = async (title: string) => {
    if (!book) return
    await flushAll()
    const old = book.path
    const r = await api.renameBook(old, title)
    if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי לשנות את השם'), true)
    const nb = r.value.book
    if (nb.path !== old) {
      for (const rec of [savedLayouts.current, savedTr.current, lastChapter.current]) if (old in rec) (rec as Record<string, unknown>)[nb.path] = (rec as Record<string, unknown>)[old]
      enterBook(nb)
    } else setBook(nb)
    show(r.value.notice ?? tx('שם הספר שונה ל"{0}"{1}', nb.title, nb.path !== old ? tx(', וגם שם התיקייה') : ''), !!r.value.notice)
  }

  const deleteMaterial = async (m: Material) => {
    if (!book) return
    setDialog(null)
    await flushAll()
    const r = await api.deleteMaterial(book.path, m.id)
    if (!r.ok || !r.value) return show(r.error ?? tx('המחיקה נכשלה'), true)
    setBook(r.value.book)
    show(tx('הדף "{0}" נמחק. קובץ ה-Word שלו עבר לסל המחזור', m.name))
  }

  const bgActions: BgActions | null = book
    ? {
        book,
        onBook: (b) => setBook((cur) => (cur && cur.path === b.path ? b : cur)),
        show,
        goTo: (id, t) => void goTo(id, t),
        openMaterial: (id) => void openBeside({ kind: 'material', id }),
        openGlossary: () => void openBeside({ kind: 'glossary' }),
        newMaterial: (k, t) => void newMaterial(k, t),
        openRelations: (id) => void openRelations(id),
        deleteMaterial: (id) => {
          const m = book.materials.find((x) => x.id === id)
          if (m) setDialog({ kind: 'deleteMaterial', material: m })
        },
        findReplace: (text, rep) => {
          if (focusMode) exitFocus()
          setDrawerOpen(false)
          setFind((f) => ({ replace: true, seed: { text, rep, n: (f?.seed.n ?? 0) + 1 } }))
        },
        freshMaterial,
        freshTerm
      }
    : null

  /** Front and back pages, author and page layout (features 31, 36, 16) */
  useEffect(() => {
    const open = () => setDialog({ kind: 'titleStyle' })
    const styles = (e: Event) => setDialog({ kind: 'paraStyles', el: ((e as CustomEvent).detail as ElementKey) ?? 'pLetter' })
    window.addEventListener('hakirchia:title-style', open)
    window.addEventListener('hakirchia:para-styles', styles)
    return () => {
      window.removeEventListener('hakirchia:title-style', open)
      window.removeEventListener('hakirchia:para-styles', styles)
    }
  }, [])
  const publishSaving = useRef<Promise<unknown>>(Promise.resolve())
  const savePublish = async (p: PublishSettings) => {
    if (!book) return
    setBook({ ...book, publish: p })
    const r = await api.setPublish(book.path, p)
    if (!r.ok || !r.value) return show(r.error ?? tx('השמירה נכשלה'), true)
    setBook(r.value)
  }

  const [exporting, setExporting] = useState<string | null>(null)
  const [exportMenu, setExportMenu] = useState(false)
  /** Exports the whole book as saved (everything is saved first) */
  const exportBook = async (format: 'pdf' | 'docx' | 'epub') => {
    if (!book || exporting) return
    setExportMenu(false)
    await flushAll()
    const label = format === 'pdf' ? 'PDF' : format === 'docx' ? 'Word' : 'ePub'
    setExporting(label)
    try {
      // round 20: the maps that are pages of the book are drawn now, so the export has them as they are
      await saveBookMaps(book).catch(() => undefined)
      const r = await api.exportBook(book.path, book.title, format)
      if (!r.ok) return show(tx('הייצוא ל־{0} נכשל: {1}', label, r.error ?? ''), true)
      if (!r.value) return
      show(tx('הספר יוצא ל־{0}. הקובץ נשמר בתיקייה "{1}"', label, r.value.split(/[\\/]/).slice(-2, -1)[0]))
      void api.showFile(r.value)
    } finally {
      setExporting(null)
    }
  }

  /** Feature 45: the manuscript for publishers, with the settings just chosen */
  const exportManuscript = async (p: PublishSettings) => {
    if (!book || exporting) return
    setDialog(null)
    await savePublish(p)
    await flushAll()
    setExporting(tx('כתב יד'))
    try {
      const r = await api.exportManuscript(book.path, book.title)
      if (!r.ok) return show(tx('ייצוא כתב היד נכשל: {0}', r.error ?? ''), true)
      if (!r.value) return
      show(tx('כתב היד נשמר בתיקייה "{0}"', r.value.split(/[\\/]/).slice(-2, -1)[0]))
      void api.showFile(r.value)
    } finally {
      setExporting(null)
    }
  }

  /** Feature 54: one chapter as a PDF with numbered lines, for a beta reader */
  const exportBeta = async (ch: Chapter) => {
    if (!book || exporting) return
    setExportMenu(false)
    await flushAll()
    setExporting(tx('לקורא בטא'))
    try {
      const r = await api.exportBeta(book.path, ch.id, ch.title)
      if (!r.ok) return show(tx('הייצוא לקורא בטא נכשל: {0}', r.error ?? ''), true)
      if (!r.value) return
      show(tx('"{0}" יוצא לקורא בטא, עם מספרי שורות', ch.title))
      void api.showFile(r.value)
    } finally {
      setExporting(null)
    }
  }

  /** From the whole-book view: open one chapter in the writing view */
  const openChapter = async (id: string) => {
    if (!book) return
    if (view === 'write') return showInSplit(id, true)
    await flushAll()
    setEditor(null)
    setView('write')
    showInSplit(id)
  }

  const selectChapter = async (id: string) => {
    if (!book) return
    const pane = split?.panes.find((p) => p.key === focusKey)
    if (view === 'master' || (view === 'write' && split && split.panes.length > 1 && pane?.content.kind === 'master')) {
      // In the whole book, a chapter in the binder jumps to its place in the text
      document.getElementById(`m-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setMasterFocusId(id)
      return
    }
    if (pane?.content.kind === 'chapter' && pane.content.id === id) return
    showInSplit(id)
  }

  /** New chapter: at the end of the given part, or of the part of the chapter being written, or of the book. */
  const addChapter = async (partId?: string) => {
    if (!book) return
    await flushAll()
    const inPart = partId ?? (view === 'write' && activeId ? partOf(book.outline, activeId)?.id : undefined)
    const r = await api.addChapter(book.path, tx('פרק {0}', book.chapters.length + 1), inPart)
    if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי להוסיף פרק'), true)
    if (r.notice) show(r.notice, true)
    if (inPart) r.value.book = withOutline(r.value.book, r.value.book.outline.map((n) => (n.type === 'part' && n.id === inPart ? { ...n, collapsed: false } : n)))
    setBook(r.value.book)
    setRenamingId(r.value.chapterId)
    if (view === 'write') showInSplit(r.value.chapterId)
    else setActiveId(r.value.chapterId)
    void api.setLastChapter(book.path, r.value.chapterId)
  }

  const renameChapter = async (id: string, title: string) => {
    if (!book) return
    await flushAll()
    applyBook(await api.renameChapter(book.path, id, title))
  }

  /** Saves a new binder tree (moved chapters, parts). Shown right away, then the files are renamed on disk. */
  const saveOutline = async (outline: OutlineNode[]) => {
    if (!book) return
    const before = book
    const next = withOutline(book, outline)
    setBook(next)
    const orderChanged = next.chapters.map((c) => c.id).join() !== before.chapters.map((c) => c.id).join()
    if (orderChanged) await flushAll()
    if (!applyBook(await api.saveOutline(before.path, next.outline))) setBook(before)
  }

  // Close the niqqud panel when the editor it types into goes away
  useEffect(() => {
    if (!editor) setNiqqudOpen(false)
  }, [editor])

  const addPart = () => {
    if (!book) return
    const id = crypto.randomUUID()
    void saveOutline([...book.outline, { type: 'part', id, title: newPartTitle(book.outline), collapsed: false, children: [] }])
    setRenamingId(id)
  }

  const partFromChapter = (ch: Chapter) => {
    if (!book) return
    const id = crypto.randomUUID()
    void saveOutline(startPartAt(book.outline, ch.id, { id, title: newPartTitle(book.outline) }))
    setRenamingId(id)
  }

  const moveToPart = (ch: Chapter, partId: string | null) => {
    if (!book) return
    if (partId) void saveOutline(moveNode(book.outline, { type: 'chapter', id: ch.id }, { kind: 'into', partId, at: 'end' }))
    else {
      // Out of its part: right after the part, at the top level
      const host = partOf(book.outline, ch.id)
      if (host) void saveOutline(moveNode(book.outline, { type: 'chapter', id: ch.id }, { kind: 'after', ref: { type: 'part', id: host.id } }))
    }
  }

  const removePart = (p: PartNode) => {
    if (!book) return
    setDialog(null)
    void saveOutline(ungroupPart(book.outline, p.id))
    show(tx('החלק "{0}" הוסר. הפרקים שהיו בו נשארו במקומם.', p.title))
  }

  const deleteChapter = async (ch: Chapter) => {
    if (!book) return
    setDialog(null)
    await flushAll()
    const idx = book.chapters.findIndex((c) => c.id === ch.id)
    const nb = applyBook(await api.deleteChapter(book.path, ch.id))
    if (!nb) return
    if (activeId === ch.id) setActiveId(nb.chapters[Math.min(idx, nb.chapters.length - 1)]?.id ?? null)
    show(tx('הפרק "{0}" הועבר לסל המחזור', ch.title))
  }

  /** Feature 44: puts a color label on a chapter, or takes it off */
  const toggleLabel = (ch: Chapter, labelId: string) => {
    const cur = book?.chapters.find((c) => c.id === ch.id)
    return updateMeta(ch.id, { labels: toggleLabelId(cur?.labels, labelId) })
  }
  const saveLabels = async (labels: ChapterLabel[]) => {
    if (!book) return
    const r = await api.setLabels(book.path, labels)
    if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי לשמור את התוויות'), true)
    setBook(r.value)
  }

  const updateMeta = async (id: string, meta: { status?: ChapterStatus; synopsis?: string; noExport?: boolean; labels?: string[]; custom?: Record<string, string> }) => {
    if (!book) return
    // optimistic, so the status dot changes immediately
    setBook((b) => (b ? { ...b, chapters: b.chapters.map((c) => (c.id === id ? { ...c, ...meta } : c)) } : b))
    const r = await api.updateChapterMeta(book.path, id, meta)
    if (!r.ok) show(r.error ?? tx('לא הצלחתי לשמור את פרטי הפרק'), true)
  }

  const createBook = async (parent: string, title: string): Promise<string | null> => {
    const r = await api.createBook(parent, title)
    if (!r.ok || !r.value) return r.error ?? tx('לא הצלחתי ליצור את הספר')
    setDialog(null)
    enterBook(r.value)
    return null
  }

  /** Feature 42: the manuscript was imported (into a new book or the open one) */
  const imported = (b: Book, notice?: string) => {
    setDialog(null)
    if (book && b.path === book.path) {
      setBook(b)
      void refreshWords(b.path)
      show(notice ?? tx('הפרקים נוספו בסוף הספר'), !!notice)
    } else {
      enterBook(b)
      if (notice) show(notice, true)
      else show(tx('הספר "{0}" נוצר עם {1} פרקים', b.title, b.chapters.length))
    }
  }

  const toggleTheme = () => {
    const t: Theme = theme === 'light' ? 'dark' : 'light'
    setTheme(t)
    void api.setTheme(t)
  }

  const chapterPath = (ch: Chapter) => {
    const sep = book!.path.includes('\\') ? '\\' : '/'
    return [book!.path, CHAPTERS_DIR, ch.file].join(sep)
  }

  const draftsCtx = { editor, onCompare: setCompare, onBook: (b: Book) => setBook(b), onOpenAlt: openAlt, show }

  const inMaster = !!book && view === 'master'
  const inBoard = !!book && view === 'board'
  const inRead = !!book && view === 'read'
  const inMap = !!book && view === 'map'
  const inWrite = !!book && view === 'write' && !!split
  const multi = inWrite && split!.panes.length > 1
  const focusedPane = inWrite ? (split!.panes.find((p) => p.key === focusKey) ?? split!.panes[0]) : null
  const writeChapter = focusedPane?.content.kind === 'chapter' ? (book!.chapters.find((c) => c.id === (focusedPane.content as { id: string }).id) ?? null) : null
  const writeMaster = focusedPane?.content.kind === 'master'
  const masterFocus = inMaster || writeMaster ? (book!.chapters.find((c) => c.id === masterFocusId) ?? null) : null
  const inspected = inMaster ? (masterFocus ?? book!.chapters[0] ?? null) : writeMaster ? (masterFocus ?? null) : writeChapter
  // The review pane takes the focus when its buttons are pressed: it reviews the chapter last in focus
  const reviewChapter = inspected ?? (inWrite && focusedPane && focusedPane.content.kind !== 'master' ? (book!.chapters.find((c) => c.id === activeId) ?? null) : null)
  // the chapter "this chapter" exports mean (feature 54)
  const exportChapter = book ? (inspected ?? book.chapters.find((c) => c.id === activeId) ?? null) : null
  const overlay = api.platform === 'win32' || api.platform === 'linux'
  const empty = !!book && book.chapters.length === 0
  const totalWords = book ? book.chapters.reduce((sum, c) => sum + (bookWords[c.id] ?? 0), 0) : 0
  const focusOn = focusMode && inWrite && !empty
  const stopChapter = stopCard ? book?.chapters.find((c) => c.id === stopCard.chapterId) : undefined
  const themeLabel = theme === 'light' ? tx('מצב כהה') : tx('מצב בהיר')
  const bookTr = book ? bookProgress(book.chapters.filter((c) => book.sources?.[c.id]).map((c) => ({ chapterParas: paraCounts[c.id] ?? 1, sourceParas: book.sources[c.id].paras }))) : null

  return (
    <div
      className={`app${focusOn ? ' focusmode' : ''}${focusOn && prefs.focus.typewriter ? ' typewriter' : ''}${focusOn && prefs.focus.dim ? ' dim' : ''}`}
      data-mode={theme}
      data-overlay={overlay ? '1' : '0'}
      style={{ ...titleVars(book), ...accentVars(prefs.accent, theme) } as CSSProperties}
      onClick={() => (menu && setMenu(null), exportMenu && setExportMenu(false))}
    >
      <IconSprite />
      <ContextMenu />
      {book && <style>{editorStyleCss(book.publish.layout)}</style>}
      <div className="titlebar">
        <img className="logo" src={appIcon} alt="" />
        <b>{tx('הַכְּרִיכִיָּה')}</b>
        {book && (
          <span className="crumb">
            {book.title}
            {inWrite && trMode ? tx(' · תרגום') : ''}
            {inMaster ? ` · ${MASTER_LABEL}` : inBoard ? tx(' · תכנון') : inMap ? tx(' · מפות') : inRead ? tx(' · קריאה') : writeChapter ? ` · ${writeChapter.title}` : writeMaster ? ` · ${MASTER_LABEL}` : ''}
          </span>
        )}
      </div>

      <div ref={topRef} className={`topbar${fitClass(topFit)}`}>
        <button className="ib" title={tx('כל הספרים')} aria-pressed={!book} onClick={goHome}>
          <Icon name="shelf" />
          {tx('ספרייה')}
        </button>
        {!book && (
          <>
            <span className="sep" />
            <div className="tabs" role="tablist">
              <button className="tab" role="tab" aria-selected={homeTab === 'books'} onClick={() => setHomeTab('books')}>
                <Icon name="book" />
                <span className="tl">{tx('הספרים שלי')}</span>
              </button>
              <button className="tab" role="tab" aria-selected={homeTab === 'workshop'} title={tx('תרגילי כתיבה קצרים, בלי לפתוח ספר')} onClick={() => setHomeTab('workshop')}>
                <Icon name="workshop" />
                <span className="tl">{tx('סדנה')}</span>
              </button>
            </div>
          </>
        )}
        {book && (
          <>
            <span className="sep" />
            <div className="tabs" role="tablist">
              <button className="tab" role="tab" aria-selected={view === 'write' && !trMode} onClick={() => switchView('write')}>
                <Icon name="pen" />
                <span className="tl">{tx('כתיבה')}</span>
              </button>
              <button className="tab" role="tab" aria-selected={view === 'master'} title={tx('כל הפרקים ברצף')} onClick={() => switchView('master')}>
                <Icon name="master" />
                <span className="tl">{MASTER_LABEL}</span>
              </button>
              <button className="tab" role="tab" aria-selected={view === 'board'} title={tx('תכנון הספר: כרטיס לכל פרק, ציר הזמן של הסיפור ולוח השראה')} onClick={() => switchView('board')}>
                <Icon name="grid" />
                <span className="tl">{tx('תכנון')}</span>
              </button>
              <button className="tab" role="tab" aria-selected={view === 'map'} title={tx('מפות העולם של הספר: יבשה, מקומות ושמות')} onClick={() => switchView('map')}>
                <Icon name="map" />
                <span className="tl">{tx('מפות')}</span>
              </button>
              <button className="tab" role="tab" aria-selected={view === 'read'} disabled={empty} title={tx('מצב קריאה: הספר כמו ספר מודפס, עמוד מול עמוד, בלי כלי עריכה')} onClick={() => switchView('read')}>
                <Icon name="book" />
                <span className="tl">{tx('קריאה')}</span>
              </button>
            </div>
          </>
        )}
        <span className="grow" />
        {book && !empty && (
          <>
            <button className="searchbox" title={tx('חיפוש והחלפה בכל הספר (Ctrl+F, החלפה: Ctrl+H)')} aria-pressed={!!find} onClick={() => (find ? closeFind() : openFind(false))}>
              <Icon name="search" />
              <span>{tx('חיפוש')}<span className="lbl"> {tx('בכל הספר')}</span></span>
              <kbd>Ctrl+F</kbd>
            </button>
            <button className="ib" title={tx('מעבר מהיר לפרק, חלק או סימנייה (Ctrl+P)')} onClick={() => setQuick(true)}>
              <Icon name="jump" />
              <span className="lbl">{tx('מעבר מהיר')}</span>
            </button>
          </>
        )}
        {book && !empty && (
          <span className="export-wrap">
            <button className="ib" title={tx('ייצוא הספר כולו: PDF להדפסה, Word או ePub')} aria-expanded={exportMenu} disabled={!!exporting} onClick={(e) => (e.stopPropagation(), setExportMenu(!exportMenu))}>
              <Icon name="export" />
              <span className="lbl">{exporting ? tx('מייצא {0}…', exporting) : tx('ייצוא')}</span>
            </button>
            {exportMenu && (
              <div className="menu export-menu" role="menu" onClick={(e) => e.stopPropagation()}>
                <button role="menuitem" onClick={() => void exportBook('pdf')}>
                  <span>{tx('PDF להדפסה')}</span>
                  <small>{tx('עימוד ספר, כותרות רצות, מספרי עמודים')}</small>
                </button>
                <button role="menuitem" onClick={() => void exportBook('docx')}>
                  <span>{tx('קובץ Word אחד')}</span>
                  <small>{tx('כל הספר מאוחד ל־docx')}</small>
                </button>
                <button role="menuitem" onClick={() => void exportBook('epub')}>
                  <span>ePub</span>
                  <small>{tx('לקוראים אלקטרוניים')}</small>
                </button>
                <button role="menuitem" onClick={() => (setExportMenu(false), setDialog({ kind: 'phone' }))}>
                  <span>{tx('הספר בטלפון…')}</span>
                  <small>{book.phoneCopy.on ? tx('פועל: ePub/PDF שמתעדכן לבד בתיקייה') : tx('ePub/PDF שמתעדכן לבד בתיקייה בדרייב')}</small>
                </button>
                <div className="msep" />
                <button role="menuitem" onClick={() => (setExportMenu(false), setDialog({ kind: 'manuscript' }))}>
                  <span>{tx('כתב יד להוצאה…')}</span>
                  <small>{tx('Word בפורמט שהוצאות מבקשות: רווח כפול, מספרי עמודים')}</small>
                </button>
                {exportChapter && (
                  <button role="menuitem" onClick={() => void exportBeta(exportChapter)}>
                    <span>{tx('הפרק הזה לקורא בטא')}</span>
                    <small>{tx('PDF נוח עם מספרי שורות: {0}', exportChapter.title)}</small>
                  </button>
                )}
                <div className="msep" />
                <button role="menuitem" onClick={() => (setExportMenu(false), setDialog({ kind: 'matter' }))}>
                  <span>{tx('עמודי פתיחה וסיום…')}</span>
                  <small>{tx('שער, הקדשה, מוטו, תוכן עניינים, תודות')}</small>
                </button>
                <button role="menuitem" onClick={() => (setExportMenu(false), void switchView('read'))}>
                  <span>{tx('עימוד ותצוגה מקדימה')}</span>
                  <small>{tx('מצב קריאה, עמוד מול עמוד')}</small>
                </button>
              </div>
            )}
          </span>
        )}
        <button className="ib theme-btn" title={tx('{0} (Ctrl+Shift+ג)', themeLabel)} aria-label={themeLabel} onClick={toggleTheme}>
          <Icon name={theme === 'light' ? 'moon' : 'sun'} />
          <span className="lbl">{theme === 'light' ? tx('כהה') : tx('בהיר')}</span>
        </button>
        <button className="ib" title={tx('הגדרות: מראה, כתיבה, סנכרון בין מחשבים, גיבוי ועדכונים, Claude')} onClick={() => setDialog({ kind: 'settings' })}>
          <Icon name="gear" />
          <span className="lbl">{tx('הגדרות')}</span>
        </button>
      </div>

      {/* Round 21: the second bar holds the options of the screen on view (writing / the whole book) */}
      {book && !inBoard && !inMap && !inRead && (
        <FormatBar editor={editor} onBookmark={toggleBookmark} onNote={addNoteHere} fitKey={`${view}|${split?.panes.length ?? 0}|${empty}`}>
          {!empty && (
            <>
              <button
                className="ib minor"
                title={tx('מגירה: טקסט שנחתך או נמחק, ואפשר להחזיר אותו (Ctrl+Shift+M מעביר את הטקסט המסומן)')}
                aria-pressed={drawerOpen}
                onMouseDown={(e) => e.preventDefault()}
                onClick={toDrawer}
              >
                <Icon name="drawer" />
                <span className="lbl">{tx('מגירה')}</span>
              </button>
              <span className="sep" />
              <button
                className="ib"
                title={tx('התחלת תרגום: המקור (PDF, ePub או Word) וגוגל תרגום נפתחים בחלונות ליד הפרק. בספר בלי מקור, בוחרים קודם את הקובץ')}
                aria-pressed={inWrite && !!split?.panes.some((p) => p.content.kind === 'pdf')}
                onClick={() => void startTranslation()}
              >
                <Icon name="translate" />
                <span className="lbl">{tx('תרגום')}</span>
              </button>
              <button className="ib p2" title={tx('תכנון בחלון ליד הכתיבה: הכרטיסים בטור צר או ציר הזמן, הפרק שכותבים מודגש')} aria-pressed={inWrite && !!split?.panes.some((p) => p.content.kind === 'plan')} onClick={togglePlanPane}>
                <Icon name="cards" />
                <span className="lbl">{tx('תכנון בצד')}</span>
              </button>
              <button className="ib" title={tx('ביקורת כתיבה עם Claude: על קטע מסומן, על הפרק או על כל הספר')} aria-pressed={reviewOpen || (inWrite && !!split?.panes.some((p) => p.content.kind === 'review'))} onClick={toggleReview}>
                <Icon name="review" />
                <span className="lbl">{tx('ביקורת')}</span>
              </button>
              <button className="ib p2" title={tx('Claude מכיר את הספר: ספר המשכיות שמתריע על סתירות, ושאלות על הספר')} aria-pressed={inWrite && !!split?.panes.some((p) => p.content.kind === 'knows')} onClick={toggleKnows}>
                <Icon name="spark" />
                <span className="lbl">{tx('Claude מכיר')}</span>
              </button>
              <button className="ib p3" title={tx('הגהה מכנית, בלי Claude: רווחים כפולים, פיסוק, מירכאות, מילים כפולות')} aria-pressed={inWrite && !!split?.panes.some((p) => p.content.kind === 'proof')} onClick={toggleProof}>
                <Icon name="check" />
                <span className="lbl">{tx('הגהה')}</span>
              </button>
              {inWrite && (
                <>
                  <span className="sep" />
                  <button
                    className="ib minor"
                    title={split!.panes.length >= MAX_PANES ? tx('אפשר עד שלושה חלונות') : tx('עוד חלון לצד החלון הפעיל (Ctrl+Shift+N)')}
                    disabled={split!.panes.length >= MAX_PANES}
                    onClick={addPaneNow}
                  >
                    <Icon name="pane-plus" />
                    <span className="lbl">{tx('חלון נוסף')}</span>
                  </button>
                  <button className="ib minor" title={tx('מצב כתיבה ממוקדת: רק הטקסט, על כל המסך (F11 או Ctrl+Shift+כ)')} onClick={toggleFocus}>
                    <Icon name="focus" />
                    <span className="lbl">{tx('כתיבה ממוקדת')}</span>
                  </button>
                </>
              )}
            </>
          )}
        </FormatBar>
      )}

      <BgContext.Provider value={bgActions}>
      <div className="body">
        {!book && homeTab === 'workshop' && <Workshop show={show} openId={exerciseId} onOpen={setExerciseId} />}
        {!book && homeTab === 'books' && (
          <Home
            books={books}
            onOpen={openBook}
            onNew={() => setDialog({ kind: 'newBook' })}
            onOpenFolder={openFolder}
            onImport={() => setDialog({ kind: 'import', into: false })}
            onForget={(p) => api.forgetBook(p).then(refreshLibrary)}
            onRename={(p, t) =>
              void api.renameBook(p, t, true).then((r) => {
                if (!r.ok || !r.value) return show(r.error ?? tx('לא הצלחתי לשנות את השם'), true)
                const np = r.value.book.path
                if (np !== p) for (const rec of [savedLayouts.current, savedTr.current, lastChapter.current]) if (p in rec) (rec as Record<string, unknown>)[np] = (rec as Record<string, unknown>)[p]
                show(r.value.notice ?? tx('שם הספר שונה ל"{0}"', r.value.book.title), !!r.value.notice)
                refreshLibrary()
              })
            }
            onArchive={(p, a) => void api.archiveBook(p, a).then(() => (refreshLibrary(), show(a ? tx('הספר הועבר לארכיון שבתחתית הספרייה') : tx('הספר חזר למדף'))))}
            onRelocate={(p) =>
              void api.relocateBook(p).then((r) => {
                if (!r.ok) return show(r.error ?? tx('לא הצלחתי לבחור את התיקייה'), true)
                if (!r.value) return
                void reloadBookState()
                show(tx('הספר נמצא. המקום החדש נשמר למחשב הזה בלבד'))
              })
            }
          />
        )}
        {inBoard && planMode === 'timeline' && <Timeline bar={<PlanSwitch mode={planMode} onMode={setPlanMode} onBeside={planBeside} />} onOpenChapter={openChapter} />}
        {inBoard && planMode === 'inspiration' && <Inspiration bar={<PlanSwitch mode={planMode} onMode={setPlanMode} onBeside={planBeside} />} onOpenChapter={openChapter} />}
        {inBoard && planMode === 'lines' && <PlotGrid bar={<PlanSwitch mode={planMode} onMode={setPlanMode} onBeside={planBeside} />} />}
        {inBoard && planMode === 'appear' && <AppearanceMap bar={<PlanSwitch mode={planMode} onMode={setPlanMode} onBeside={planBeside} />} />}
        {inBoard && planMode === 'pace' && <PaceView bar={<PlanSwitch mode={planMode} onMode={setPlanMode} onBeside={planBeside} />} />}
        {inBoard && planMode === 'relations' && <RelationsView bar={<PlanSwitch mode={planMode} onMode={setPlanMode} onBeside={planBeside} />} focus={relFocus} />}
        {inBoard && planMode === 'setups' && <SetupsView bar={<PlanSwitch mode={planMode} onMode={setPlanMode} onBeside={planBeside} />} />}
        {inBoard && (planMode === 'cards' || planMode === 'table') && (
          <PlanArea
            key={book!.path}
            mode={planMode}
            modeSwitch={<PlanSwitch mode={planMode} onMode={setPlanMode} onBeside={planBeside} />}
            book={book!}
            onBook={(b) => setBook((cur) => (cur && cur.path === b.path ? b : cur))}
            show={show}
            flushAll={flushAll}
            onOpen={openChapter}
            onMeta={updateMeta}
            onOutline={saveOutline}
            onAdd={(partId) => addChapter(partId)}
            onContextMenu={(chapter, x, y) => setMenu({ chapter, x, y })}
            onPartMenu={(part, x, y) => setMenu({ part, x, y })}
            onWords={setWords}
            renamingId={renamingId}
            onRename={renameChapter}
            onStartRename={setRenamingId}
            onChapterFromIdea={(id) => {
              setActiveId(id)
              void api.setLastChapter(book!.path, id)
            }}
          />
        )}
        {inMap && <MapView key={book!.path} />}
        {inRead && (
          <ReadingView
            key={book!.path}
            book={book!}
            startId={activeId}
            onPublish={(p) => void savePublish(p)}
            onEditMatter={() => setDialog({ kind: 'matter' })}
            onExport={(f) => void exportBook(f)}
            onOpenChapter={openChapter}
            onError={(m) => show(m, true)}
          />
        )}
        {book && !inBoard && !inMap && !inRead && (
          <>
            <Binder
              book={book}
              activeId={inWrite ? (writeChapter?.id ?? null) : activeId}
              masterActive={inMaster || (multi && writeMaster)}
              onMaster={() => (multi ? updateSplit(setPaneContent(split!, split!.panes.indexOf(focusedPane!), { kind: 'master' })) : switchView('master'))}
              renamingId={renamingId}
              onSelect={selectChapter}
              onAdd={() => addChapter()}
              onAddPart={addPart}
              onImport={() => void flushAll().then(() => setDialog({ kind: 'import', into: true }))}
              onRename={renameChapter}
              onStartRename={setRenamingId}
              onOutline={saveOutline}
              onContextMenu={(chapter, x, y) => setMenu({ chapter, x, y })}
              onPartMenu={(part, x, y) => setMenu({ part, x, y })}
              scenes={inWrite ? scenes : null}
              onScene={goToScene}
              bookmarks={<BookmarkList book={book} list={bookmarks} onGo={(b) => void goTo(b.chapterId, { pos: b.pos, before: b.before, after: b.after }, b.id)} onRemove={(b) => removeBookmark(b.id)} />}
              openMaterialIds={inWrite ? split!.panes.flatMap((p) => (p.content.kind === 'material' ? [p.content.id] : [])) : []}
              glossaryOpen={inWrite && split!.panes.some((p) => p.content.kind === 'glossary')}
              onOpenMaterial={(id) => void openBeside({ kind: 'material', id })}
              onNewMaterial={(k, t) => void newMaterial(k, t)}
              onOpenRelations={() => void openRelations()}
              relationsOpen={inBoard && planMode === 'relations'}
              onOpenGlossary={() => void openBeside({ kind: 'glossary' })}
              onMaterialMenu={(material, x, y) => setMenu({ material, x, y })}
              onRenameBook={(t) => void renameBook(t)}
              onMatter={(pageId) => setDialog({ kind: 'matter', pageId })}
            />
            <SideResizer cssVar="--binder-w" storageKey="hakirchia.binderWidth" min={180} max={520} side="start" label={tx('גבול סרגל הפרקים, גרירה משנה את הרוחב')} />
            {inMaster ? (
              <MasterView
                key={book.path}
                book={book}
                onEditor={setEditor}
                onRelease={(e) => setEditor((cur) => (cur === e ? null : cur))}
                onFocusChapter={setMasterFocusId}
                onOpenChapter={openChapter}
                onWords={setWords}
                onSaveState={setSaveState}
                onError={(m) => show(m, true)}
              />
            ) : inWrite && !empty ? (
              <SplitView
                book={book}
                layout={split!}
                focusKey={focusedPane!.key}
                renamingId={renamingId}
                onLayout={updateSplit}
                only={focusOn ? focusedPane!.key : null}
                infoKey={multi && !focusOn ? infoKey : null}
                onInfo={setInfoKey}
                renderInfo={(ch) => <Inspector book={book} chapter={ch} onMeta={updateMeta} onShowFile={() => api.showFile(chapterPath(ch))} drafts={draftsCtx} focusNote={focusNote} />}
                onFocusPane={(k) => k !== focusKey && focusPane(k)}
                onEditor={setEditor}
                onRelease={(e) => setEditor((cur) => (cur === e ? null : cur))}
                onRename={renameChapter}
                onMasterFocus={setMasterFocusId}
                onOpenFromMaster={openChapter}
                onWords={setWords}
                onSaveState={setSaveState}
                onError={(m) => show(m, true)}
                activeChapterId={activeId}
                onBook={setBook}
                onNotice={(m) => show(m)}
                onNeedTranslatePane={needTranslatePane}
                renderPlan={() => (
                  <PlanPane activeId={activeId} onOpenChapter={openFromPlan} onOutline={saveOutline} onMeta={updateMeta} onContextMenu={(chapter, x, y) => setMenu({ chapter, x, y })} onOpenInPlan={openInPlan} />
                )}
                renderKnows={(onClose) => <KnowsPanel book={book} onBook={setBook} goTo={(id, t) => void goTo(id, t)} openPage={(id) => void openBeside({ kind: 'material', id })} show={show} onClose={onClose} />}
                renderProof={(ch) => <ProofPane book={book} chapter={ch} onBook={setBook} goTo={(id, t) => void goTo(id, t)} show={show} />}
                renderReview={(onClose) => (
                  <ReviewPanel key={book.path} target={{ mode: 'book', book, chapter: reviewChapter, editor, goTo: (id, t) => void goTo(id, t) }} onClose={onClose} show={show} />
                )}
              />
            ) : (
              <main className="desk">
                <article className="paper">
                  <div className="paper-state">
                    {tx('אין עדיין פרקים בספר הזה.')}
                    <button className="btn" onClick={() => addChapter()}>
                      {tx('פרק חדש')}
                    </button>
                  </div>
                </article>
              </main>
            )}
            {stopCard && stopChapter && inWrite && <StopCard sp={stopCard} chapterTitle={stopChapter.title} onClose={() => setStopCard(null)} />}
            {inspected && !multi && !find && !drawerOpen && !reviewOpen && (
              <Inspector book={book} chapter={inspected} onMeta={updateMeta} onShowFile={() => api.showFile(chapterPath(inspected))} drafts={draftsCtx} focusNote={focusNote} />
            )}
          </>
        )}
        {book && reviewOpen && inMaster && !find && !focusOn && <SideResizer cssVar="--side-w" storageKey="hakirchia.sideWidth" min={260} max={720} side="end" label={tx('גבול החלונית, גרירה משנה את הרוחב')} />}
        {book && reviewOpen && inMaster && !find && !focusOn && (
          <ReviewPanel
            key={book.path}
            target={{ mode: 'book', book, chapter: inspected ?? null, editor, goTo: (id, t) => void goTo(id, t) }}
            onClose={() => setReviewOpen(false)}
            show={show}
          />
        )}
        {book && drawerOpen && !find && !focusOn && !inBoard && !inMap && !inRead && <SideResizer cssVar="--side-w" storageKey="hakirchia.sideWidth" min={260} max={720} side="end" label={tx('גבול החלונית, גרירה משנה את הרוחב')} />}
        {book && drawerOpen && !find && !focusOn && !inBoard && !inMap && !inRead && <DrawerPanel book={book} editor={editor} onClose={() => setDrawerOpen(false)} show={show} />}
        {book && find && !focusOn && !inRead && <SideResizer cssVar="--side-w" storageKey="hakirchia.sideWidth" min={260} max={720} side="end" label={tx('גבול החלונית, גרירה משנה את הרוחב')} />}
        {book && find && !focusOn && !inRead && (
          <SearchPanel
            key={book.path}
            book={book}
            replace={find.replace}
            seed={find.seed}
            currentId={inWrite ? (writeChapter?.id ?? null) : inMaster || writeMaster ? (masterFocusId ?? null) : null}
            onGo={(id, t) => void goTo(id, t)}
            onClose={closeFind}
            onChanged={() => void refreshWords(book.path)}
            onError={(m) => show(m, true)}
          />
        )}
      </div>
      </BgContext.Provider>

      <div className="statusbar">
        {book && !inBoard && !inMap && !inRead && !empty && (
          <span className={`saved ${saveState}`}>
            <i />
            <span>{SAVE_LABEL[saveState]}</span>
          </span>
        )}
        {book && !empty && <BackupStatus bookPath={book.path} tick={backupTick} onOpen={() => setDialog({ kind: 'backups' })} />}
        {book && !empty && <TodayWords log={writingLog} onOpen={() => setDialog({ kind: 'writingDays' })} />}
        <SoundsButton open={soundsOpen} onClick={() => setSoundsOpen((o) => !o)} />
        {(inMaster || writeMaster) && !empty ? (
          masterFocus ? (
            <span>
              {tx('עורך את')} <span className="fname">{masterFocus.file}</span>
            </span>
          ) : (
            <span>
              {tx('{0} · {1} קבצים מקושרים', MASTER_LABEL, book!.chapters.length)}
            </span>
          )
        ) : inBoard ? (
          <span>
            {planMode === 'cards'
              ? tx('תכנון · לחיצה כפולה על כרטיס פותחת את הפרק, לחיצה על השם משנה אותו')
              : planMode === 'table'
                ? tx('טבלה · כותבים ישר בתאים. לחיצה על כותרת ממיינת, העיפרון פותח את הפרק')
                : planMode === 'timeline'
                ? tx('ציר זמן · אירועי הסיפור לפי סדר הזמן. גרירת הנקודה משנה את המקום')
                : planMode === 'lines'
                ? tx('קווי עלילה · לחיצה על משבצת כותבת בה, Enter שומר, Esc מבטל')
                : planMode === 'appear'
                ? tx('הופעות · נספר לבד מהטקסט. לחיצה על משבצת קופצת להופעה הראשונה בפרק')
                : planMode === 'pace'
                ? tx('קצב · אורך כל פרק במילים. סטטיסטיקה בלבד')
                : planMode === 'relations'
                ? tx('מפת קשרים · גוררים מהעיגול הקטן שליד דמות אל דמות אחרת כדי לקשר ביניהן. לחיצה כפולה פותחת את הדף')
                : planMode === 'setups'
                ? tx('רמזים · מסמנים מילים בפרק ולוחצים לחיצה ימנית כדי לשתול רמז או לסמן את התשלום שלו')
                : tx('לוח השראה · אפשר לגרור לכאן תמונות מהמחשב')}
          </span>
        ) : inMap ? (
          <span>{tx('מפות · נשמרות לבד בתיקייה "מפות" של הספר. Ctrl+Z מבטל, רווח+גרירה מזיז את המפה')}</span>
        ) : inRead ? (
          <span>{tx('מצב קריאה · חיצים או גלגלת להפוך דף · לחיצה כפולה על הטקסט פותחת את הפרק לכתיבה')}</span>
        ) : (
          writeChapter && <span className="fname">{writeChapter.file}</span>
        )}
        <span className="grow" />
        {selWords > 0 && <span className="wc sel">{tx('{0} מילים מסומנות', selWords.toLocaleString(intlLocale()))}</span>}
        {writeChapter && <span className="wc">{tx('{0} מילים בפרק', words.toLocaleString(intlLocale()))}</span>}
        {inBoard && !empty && (planMode === 'cards' || planMode === 'table') && <span className="wc">{tx('{0} מילים בספר', words.toLocaleString(intlLocale()))}</span>}
        {book && !inBoard && !empty && (
          <span className="wc" title={tx('סטטיסטיקה בלבד')}>
            {tx('{0} מילים בספר', totalWords.toLocaleString(intlLocale()))}
          </span>
        )}
        {bookTr && (
          <span className="wc" title={tx('בפרקים שיש להם מקור: {0} מתוך {1} פסקאות של המקור כבר מתורגמות (נתון בלבד)', bookTr.done, bookTr.total)}>
            {tx('תורגם {0}% מהספר', bookTr.percent)}
          </span>
        )}
        {book && (
          <span>
            {tx('{0} פרקים', book.chapters.length)}
            {parts(book.outline).length > 0 && tx(' · {0} חלקים', parts(book.outline).length)}
          </span>
        )}
        <span className="zoom" role="group" aria-label={tx('גודל התצוגה')}>
          <button className="ib icon" title={tx('הקטנה (Ctrl+מינוס)')} aria-label={tx('הקטנת התצוגה')} disabled={zoom <= ZOOMS[0]} onClick={() => stepZoom(-1)}>
            <Icon name="minus" />
          </button>
          <button className="ib zval" title={tx('חזרה ל-100% (Ctrl+0)')} onClick={() => setZoom(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button className="ib icon" title={tx('הגדלה (Ctrl+פלוס)')} aria-label={tx('הגדלת התצוגה')} disabled={zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => stepZoom(1)}>
            <Icon name="plus" />
          </button>
        </span>
      </div>

      {focusOn && <FocusBar chapterWords={writeChapter ? words : null} bookWords={totalWords} theme={theme} onTheme={toggleTheme} onExit={exitFocus} onSounds={() => setSoundsOpen((o) => !o)} />}
      <SoundsPanel open={soundsOpen} focus={focusOn} onClose={() => setSoundsOpen(false)} />
      {niqqudOpen && editor && !editor.isDestroyed && <NiqqudAtCursor editor={editor} onClose={() => setNiqqudOpen(false)} />}
      <SynonymsHost />
      {compare && <CompareDialog req={compare} onClose={() => setCompare(null)} />}
      {quick && book && <QuickOpen entries={quickEntries()} onClose={() => setQuick(false)} />}
      {namer && editor && !editor.isDestroyed && <BookmarkNamer editor={editor} bookmark={namer} onClose={() => setNamer(null)} />}
      {stopAsk && (
        <StopDialog
          previous={book?.stopPoint}
          closingApp={stopAsk.closingApp}
          onDone={(note) => {
            stopNoteRef.current = note
            stopAsk.resolve(true)
          }}
          onCancel={() => stopAsk.resolve(false)}
        />
      )}

      {menu && 'chapter' in menu && book && (
        <div className="menu" role="menu" style={{ top: Math.min(menu.y, window.innerHeight - 320), left: Math.max(8, menu.x - 200) }} onClick={(e) => e.stopPropagation()}>
          <button role="menuitem" onClick={() => (setRenamingId(menu.chapter.id), setMenu(null))}>
            <Icon name="rename" />
            {tx('שינוי שם')}
          </button>
          <button role="menuitem" onClick={() => (api.showFile(chapterPath(menu.chapter)), setMenu(null))}>
            <Icon name="folder" />
            {tx('הצגה בתיקייה')}
          </button>
          <div className="msep" />
          {/* feature 57: right-click > status > the list of statuses */}
          <div className={`msub${menu.x < 420 ? ' to-right' : ''}`}>
            <button role="menuitem" aria-haspopup="menu" title={tx('שינוי הסטטוס של הפרק')}>
              <i className={`dot st-${menu.chapter.status}`} />
              {tx('סטטוס: {0}', STATUS_LABELS[menu.chapter.status])}
              <span className="grow" />
              <Icon name="chev" size={12} />
            </button>
            <div className="submenu" role="menu" aria-label={tx('סטטוס')}>
              {(Object.keys(STATUS_LABELS) as ChapterStatus[]).map((s) => (
                <button key={s} role="menuitemradio" aria-checked={s === menu.chapter.status} onClick={() => (s !== menu.chapter.status && void updateMeta(menu.chapter.id, { status: s }), setMenu(null))}>
                  <i className={`dot st-${s}`} />
                  {STATUS_LABELS[s]}
                </button>
              ))}
            </div>
          </div>
          <LabelsSubmenu
            book={book}
            chapter={menu.chapter}
            toRight={menu.x < 420}
            onToggle={(labelId) => void toggleLabel(menu.chapter, labelId)}
            onManage={() => (setMenu(null), setDialog({ kind: 'labels' }))}
          />
          <div className="msep" />
          <button
            role="menuitemcheckbox"
            aria-checked={!!menu.chapter.noExport}
            title={tx('הפרק נשאר בעץ ובמאסטר, אבל לא נכנס למצב קריאה ולשום ייצוא (PDF, Word, ePub, כתב יד)')}
            onClick={() => (void updateMeta(menu.chapter.id, { noExport: !menu.chapter.noExport }), setMenu(null))}
          >
            <Icon name="export" />
            {menu.chapter.noExport ? tx('להחזיר לספר המיוצא') : tx('לא בייצוא')}
          </button>
          <button role="menuitem" disabled={!!exporting} title={tx('PDF נוח לקריאה, עם מספר לכל שורה, כדי שהקורא יוכל להפנות למקום מדויק')} onClick={() => (void exportBeta(menu.chapter), setMenu(null))}>
            <Icon name="pdf" />
            {tx('ייצוא לקורא בטא (PDF)')}
          </button>
          <div className="msep" />
          <button role="menuitem" title={tx('חלק חדש שמתחיל בפרק הזה וכולל את הפרקים שאחריו')} onClick={() => (partFromChapter(menu.chapter), setMenu(null))}>
            <Icon name="part-plus" />
            {tx('חלק חדש מהפרק הזה')}
          </button>
          {parts(book.outline).length > 0 && (
            <>
              <div className="mlabel">{tx('העברה לחלק')}</div>
              {parts(book.outline).map((p) => {
                const here = p.children.includes(menu.chapter.id)
                return (
                  <button key={p.id} role="menuitemradio" aria-checked={here} disabled={here} onClick={() => (moveToPart(menu.chapter, p.id), setMenu(null))}>
                    <Icon name="part" />
                    {p.title}
                  </button>
                )
              })}
              {partOf(book.outline, menu.chapter.id) && (
                <button role="menuitem" onClick={() => (moveToPart(menu.chapter, null), setMenu(null))}>
                  <Icon name="file" />
                  {tx('הוצאה מהחלק')}
                </button>
              )}
            </>
          )}
          <div className="msep" />
          <button role="menuitem" className="danger" onClick={() => (setDialog({ kind: 'delete', chapter: menu.chapter }), setMenu(null))}>
            <Icon name="trash" />
            {tx('מחיקת הפרק')}
          </button>
        </div>
      )}
      {menu && 'material' in menu && (
        <div className="menu" role="menu" style={{ top: Math.min(menu.y, window.innerHeight - 200), left: Math.max(8, menu.x - 200) }} onClick={(e) => e.stopPropagation()}>
          <button role="menuitem" onClick={() => (void openBeside({ kind: 'material', id: menu.material.id }), setMenu(null))}>
            <Icon name={materialIcon(menu.material)} />
            {tx('פתיחה')}
          </button>
          <button role="menuitem" onClick={() => (book && void api.showMaterialFile(book.path, menu.material.id), setMenu(null))}>
            <Icon name="folder" />
            {tx('הצגה בתיקייה')}
          </button>
          <div className="msep" />
          <button role="menuitem" className="danger" onClick={() => (setDialog({ kind: 'deleteMaterial', material: menu.material }), setMenu(null))}>
            <Icon name="trash" />
            {tx('מחיקת הדף')}
          </button>
        </div>
      )}
      {menu && 'part' in menu && (
        <div className="menu" role="menu" style={{ top: menu.y, left: Math.max(8, menu.x - 200) }} onClick={(e) => e.stopPropagation()}>
          <button role="menuitem" onClick={() => (setRenamingId(menu.part.id), setMenu(null))}>
            <Icon name="rename" />
            {tx('שינוי שם החלק')}
          </button>
          <button role="menuitem" onClick={() => (void addChapter(menu.part.id), setMenu(null))}>
            <Icon name="plus" />
            {tx('פרק חדש בחלק הזה')}
          </button>
          <div className="msep" />
          <button role="menuitem" className="danger" onClick={() => (setDialog({ kind: 'deletePart', part: menu.part }), setMenu(null))}>
            <Icon name="trash" />
            {tx('הסרת החלק')}
          </button>
        </div>
      )}

      {dialog?.kind === 'titleStyle' && book && (
        <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && setDialog(null)}>
          <div className="dialog title-style" role="dialog" aria-label={tx('כותרות הפרקים')} onKeyDown={(e) => e.key === 'Escape' && setDialog(null)}>
            <h2>{tx('כותרות הפרקים')}</h2>
            <p>{tx('חל על כל הפרקים: בעורך, במצב קריאה ובכל ייצוא. את שאר חלקי הספר מעצבים בדף "עימוד" שבמצב קריאה.')}</p>
            <ElementStyleFields el="chapterTitle" layout={book.publish.layout} onChange={(patch) => void savePublish({ ...book.publish, layout: { ...book.publish.layout, ...patch } })} />
            <div className="actions">
              <button className="btn" onClick={() => setDialog(null)}>
                {tx('סגירה')}
              </button>
            </div>
          </div>
        </div>
      )}
      {dialog?.kind === 'paraStyles' && book && (
        <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && setDialog(null)}>
          <div className="dialog title-style" role="dialog" aria-label={tx('סגנונות הפסקה')} onKeyDown={(e) => e.key === 'Escape' && setDialog(null)}>
            <h2>{tx('סגנונות הפסקה')}</h2>
            <p>{tx('איך נראים מכתב, שיר, ציטוט, שלט וכותרות בתוך הפרק. חל על כל הספר: בעורך, במצב קריאה ובכל ייצוא.')}</p>
            <ElementsSection keys={TEXT_KEYS} initial={dialog.el} layout={book.publish.layout} onChange={(patch) => void savePublish({ ...book.publish, layout: { ...book.publish.layout, ...patch } })} />
            <div className="actions">
              <button className="btn" onClick={() => setDialog(null)}>
                {tx('סגירה')}
              </button>
            </div>
          </div>
        </div>
      )}
      {dialog?.kind === 'writingDays' && book && <WritingDaysDialog bookPath={book.path} bookTitle={book.title} onClose={() => (setDialog(null), setLogTick((t) => t + 1))} />}
      {dialog?.kind === 'labels' && book && <LabelsDialog book={book} onSave={saveLabels} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'phone' && book && <PhoneCopyDialog book={book} onBook={(b) => setBook((cur) => (cur && cur.path === b.path ? { ...cur, phoneCopy: b.phoneCopy } : cur))} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'manuscript' && book && <ManuscriptDialog book={book} onCancel={() => setDialog(null)} onExport={(p) => void exportManuscript(p)} />}
      {dialog?.kind === 'matter' && book && (
        <MatterDialog
          book={book}
          startId={dialog.pageId}
          onSave={(p) => (publishSaving.current = savePublish(p))}
          onRenameBook={(t) => void publishSaving.current.then(() => renameBook(t))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'settings' && <WritingSettings onClose={() => setDialog(null)} />}
      {dialog?.kind === 'newBook' && <NewBookDialog onCancel={() => setDialog(null)} onCreate={createBook} />}
      {dialog?.kind === 'import' && <ImportDialog into={dialog.into ? book : null} onCancel={() => setDialog(null)} onDone={imported} />}
      {dialog?.kind === 'backups' && book && (
        <BackupDialog
          book={book}
          show={show}
          onBook={(b) => setBook(b)}
          onClose={() => {
            setDialog(null)
            setBackupTick((t) => t + 1)
          }}
        />
      )}
      {recovery && <RecoveryDialog items={recovery} show={show} onClose={() => (setRecovery(null), void refreshLibrary())} />}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title={tx('למחוק את "{0}"?', dialog.chapter.title)}
          text={tx('קובץ הפרק יעבור לסל המחזור של Windows, ואפשר יהיה לשחזר אותו משם. שאר הפרקים יקבלו מספור חדש.')}
          confirmLabel={tx('מחיקה')}
          onCancel={() => setDialog(null)}
          onConfirm={() => deleteChapter(dialog.chapter)}
        />
      )}

      {dialog?.kind === 'deleteMaterial' && (
        <ConfirmDialog
          title={tx('למחוק את "{0}"?', dialog.material.name)}
          text={tx('קובץ ה-Word של ה{0} יעבור לסל המחזור של Windows. התמונות שלו יישארו בלוח ההשראה, בלי שיוך.', KIND_ONE[dialog.material.kind])}
          confirmLabel={tx('מחיקה')}
          onCancel={() => setDialog(null)}
          onConfirm={() => void deleteMaterial(dialog.material)}
        />
      )}
      {dialog?.kind === 'payoff' && book && (
        <PayoffDialog book={book} place={dialog.place} onPick={(id) => void pickPayoff(dialog.place, id)} onNew={() => void pickPayoff(dialog.place, null)} onCancel={() => setDialog(null)} />
      )}
      {dialog?.kind === 'deletePart' && (
        <ConfirmDialog
          title={tx('להסיר את החלק "{0}"?', dialog.part.title)}
          text={
            dialog.part.children.length
              ? tx('רק החלוקה תוסר. {0} בספר, באותו מקום ובאותו סדר. שום קובץ לא נמחק.', dialog.part.children.length === 1 ? tx('הפרק שבחלק נשאר') : tx('{0} הפרקים שבחלק נשארים', dialog.part.children.length))
              : tx('החלק ריק, ושום קובץ לא נמחק.')
          }
          confirmLabel={tx('הסרה')}
          onCancel={() => setDialog(null)}
          onConfirm={() => removePart(dialog.part)}
        />
      )}

      <ApiOnceDialog />
      <UpdateBanner />
      {toast && (
        <div className={`toast${toast.error ? ' error' : ''}`} role="status" onClick={() => setToast(null)}>
          {toast.text}
        </div>
      )}
    </div>
  )
}

