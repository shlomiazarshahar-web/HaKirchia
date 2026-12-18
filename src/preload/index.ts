import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import type { PaneLayout } from '../shared/panes'
import type { WordComment } from '../shared/comments'
import type { AltDraft, Book, CtxMenu, DesktopState, Bookmark, ChapterStatus, DrawerItem, PrivateNote, Version, CustomFont, FocusSettings, LoadedChapter, OpResult, OutlineNode, PMNode, RecentBook, Settings, SoundSettings, SpellStatus, Theme } from '../shared/types'
import type { TypographySettings } from '../shared/hebrew'
import type { StopPoint } from '../shared/stoppoint'
import type { ChapterSource, SplitItem } from '../shared/translation'
import type { PublishSettings } from '../shared/publish'
import type { NakdanToken, SynonymSense } from '../shared/wordtools'
import type { AiSettings, ChatTurn, ClaudeCodeState, Engine, Exercise, ExercisePrompt, Finding, Review, ReviewRequest, Usage, Workshop } from '../shared/review'
import type { UpdateState } from '../shared/update'
import type { SyncStatus } from '../shared/appstate'
import type { ChapterLabel } from '../shared/labels'
import type { Idea, TableColumn } from '../shared/plan'
import type { QuickNoteBook } from '../shared/quicknote'
import type { PhoneCopy, PhoneStatus } from '../shared/phonecopy'
import type { PlotLine, PlotNotes, Setup } from '../shared/overview'
import type { DropTarget } from '../shared/outline'
import type { WritingLog } from '../shared/writinglog'
import type { RecoveryEntry, RecoveryItem } from '../shared/recovery'
import type { BackupChapter, BackupInfo, BackupSettings } from '../shared/backup'
import type { MapData, MapInfo } from '../shared/maps'
import type { MapCheckRequest } from '../shared/mapcheck'
import type { AskRequest, Continuity, FieldsRequest, ReadRequest } from '../shared/continuity'
import type { GlossaryEntry, InspirationGroup, InspirationImage, Material, MaterialKind, Relation, TimelineEvent, WorldTemplate } from '../shared/background'

type BookAnd<T> = OpResult<{ book: Book; value: T }>

const api = {
  platform: process.platform,
  /** Feature 39: the interface language, known before the page loads */
  locale: ipcRenderer.sendSync('app:locale') as 'he' | 'en' | 'ru',
  setLanguage: (language: 'he' | 'en' | 'ru'): Promise<void> => ipcRenderer.invoke('settings:language', language),
  getSettings: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
  setTheme: (t: Theme): Promise<boolean> => ipcRenderer.invoke('settings:theme', t),
  setLastChapter: (bookPath: string, id: string): Promise<void> => ipcRenderer.invoke('settings:lastChapter', bookPath, id),
  setSplitLayout: (bookPath: string, layout: PaneLayout): Promise<void> => ipcRenderer.invoke('settings:splitLayout', bookPath, layout),
  setTranslateLayout: (bookPath: string, layout: PaneLayout): Promise<void> => ipcRenderer.invoke('settings:translateLayout', bookPath, layout),
  /** PDF files in the book's "מקור" folder (feature 12) */
  listSourcePdfs: (bookPath: string): Promise<string[]> => ipcRenderer.invoke('source:list', bookPath),
  /** Asks for a PDF and copies it into the book's "מקור" folder. value is its name there, or null when cancelled. */
  addSourcePdf: (bookPath: string): Promise<OpResult<string | null>> => ipcRenderer.invoke('source:add', bookPath),
  readSourcePdf: (bookPath: string, name: string): Promise<OpResult<Uint8Array>> => ipcRenderer.invoke('source:read', bookPath, name),
  /** Links a chapter to its original and its range in it, or unlinks it (null) */
  setSource: (bookPath: string, chapterId: string, src: ChapterSource | null): Promise<OpResult<Book>> => ipcRenderer.invoke('source:set', bookPath, chapterId, src),
  /** One chapter file per chapter of the original, each linked to its range, with its scene breaks ready */
  splitBySource: (bookPath: string, pdf: string, items: SplitItem[], reuseId?: string): Promise<OpResult<Book>> => ipcRenderer.invoke('source:split', bookPath, pdf, items, reuseId),
  // Background materials round (features 11, 20, 21, 34, 37)
  createMaterial: (bookPath: string, kind: MaterialKind, name?: string, template?: WorldTemplate): Promise<BookAnd<Material>> => ipcRenderer.invoke('material:create', bookPath, kind, name, template),
  /** value: a notice when the Word file could not be renamed */
  updateMaterial: (bookPath: string, id: string, patch: Partial<Material>): Promise<BookAnd<string | undefined>> => ipcRenderer.invoke('material:update', bookPath, id, patch),
  deleteMaterial: (bookPath: string, id: string): Promise<BookAnd<void>> => ipcRenderer.invoke('material:delete', bookPath, id),
  loadMaterial: (bookPath: string, id: string): Promise<OpResult<LoadedChapter>> => ipcRenderer.invoke('material:load', bookPath, id),
  saveMaterial: (bookPath: string, id: string, doc: PMNode): Promise<OpResult<void>> => ipcRenderer.invoke('material:save', bookPath, id, doc),
  /** Without paths, asks which files. value is null when cancelled. */
  attachFiles: (bookPath: string, id: string, paths?: string[]): Promise<OpResult<{ book: Book; value: void } | null>> => ipcRenderer.invoke('material:attach', bookPath, id, paths),
  detachFile: (bookPath: string, id: string, name: string): Promise<BookAnd<void>> => ipcRenderer.invoke('material:detach', bookPath, id, name),
  openAttachment: (bookPath: string, name: string): Promise<OpResult<string>> => ipcRenderer.invoke('material:openFile', bookPath, name),
  showMaterialFile: (bookPath: string, id: string): Promise<OpResult<void>> => ipcRenderer.invoke('material:showFile', bookPath, id),
  setGlossary: (bookPath: string, list: GlossaryEntry[]): Promise<BookAnd<void>> => ipcRenderer.invoke('glossary:set', bookPath, list),
  setTimeline: (bookPath: string, list: TimelineEvent[]): Promise<BookAnd<void>> => ipcRenderer.invoke('timeline:set', bookPath, list),
  setRelations: (bookPath: string, list?: Relation[], pos?: Record<string, { x: number; y: number }>): Promise<BookAnd<void>> => ipcRenderer.invoke('relations:set', bookPath, list, pos),
  /** Without paths, asks which images. value is null when cancelled. */
  addImages: (bookPath: string, link: { chapterId?: string; materialId?: string }, paths?: string[]): Promise<OpResult<{ book: Book; value: InspirationImage[] } | null>> =>
    ipcRenderer.invoke('images:add', bookPath, link, paths),
  setImages: (bookPath: string, list: InspirationImage[], groups?: InspirationGroup[]): Promise<BookAnd<void>> => ipcRenderer.invoke('images:set', bookPath, list, groups),
  /** An image pasted from the clipboard (its bytes), placed at `at` on the canvas */
  addImageData: (bookPath: string, bytes: Uint8Array, ext: string, link: { chapterId?: string; materialId?: string }, at?: { x: number; y: number }): Promise<BookAnd<InspirationImage>> =>
    ipcRenderer.invoke('images:addData', bookPath, bytes, ext, link, at),
  readImage: (bookPath: string, file: string): Promise<OpResult<Uint8Array>> => ipcRenderer.invoke('images:read', bookPath, file),
  /** Feature 23: the book's maps */
  listMaps: (bookPath: string): Promise<OpResult<MapInfo[]>> => ipcRenderer.invoke('maps:list', bookPath),
  loadMap: (bookPath: string, id: string): Promise<OpResult<{ data: MapData; heights: Uint8Array | null; biomes: Uint8Array | null }>> => ipcRenderer.invoke('maps:load', bookPath, id),
  saveMap: (bookPath: string, data: MapData, heights: Uint8Array, biomes: Uint8Array): Promise<OpResult<MapInfo>> => ipcRenderer.invoke('maps:save', bookPath, data, heights, biomes),
  /** Round 20: the map's picture for the exported book */
  saveMapPicture: (bookPath: string, id: string, jpg: Uint8Array): Promise<OpResult<void>> => ipcRenderer.invoke('maps:savePicture', bookPath, id, jpg),
  deleteMap: (bookPath: string, id: string): Promise<OpResult<void>> => ipcRenderer.invoke('maps:delete', bookPath, id),
  /** value is the file name in the maps folder, or null when cancelled */
  addMapImage: (bookPath: string, mapName: string): Promise<OpResult<string | null>> => ipcRenderer.invoke('maps:addImage', bookPath, mapName),
  removeMapImage: (bookPath: string, file: string): Promise<OpResult<void>> => ipcRenderer.invoke('maps:removeImage', bookPath, file),
  readMapFile: (bookPath: string, file: string): Promise<OpResult<Uint8Array>> => ipcRenderer.invoke('maps:readFile', bookPath, file),
  showMapsFolder: (bookPath: string): Promise<OpResult<void>> => ipcRenderer.invoke('maps:showFolder', bookPath),
  /** The path on disk of a file dropped on the window (images dragged from Explorer) */
  pathForFile: (f: File): string => webUtils.getPathForFile(f),
  /** Paragraphs per chapter id, read from the files on disk (translation progress, feature 28) */
  paragraphCounts: (bookPath: string): Promise<OpResult<Record<string, number>>> => ipcRenderer.invoke('book:paraCounts', bookPath),
  proofTexts: (bookPath: string): Promise<OpResult<Record<string, { text: string; heading?: boolean }[]>>> => ipcRenderer.invoke('book:proofTexts', bookPath),
  paragraphTexts: (bookPath: string): Promise<OpResult<Record<string, string[]>>> => ipcRenderer.invoke('book:paraTexts', bookPath),
  tmPhrase: (source: string, phrase: string, target: string): Promise<OpResult<string>> => ipcRenderer.invoke('words:tmPhrase', source, phrase, target),
  // Writing review with Claude (feature 19). The API key stays in the main process.
  setAiSettings: (patch: Partial<AiSettings>): Promise<Partial<AiSettings>> => ipcRenderer.invoke('ai:settings', patch),
  aiKeyState: (): Promise<{ has: boolean; hint: string }> => ipcRenderer.invoke('ai:keyState'),
  setAiKey: (key: string): Promise<OpResult<{ has: boolean; hint: string }>> => ipcRenderer.invoke('ai:setKey', key),
  /** value: the model's name, when the key works */
  testAiKey: (): Promise<OpResult<string>> => ipcRenderer.invoke('ai:testKey'),
  review: (jobId: string, req: ReviewRequest, engine?: Engine): Promise<OpResult<{ json: string; usage: Usage; model: string }>> => ipcRenderer.invoke('ai:review', jobId, req, engine),
  startBatch: (req: ReviewRequest): Promise<OpResult<string>> => ipcRenderer.invoke('ai:startBatch', req),
  checkBatch: (id: string): Promise<OpResult<{ state: 'waiting' } | { state: 'done'; json: string; usage: Usage; model: string } | { state: 'failed'; error: string }>> => ipcRenderer.invoke('ai:checkBatch', id),
  cancelBatch: (id: string): Promise<OpResult<void>> => ipcRenderer.invoke('ai:cancelBatch', id),
  followUp: (jobId: string, req: ReviewRequest, rv: Review, chat: ChatTurn[], q: string, engine?: Engine): Promise<OpResult<{ text: string; usage: Usage }>> => ipcRenderer.invoke('ai:followUp', jobId, req, rv, chat, q, engine),
  findingReply: (jobId: string, req: ReviewRequest, rv: Review, f: Finding, msg: string, engine?: Engine): Promise<OpResult<{ reply: string; decision: string; usage: Usage }>> => ipcRenderer.invoke('ai:findingReply', jobId, req, rv, f, msg, engine),
  /** Round 20: Claude compares the map with the book's text */
  mapCheck: (jobId: string, req: MapCheckRequest, engine?: Engine): Promise<OpResult<{ json: string; usage: Usage }>> => ipcRenderer.invoke('ai:mapCheck', jobId, req, engine),
  promptIdeas: (jobId: string, theme: string, count: number, avoid: string[], engine?: Engine): Promise<OpResult<{ prompts: string[]; usage: Usage }>> => ipcRenderer.invoke('ai:promptIdeas', jobId, theme, count, avoid, engine),
  // Feature 80: Claude Code on this computer, for the subscription
  ccStatus: (): Promise<OpResult<ClaudeCodeState>> => ipcRenderer.invoke('cc:status'),
  ccInstall: (): Promise<OpResult<ClaudeCodeState>> => ipcRenderer.invoke('cc:install'),
  ccLogin: (): Promise<OpResult<void>> => ipcRenderer.invoke('cc:login'),
  /** value: the model that answered */
  ccTest: (): Promise<OpResult<string>> => ipcRenderer.invoke('cc:test'),
  cancelAi: (jobId: string): Promise<void> => ipcRenderer.invoke('ai:cancel', jobId),
  // Round 3.3: Claude knows the book (71 continuity bible, 72 questions), Claude Desktop connection
  continuityRead: (jobId: string, req: ReadRequest, engine?: Engine): Promise<OpResult<{ json: string; usage: Usage }>> => ipcRenderer.invoke('ai:continuityRead', jobId, req, engine),
  askBook: (jobId: string, req: AskRequest, engine?: Engine): Promise<OpResult<{ json: string; usage: Usage }>> => ipcRenderer.invoke('ai:askBook', jobId, req, engine),
  factsToFields: (jobId: string, req: FieldsRequest, engine?: Engine): Promise<OpResult<{ json: string; usage: Usage }>> => ipcRenderer.invoke('ai:factsToFields', jobId, req, engine),
  getContinuity: (bookPath: string): Promise<OpResult<Continuity>> => ipcRenderer.invoke('continuity:get', bookPath),
  setContinuity: (bookPath: string, c: Continuity): Promise<OpResult<Continuity>> => ipcRenderer.invoke('continuity:set', bookPath, c),
  desktopStatus: (): Promise<OpResult<DesktopState>> => ipcRenderer.invoke('desktop:status'),
  desktopConnect: (): Promise<OpResult<DesktopState>> => ipcRenderer.invoke('desktop:connect'),
  desktopDisconnect: (): Promise<OpResult<DesktopState>> => ipcRenderer.invoke('desktop:disconnect'),
  // Hebrew writing tools (round 10)
  synonyms: (word: string, sentence: string): Promise<OpResult<SynonymSense[]>> => ipcRenderer.invoke('words:synonyms', word, sentence),
  nakdan: (text: string, by: 'dicta' | 'claude'): Promise<OpResult<NakdanToken[]>> => ipcRenderer.invoke('words:nakdan', text, by),
  /** The word under the mouse at a right-click, so the menu can offer its synonyms */
  contextWord: (word: string): void => ipcRenderer.send('context:word', word),
  /** Feature 81: the open book's background pages and their names, for "open the character's page" in the right-click menu */
  contextPages: (list: { id: string; kind: string; names: string[] }[]): void => ipcRenderer.send('context:pages', list),
  /** Round 3.3: the right-click menu to draw (main builds it) */
  onContextMenu: (fn: (menu: CtxMenu) => void) => {
    const h = (_e: unknown, menu: CtxMenu) => fn(menu)
    ipcRenderer.on('ctxmenu:show', h)
    return () => {
      ipcRenderer.removeListener('ctxmenu:show', h)
    }
  },
  /** The item picked in the right-click menu ('' = closed without a pick) */
  contextPick: (id: string): void => ipcRenderer.send('ctxmenu:pick', id),
  /** "מילים נרדפות" was picked in the right-click menu */
  onContextSynonyms: (fn: () => void) => {
    const h = () => fn()
    ipcRenderer.on('context:synonyms', h)
    return () => {
      ipcRenderer.removeListener('context:synonyms', h)
    }
  },
  /** Claude's answer so far, while it is being written */
  onAiProgress: (fn: (jobId: string, text: string) => void) => {
    const h = (_e: unknown, jobId: string, text: string) => fn(jobId, text)
    ipcRenderer.on('ai:progress', h)
    return () => {
      ipcRenderer.removeListener('ai:progress', h)
    }
  },
  listReviews: (bookPath: string): Promise<OpResult<Review[]>> => ipcRenderer.invoke('reviews:list', bookPath),
  putReview: (bookPath: string, rv: Review, remove?: boolean): Promise<OpResult<Review[]>> => ipcRenderer.invoke('reviews:put', bookPath, rv, remove),
  bookBackground: (bookPath: string): Promise<OpResult<string>> => ipcRenderer.invoke('reviews:background', bookPath),
  // The workshop (feature 22)
  openWorkshop: (): Promise<OpResult<Workshop>> => ipcRenderer.invoke('workshop:open'),
  createExercise: (prompt: string, title?: string, fromPromptId?: string): Promise<OpResult<{ workshop: Workshop; value: Exercise }>> => ipcRenderer.invoke('workshop:create', prompt, title, fromPromptId),
  updateExercise: (id: string, patch: { title?: string; prompt?: string }): Promise<OpResult<{ workshop: Workshop; value: void }>> => ipcRenderer.invoke('workshop:update', id, patch),
  deleteExercise: (id: string): Promise<OpResult<{ workshop: Workshop; value: void }>> => ipcRenderer.invoke('workshop:delete', id),
  loadExercise: (id: string): Promise<OpResult<LoadedChapter>> => ipcRenderer.invoke('workshop:load', id),
  saveExercise: (id: string, doc: PMNode): Promise<OpResult<{ workshop: Workshop; value: void }>> => ipcRenderer.invoke('workshop:save', id, doc),
  putExerciseReview: (id: string, rv: Review, remove?: boolean): Promise<OpResult<{ workshop: Workshop; value: void }>> => ipcRenderer.invoke('workshop:review', id, rv, remove),
  addPrompts: (texts: string[], source: ExercisePrompt['source']): Promise<OpResult<{ workshop: Workshop; value: number }>> => ipcRenderer.invoke('workshop:addPrompts', texts, source),
  removePrompt: (id: string): Promise<OpResult<{ workshop: Workshop; value: void }>> => ipcRenderer.invoke('workshop:removePrompt', id),
  editPrompt: (id: string, text: string): Promise<OpResult<{ workshop: Workshop; value: void }>> => ipcRenderer.invoke('workshop:editPrompt', id, text),
  /** Asks for Word/text files. value is null when cancelled. */
  importExercises: (): Promise<OpResult<{ workshop: Workshop; value: number } | null>> => ipcRenderer.invoke('workshop:import'),
  moveWorkshop: (): Promise<OpResult<Workshop | null>> => ipcRenderer.invoke('workshop:move'),
  showExerciseFile: (id: string): Promise<OpResult<void>> => ipcRenderer.invoke('workshop:showFile', id),
  openExerciseInWord: (id: string): Promise<OpResult<string>> => ipcRenderer.invoke('workshop:openInWord', id),
  /** Makes the whole interface bigger or smaller, and remembers it */
  setZoom: (zoom: number): Promise<void> => {
    webFrame.setZoomFactor(zoom)
    return ipcRenderer.invoke('settings:zoom', zoom)
  },
  setTypography: (t: TypographySettings): Promise<void> => ipcRenderer.invoke('settings:typography', t),
  setFocusSettings: (f: FocusSettings): Promise<void> => ipcRenderer.invoke('settings:focus', f),
  setAskStopNote: (on: boolean): Promise<void> => ipcRenderer.invoke('settings:askStopNote', on),
  /** Round 13: the app's accent color */
  setAccent: (accent: string): Promise<void> => ipcRenderer.invoke('settings:accent', accent),
  /** Feature 56: background sounds and the YouTube player */
  setSounds: (s: SoundSettings): Promise<void> => ipcRenderer.invoke('settings:sounds', s),
  /** The small YouTube player page's address, for way 1 or 2 (main/music.ts); null if that way is not available */
  musicPlayer: (way: number): Promise<string | null> => ipcRenderer.invoke('music:player', way),
  /** Full screen on/off (focused writing mode) */
  setFullScreen: (on: boolean): Promise<void> => ipcRenderer.invoke('window:fullscreen', on),
  /** Remembers where the writer stopped in this book, or forgets it (null) */
  setStopPoint: (bookPath: string, sp: StopPoint | null): Promise<OpResult<void>> => ipcRenderer.invoke('book:stopPoint', bookPath, sp),
  /** Saves the front and back pages, author and page layout (features 31, 36, 16) */
  setPublish: (bookPath: string, p: PublishSettings): Promise<OpResult<Book>> => ipcRenderer.invoke('book:publish', bookPath, p),
  /** The book with every chapter's text as saved (reading view) */
  exportData: (bookPath: string): Promise<OpResult<{ book: Book; docs: Record<string, PMNode> }>> => ipcRenderer.invoke('book:exportData', bookPath),
  /** Asks where to save, then exports the whole book. value is the saved file, or null when cancelled. */
  exportBook: (bookPath: string, title: string, format: 'pdf' | 'docx' | 'epub'): Promise<OpResult<string | null>> => ipcRenderer.invoke('export:run', bookPath, title, format),
  /** Feature 45: the manuscript for publishers (asks where to save). value is the file, or null when cancelled */
  exportManuscript: (bookPath: string, title: string): Promise<OpResult<string | null>> => ipcRenderer.invoke('export:manuscript', bookPath, title),
  /** Feature 54: one chapter as a PDF with numbered lines, for a beta reader */
  exportBeta: (bookPath: string, chapterId: string, title: string): Promise<OpResult<string | null>> => ipcRenderer.invoke('export:beta', bookPath, chapterId, title),
  /** Feature 48: picks an image for scene breaks and copies it into the book; value is its file name (null when cancelled) */
  pickSceneImage: (bookPath: string): Promise<OpResult<string | null>> => ipcRenderer.invoke('publish:sceneImage', bookPath),
  /** The scene break image as a data: address, or null when the file is gone */
  readSceneImage: (bookPath: string, file: string): Promise<OpResult<string | null>> => ipcRenderer.invoke('publish:readSceneImage', bookPath, file),
  openPath: (path: string): Promise<string> => ipcRenderer.invoke('shell:openPath', path),
  /** The print window (PDF export): its job, printing it, and handing back the final file */
  printJob: (): Promise<{ html: string; css: string; oddPages: boolean; hasToc: boolean; partPage: boolean; kinds: string[]; ids: string[]; notesAtPage: { colW: number; colH: number; gap: number } | null; lineNumbers?: boolean } | null> => ipcRenderer.invoke('print:job'),
  printRender: (): Promise<Uint8Array> => ipcRenderer.invoke('print:render'),
  printFinish: (bytes: Uint8Array | null, error?: string): Promise<void> => ipcRenderer.invoke('print:finish', bytes, error),
  /** Feature 79: the proofreading issues to ignore (the whole list) */
  setProofIgnore: (bookPath: string, list: string[]): Promise<OpResult<Book>> => ipcRenderer.invoke('book:proofIgnore', bookPath, list),
  /** Saves the book's "come back here" bookmarks (the whole list) */
  setBookmarks: (bookPath: string, list: Bookmark[]): Promise<OpResult<void>> => ipcRenderer.invoke('book:bookmarks', bookPath, list),
  /** Saves the book's private notes (the whole list) */
  setNotes: (bookPath: string, list: PrivateNote[]): Promise<OpResult<void>> => ipcRenderer.invoke('book:notes', bookPath, list),
  /** Versions of a chapter, newest first (feature 14) */
  listVersions: (bookPath: string, chapterId: string): Promise<OpResult<Version[]>> => ipcRenderer.invoke('versions:list', bookPath, chapterId),
  /** Keeps a copy of the chapter as saved now. Empty label = automatic (reason says why). */
  takeVersion: (bookPath: string, chapterId: string, label: string, reason?: string): Promise<OpResult<Version>> =>
    ipcRenderer.invoke('versions:take', bookPath, chapterId, label, reason),
  loadVersion: (bookPath: string, chapterId: string, versionId: string): Promise<OpResult<PMNode>> => ipcRenderer.invoke('versions:load', bookPath, chapterId, versionId),
  deleteVersion: (bookPath: string, chapterId: string, versionId: string): Promise<OpResult<void>> => ipcRenderer.invoke('versions:delete', bookPath, chapterId, versionId),
  renameVersion: (bookPath: string, chapterId: string, versionId: string, label: string): Promise<OpResult<void>> =>
    ipcRenderer.invoke('versions:rename', bookPath, chapterId, versionId, label),
  /** The book's drawer of cut and deleted text (feature 27), newest first */
  listDrawer: (bookPath: string): Promise<OpResult<DrawerItem[]>> => ipcRenderer.invoke('drawer:list', bookPath),
  addToDrawer: (bookPath: string, item: DrawerItem): Promise<OpResult<DrawerItem[]>> => ipcRenderer.invoke('drawer:add', bookPath, item),
  removeFromDrawer: (bookPath: string, ids: string[]): Promise<OpResult<DrawerItem[]>> => ipcRenderer.invoke('drawer:remove', bookPath, ids),
  /** Alternative drafts (feature 35) */
  createAlt: (bookPath: string, chapterId: string, name: string, doc: PMNode, scene?: AltDraft['scene']): Promise<OpResult<{ book: Book; altId: string }>> =>
    ipcRenderer.invoke('alt:create', bookPath, chapterId, name, doc, scene),
  loadAlt: (bookPath: string, altId: string): Promise<OpResult<LoadedChapter>> => ipcRenderer.invoke('alt:load', bookPath, altId),
  saveAlt: (bookPath: string, altId: string, doc: PMNode): Promise<OpResult<void>> => ipcRenderer.invoke('alt:save', bookPath, altId, doc),
  renameAlt: (bookPath: string, altId: string, name: string): Promise<OpResult<Book>> => ipcRenderer.invoke('alt:rename', bookPath, altId, name),
  deleteAlt: (bookPath: string, altId: string): Promise<OpResult<Book>> => ipcRenderer.invoke('alt:delete', bookPath, altId),
  /** Font families installed in Windows */
  systemFonts: (): Promise<string[]> => ipcRenderer.invoke('fonts:system'),
  addSystemFont: (family: string): Promise<CustomFont[]> => ipcRenderer.invoke('fonts:addSystem', family),
  /** Asks for a font file (ttf/otf/woff) and adds it. value is null when cancelled. */
  addFontFile: (): Promise<OpResult<{ fonts: CustomFont[]; family: string } | null>> => ipcRenderer.invoke('fonts:addFile'),
  readFontFile: (file: string): Promise<Uint8Array | null> => ipcRenderer.invoke('fonts:read', file),
  removeFont: (family: string): Promise<CustomFont[]> => ipcRenderer.invoke('fonts:remove', family),
  spellStatus: (): Promise<SpellStatus> => ipcRenderer.invoke('spell:status'),
  setSpellcheck: (on: boolean): Promise<SpellStatus> => ipcRenderer.invoke('spell:enable', on),
  addDictionaryWord: (word: string): Promise<SpellStatus> => ipcRenderer.invoke('spell:add', word),
  removeDictionaryWord: (word: string): Promise<SpellStatus> => ipcRenderer.invoke('spell:remove', word),
  listLibrary: (): Promise<RecentBook[]> => ipcRenderer.invoke('library:list'),
  /** Round 16: chooses again, for this computer, the folder of a book that is not reachable. value = the new path, null when cancelled */
  relocateBook: (path: string): Promise<OpResult<string | null>> => ipcRenderer.invoke('library:relocate', path),
  syncStatus: (): Promise<SyncStatus> => ipcRenderer.invoke('sync:status'),
  /** Asks for the shared folder and starts sharing the app state there. value is null when cancelled. */
  chooseSyncFolder: (): Promise<OpResult<SyncStatus | null>> => ipcRenderer.invoke('sync:choose'),
  stopSync: (): Promise<SyncStatus> => ipcRenderer.invoke('sync:stop'),
  reloadSync: (): Promise<SyncStatus> => ipcRenderer.invoke('sync:reload'),
  setComputerName: (name: string): Promise<SyncStatus> => ipcRenderer.invoke('sync:computerName', name),
  workshopToShared: (): Promise<OpResult<Workshop>> => ipcRenderer.invoke('workshop:toShared'),
  // Feature 77: the book on the phone
  setPhoneCopy: (bookPath: string, p: PhoneCopy): Promise<OpResult<Book>> => ipcRenderer.invoke('phone:set', bookPath, p),
  phoneStatus: (bookPath: string): Promise<OpResult<PhoneStatus>> => ipcRenderer.invoke('phone:status', bookPath),
  runPhoneCopy: (bookPath: string): Promise<OpResult<void>> => ipcRenderer.invoke('phone:run', bookPath),
  choosePhoneFolder: (bookPath: string): Promise<string | null> => ipcRenderer.invoke('phone:folder', bookPath),
  // Feature 70: the quick note
  quickNoteBooks: (): Promise<QuickNoteBook[]> => ipcRenderer.invoke('quicknote:books'),
  quickNoteKey: (): Promise<{ key: string; ok: boolean }> => ipcRenderer.invoke('quicknote:key'),
  setQuickNoteKey: (key: string): Promise<{ key: string; ok: boolean }> => ipcRenderer.invoke('quicknote:setKey', key),
  saveQuickNote: (bookPath: string, title: string, text: string): Promise<OpResult<void>> => ipcRenderer.invoke('quicknote:save', bookPath, title, text),
  closeQuickNote: (): void => ipcRenderer.send('quicknote:close'),
  /** A quick note was added to a book's idea pile from outside the window */
  onIdeas: (fn: (bookPath: string, ideas: Idea[]) => void) => {
    const h = (_e: unknown, p: string, ideas: Idea[]) => fn(p, ideas)
    ipcRenderer.on('book:ideas', h)
    return () => {
      ipcRenderer.removeListener('book:ideas', h)
    }
  },
  /** Another computer changed the shared app state (read again when the window came to the front) */
  onAppStateChanged: (fn: () => void) => {
    const h = () => fn()
    ipcRenderer.on('appstate:changed', h)
    return () => {
      ipcRenderer.removeListener('appstate:changed', h)
    }
  },
  forgetBook: (path: string): Promise<void> => ipcRenderer.invoke('library:forget', path),
  chooseFolder: (purpose: 'parent' | 'open'): Promise<string | null> => ipcRenderer.invoke('dialog:chooseFolder', purpose),
  defaultFolder: (): Promise<string> => ipcRenderer.invoke('app:defaultFolder'),
  createBook: (parentDir: string, title: string): Promise<OpResult<Book>> => ipcRenderer.invoke('book:create', parentDir, title),
  openBook: (folder: string): Promise<OpResult<Book>> => ipcRenderer.invoke('book:open', folder),
  /** Renames the book and its folder. The book comes back at its new path. */
  renameBook: (bookPath: string, title: string, fromLibrary?: boolean): Promise<OpResult<{ book: Book; notice?: string }>> => ipcRenderer.invoke('book:rename', bookPath, title, fromLibrary),
  archiveBook: (path: string, archived: boolean): Promise<void> => ipcRenderer.invoke('library:archive', path, archived),
  addChapter: (bookPath: string, title: string, partId?: string): Promise<OpResult<{ book: Book; chapterId: string }>> =>
    ipcRenderer.invoke('chapter:add', bookPath, title, partId),
  renameChapter: (bookPath: string, id: string, title: string): Promise<OpResult<Book>> => ipcRenderer.invoke('chapter:rename', bookPath, id, title),
  /** Saves the binder tree (order, parts). Renames files when the chapter order changed. */
  saveOutline: (bookPath: string, outline: OutlineNode[]): Promise<OpResult<Book>> => ipcRenderer.invoke('book:outline', bookPath, outline),
  deleteChapter: (bookPath: string, id: string): Promise<OpResult<Book>> => ipcRenderer.invoke('chapter:delete', bookPath, id),
  updateChapterMeta: (bookPath: string, id: string, meta: { status?: ChapterStatus; synopsis?: string; noExport?: boolean; labels?: string[]; custom?: Record<string, string> }): Promise<OpResult<Book>> =>
    ipcRenderer.invoke('chapter:meta', bookPath, id, meta),
  /** Feature 47: words written on each day */
  writingLog: (bookPath: string): Promise<OpResult<WritingLog>> => ipcRenderer.invoke('book:writingLog', bookPath),
  /** Feature 78: seconds spent writing in the book since the last report */
  writingTime: (bookPath: string, secs: number): void => ipcRenderer.send('book:writingTime', bookPath, secs),
  /** Feature 44: the book's color labels (a removed label leaves every chapter) */
  setLabels: (bookPath: string, labels: ChapterLabel[]): Promise<OpResult<Book>> => ipcRenderer.invoke('book:labels', bookPath, labels),
  /** Round 14: idea pile, the table's own columns, the trial order (null ends the trial). Round 15: plot lines, setups */
  setPlan: (bookPath: string, patch: { ideas?: Idea[]; tableColumns?: TableColumn[]; trialOutline?: OutlineNode[] | null; plotLines?: PlotLine[]; plotNotes?: PlotNotes; setups?: Setup[] }): Promise<OpResult<Book>> => ipcRenderer.invoke('book:plan', bookPath, patch),
  /** Feature 61: the trial order becomes the book's order */
  applyTrialOrder: (bookPath: string): Promise<OpResult<Book>> => ipcRenderer.invoke('book:applyTrial', bookPath),
  /** Feature 59: an idea becomes a chapter, where it was dropped (or at the end) */
  ideaToChapter: (bookPath: string, ideaId: string, target?: DropTarget): Promise<OpResult<{ book: Book; chapterId: string }>> => ipcRenderer.invoke('idea:toChapter', bookPath, ideaId, target),
  /** Words per chapter id, read from the files on disk (for the cork board). */
  wordCounts: (bookPath: string): Promise<OpResult<Record<string, number>>> => ipcRenderer.invoke('book:wordCounts', bookPath),
  loadChapter: (bookPath: string, id: string): Promise<OpResult<LoadedChapter>> => ipcRenderer.invoke('chapter:load', bookPath, id),
  saveChapter: (bookPath: string, id: string, doc: PMNode): Promise<OpResult<void>> => ipcRenderer.invoke('chapter:save', bookPath, id, doc),
  showFile: (path: string): Promise<void> => ipcRenderer.invoke('shell:showFile', path),
  openInWord: (path: string): Promise<string> => ipcRenderer.invoke('shell:openInWord', path),
  /** Right-click on selected words: make a background page ('character' | 'place' | 'research') or a glossary entry ('term' | 'original') */
  onContextBackground: (fn: (kind: string, text: string) => void) => {
    const h = (_e: unknown, kind: string, text: string) => fn(kind, text)
    ipcRenderer.on('context:background', h)
    return () => {
      ipcRenderer.removeListener('context:background', h)
    }
  },
  /** A chapter file was changed outside the app (e.g. saved in Word). Returns an unsubscribe function. */
  onChapterDiskChanged: (fn: (bookPath: string, chapterId: string) => void) => {
    const h = (_e: unknown, bookPath: string, chapterId: string) => fn(bookPath, chapterId)
    ipcRenderer.on('chapter:disk-changed', h)
    return () => {
      ipcRenderer.removeListener('chapter:disk-changed', h)
    }
  },
  // Crash recovery (feature 41). `session` tells this run of the window apart from earlier ones.
  writeRecovery: (session: string, entry: RecoveryEntry): Promise<void> => ipcRenderer.invoke('recovery:write', session, entry),
  clearRecovery: (session: string, key: string): Promise<void> => ipcRenderer.invoke('recovery:clear', session, key),
  listRecovery: (session: string): Promise<OpResult<RecoveryItem[]>> => ipcRenderer.invoke('recovery:list', session),
  restoreRecovery: (key: string): Promise<OpResult<void>> => ipcRenderer.invoke('recovery:restore', key),
  discardRecovery: (key: string): Promise<OpResult<void>> => ipcRenderer.invoke('recovery:discard', key),
  /** value: the new file's path, or null when cancelled */
  saveRecoveryAs: (key: string, name: string): Promise<OpResult<string | null>> => ipcRenderer.invoke('recovery:saveAs', key, name),
  // Daily backups (feature 49)
  /** A copy of a book was just made (or failed). Returns an unsubscribe function. */
  onBackupDone: (fn: (bookPath: string) => void) => {
    const h = (_e: unknown, b: string) => fn(b)
    ipcRenderer.on('backup:done', h)
    return () => {
      ipcRenderer.removeListener('backup:done', h)
    }
  },
  /** The folder all backups go to */
  backupRoot: (): Promise<string> => ipcRenderer.invoke('backup:root'),
  backupInfo: (bookPath: string): Promise<OpResult<BackupInfo>> => ipcRenderer.invoke('backup:info', bookPath),
  /** value: the day copied */
  backupNow: (bookPath: string): Promise<OpResult<string | null>> => ipcRenderer.invoke('backup:now', bookPath),
  backupChapters: (bookPath: string, day: string): Promise<OpResult<BackupChapter[]>> => ipcRenderer.invoke('backup:chapters', bookPath, day),
  restoreFromBackup: (bookPath: string, day: string, chapterId: string): Promise<OpResult<{ book: Book; chapterId: string; notice?: string }>> =>
    ipcRenderer.invoke('backup:restoreChapter', bookPath, day, chapterId),
  setBackupSettings: (patch: Partial<BackupSettings>): Promise<BackupSettings> => ipcRenderer.invoke('backup:settings', patch),
  /** value: the new settings, or null when cancelled */
  chooseBackupFolder: (): Promise<BackupSettings | null> => ipcRenderer.invoke('backup:chooseFolder'),
  /** Opens the book's backups folder (or the folder of all backups) in Explorer */
  openBackups: (bookPath?: string): Promise<string> => ipcRenderer.invoke('backup:open', bookPath),
  // Importing a manuscript from Word (feature 42)
  /** Asks for a Word file and reads its paragraphs. value is null when cancelled. */
  /** Feature 69: picks a Word file and reads its comments */
  wordComments: (): Promise<OpResult<{ fileName: string; comments: WordComment[] } | null>> => ipcRenderer.invoke('notes:wordComments'),
  pickManuscript: (): Promise<OpResult<{ fileName: string; blocks: PMNode[]; warnings: string[] } | null>> => ipcRenderer.invoke('import:pick'),
  importToBook: (bookPath: string, items: { title: string; doc: PMNode }[]): Promise<OpResult<Book>> => ipcRenderer.invoke('import:toBook', bookPath, items),
  importNewBook: (parentDir: string, title: string, items: { title: string; doc: PMNode }[]): Promise<OpResult<{ book: Book; notice?: string }>> =>
    ipcRenderer.invoke('import:newBook', parentDir, title, items),
  // Auto-update (version 1.1)
  updateState: (): Promise<UpdateState> => ipcRenderer.invoke('update:state'),
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke('update:check'),
  /** Whether auto-update also brings test versions */
  testUpdates: (): Promise<boolean> => ipcRenderer.invoke('update:tests'),
  setTestUpdates: (on: boolean): Promise<void> => ipcRenderer.invoke('update:setTests', on),
  /** Saves, closes, installs the downloaded version and opens it */
  installUpdate: (): Promise<void> => ipcRenderer.invoke('update:install'),
  /** Returns an unsubscribe function */
  onUpdateState: (fn: (s: UpdateState) => void) => {
    const h = (_e: unknown, s: UpdateState) => fn(s)
    ipcRenderer.on('update:state', h)
    return () => {
      ipcRenderer.removeListener('update:state', h)
    }
  },
  /**
   * The window is about to close. fn saves what is pending and returns true to close, or false when
   * the writer changed their mind. fn calls wait() before asking anything, so there is no time limit.
   */
  onBeforeClose: (fn: (wait: () => void) => Promise<boolean>) => {
    ipcRenderer.on('app:flush-before-close', async () => {
      let close = true
      try {
        close = await fn(() => ipcRenderer.send('app:close-wait'))
      } finally {
        ipcRenderer.send(close ? 'app:flushed' : 'app:close-cancelled')
      }
    })
  }
}

export type Api = typeof api
contextBridge.exposeInMainWorld('api', api)
