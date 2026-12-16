import { tx } from '@shared/i18n'
import { useRef, useState, type ReactNode } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { DEFAULT_FONT, DEFAULT_SIZE_PT } from '@shared/docx'
import { isParaStyle, PARA_LABEL, PARA_STYLES, paraKey } from '@shared/publish'
import { EDITOR_FONTS, FONT_SIZES } from '../fonts'
import { Icon } from './Icons'
import type { Align } from '../editor'
import { usePrefs } from '../prefs'
import { fitClass, useFit } from '../fit'
import { FontPanel, NIQQUD_SHORTCUT, NIQQUD_WIDTH, NiqqudPanel, Popover } from './HebrewTools'


/**
 * The second bar (round 21): the formatting of the text and, at its far end, the screen's own tools
 * (`children`). It stays on one line: when the window is too narrow, labels give way to icons
 * (their names stay in the tooltips): first the insert buttons, then the tools from the least used.
 */
export function FormatBar({
  editor,
  onBookmark,
  onNote,
  fitKey = '',
  children
}: {
  editor: Editor | null
  onBookmark?: () => void
  onNote?: () => void
  /** what the bar holds now (screen, panes): a change measures the bar again from its full size */
  fitKey?: string
  children?: ReactNode
}) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) return null
      const para = e.isActive('heading') ? 'heading' : 'paragraph'
      const attrs = e.getAttributes(para)
      const dir: 'rtl' | 'ltr' = attrs.dir === 'ltr' ? 'ltr' : 'rtl'
      const align: Align = (attrs.textAlign as Align) ?? (dir === 'rtl' ? 'right' : 'left')
      const ts = e.getAttributes('textStyle')
      return {
        style: e.isActive('heading', { level: 2 }) ? 'h2' : e.isActive('heading', { level: 3 }) ? 'h3' : isParaStyle(attrs.pstyle) ? attrs.pstyle : 'p',
        bold: e.isActive('bold'),
        italic: e.isActive('italic'),
        underline: e.isActive('underline'),
        font: (ts.fontFamily as string | undefined)?.replace(/["']/g, '').split(',')[0] ?? DEFAULT_FONT,
        size: ts.fontSize ? parseFloat(String(ts.fontSize)) : DEFAULT_SIZE_PT,
        align,
        dir,
        canUndo: e.can().undo(),
        canRedo: e.can().redo(),
        editable: e.isEditable
      }
    }
  })

  const { customFonts } = usePrefs()
  const [pop, setPop] = useState<'font' | 'niqqud' | null>(null)
  const fontRef = useRef<HTMLSelectElement>(null)
  const nqRef = useRef<HTMLButtonElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const fit = useFit(barRef, 7, fitKey)
  const on = !!editor && !!s?.editable
  const chain = () => editor!.chain().focus()

  const setAlign = (a: Align) => chain().alignParagraphs(a).run()
  const toggleDir = () => chain().setParagraphDir(s?.dir === 'rtl' ? 'ltr' : 'rtl').run()
  const added = customFonts.map((f) => f.family).filter((f) => !EDITOR_FONTS.includes(f))
  const unknown = s && !EDITOR_FONTS.includes(s.font) && !added.includes(s.font) ? s.font : null
  const applyFont = (f: string) => {
    if (f === DEFAULT_FONT) chain().unsetFontFamily().run()
    else chain().setFontFamily(f).run()
  }
  const sizes = s && !FONT_SIZES.includes(s.size) ? [...FONT_SIZES, s.size].sort((a, b) => a - b) : FONT_SIZES

  return (
    <div ref={barRef} className={`fmt${fitClass(fit)}`}>
      <div className={`fmt-group${on ? '' : ' off'}`} role="toolbar" aria-label={tx('עיצוב טקסט')}>
        <button className="ib icon" title={tx('ביטול (Ctrl+Z)')} disabled={!s?.canUndo} onClick={() => chain().undo().run()}>
          <Icon name="undo" />
        </button>
        <button className="ib icon" title={tx('חזרה (Ctrl+Y)')} disabled={!s?.canRedo} onClick={() => chain().redo().run()}>
          <Icon name="redo" />
        </button>
        <span className="sep" />
        <select
          className="style-sel"
          aria-label={tx('סגנון פסקה')}
          value={s?.style ?? 'p'}
          title={tx('סגנון הפסקה. איך כל סגנון נראה נקבע פעם אחת לכל הספר (בסוף הרשימה)')}
          onChange={(e) => {
            const v = e.target.value
            if (v === '__edit') {
              // the look of each style, for the whole book (feature 50)
              const key = s?.style === 'h2' || s?.style === 'h3' ? s.style : isParaStyle(s?.style) ? paraKey(s.style) : 'pLetter'
              window.dispatchEvent(new CustomEvent('hakirchia:para-styles', { detail: key }))
            } else if (v === 'p') chain().setParagraph().setParaStyle(null).run()
            else if (isParaStyle(v)) chain().setParagraph().setParaStyle(v).run()
            else chain().setHeading({ level: v === 'h2' ? 2 : 3 }).run()
          }}
        >
          <option value="p">{tx('גוף טקסט')}</option>
          <option value="h2">{tx('כותרת')}</option>
          <option value="h3">{tx('כותרת משנה')}</option>
          <optgroup label={tx('סגנונות לפרוזה')}>
            {PARA_STYLES.map((p) => (
              <option key={p} value={p}>
                {PARA_LABEL[p]}
              </option>
            ))}
          </optgroup>
          <option disabled>──────────</option>
          <option value="__edit">{tx('עיצוב הסגנונות…')}</option>
        </select>
        <select
          ref={fontRef}
          aria-label={tx('גופן')}
          className="font-sel"
          style={{ fontFamily: s?.font }}
          value={s?.font ?? DEFAULT_FONT}
          onChange={(e) => {
            const f = e.target.value
            if (f === '__add') setPop('font')
            else applyFont(f)
          }}
        >
          {unknown && (
            <option value={unknown} style={{ fontFamily: unknown }}>
              {unknown}
            </option>
          )}
          <optgroup label={tx('מובנים')}>
            {EDITOR_FONTS.map((f) => (
              <option key={f} value={f} style={{ fontFamily: f }}>
                {f}
              </option>
            ))}
          </optgroup>
          {added.length > 0 && (
            <optgroup label={tx('שהוספתי')}>
              {added.map((f) => (
                <option key={f} value={f} style={{ fontFamily: `"${f}"` }}>
                  {f}
                </option>
              ))}
            </optgroup>
          )}
          <option disabled>──────────</option>
          <option value="__add">{tx('הוספת גופן…')}</option>
        </select>
        <select
          aria-label={tx('גודל')}
          style={{ width: 62 }}
          value={s?.size ?? DEFAULT_SIZE_PT}
          onChange={(e) => {
            const n = Number(e.target.value)
            if (n === DEFAULT_SIZE_PT) chain().unsetFontSize().run()
            else chain().setFontSize(`${n}pt`).run()
          }}
        >
          {sizes.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <span className="sep" />
        <button className="ib icon" title={tx('מודגש (Ctrl+B)')} aria-pressed={!!s?.bold} onClick={() => chain().toggleBold().run()}>
          <span className="b">{tx('ב')}</span>
        </button>
        <button className="ib icon" title={tx('נטוי (Ctrl+I)')} aria-pressed={!!s?.italic} onClick={() => chain().toggleItalic().run()}>
          <span className="i">{tx('נ')}</span>
        </button>
        <button className="ib icon" title={tx('קו תחתון (Ctrl+U)')} aria-pressed={!!s?.underline} onClick={() => chain().toggleUnderline().run()}>
          <span className="u">{tx('ק')}</span>
        </button>
        <span className="sep" />
        <button className="ib icon" title={tx('יישור לימין (Ctrl+R)')} aria-pressed={s?.align === 'right'} onClick={() => setAlign('right')}>
          <Icon name="align-r" />
        </button>
        <button className="ib icon" title={tx('מרכוז (Ctrl+E)')} aria-pressed={s?.align === 'center'} onClick={() => setAlign('center')}>
          <Icon name="align-c" />
        </button>
        <button className="ib icon" title={tx('יישור לשמאל (Ctrl+L)')} aria-pressed={s?.align === 'left'} onClick={() => setAlign('left')}>
          <Icon name="align-l" />
        </button>
        <button className="ib icon" title={tx('יישור לשני הצדדים (Ctrl+J)')} aria-pressed={s?.align === 'justify'} onClick={() => setAlign('justify')}>
          <Icon name="align-j" />
        </button>
        <button className="ib" title={tx('כיוון הפסקה. Ctrl+Shift ימני: מימין לשמאל, Ctrl+Shift שמאלי: משמאל לימין')} onClick={toggleDir}>
          <Icon name="dir" />
          {s?.dir === 'ltr' ? 'LTR' : 'RTL'}
        </button>
        <span className="sep" />
        <button ref={nqRef} className="ib" title={tx('ניקוד, מקף, גרש וסימני כיוון ({0}, ואז האות הראשונה של שם הסימן)', NIQQUD_SHORTCUT)} aria-pressed={pop === 'niqqud'} onClick={() => setPop(pop === 'niqqud' ? null : 'niqqud')}>
          <span className="nq-btn">{tx('נִקּוּד')}</span>
        </button>
        <span className="sep" />
        <button className="ib" title={tx('מעבר סצנה: * * * באמצע השורה (Ctrl+Shift+Enter, או להקליד *** בשורה ריקה). מעבר בין סצנות: Alt+PageDown / Alt+PageUp')} onClick={() => chain().insertSceneBreak().run()}>
          <Icon name="scene" />
          <span className="lbl">{tx('סצנה')}</span>
        </button>
  {onBookmark && (
        <button className="ib" title={tx('סימנייה: לחזור לכאן אחר כך (Ctrl+Shift+ל). באותו מקום שוב: הסרה')} disabled={!editor} onMouseDown={(e) => e.preventDefault()} onClick={onBookmark}>
          <Icon name="bookmark" />
          <span className="lbl">{tx('סימנייה')}</span>
        </button>
  )}
        <span className="sep" />
        <button className="ib" title={tx('הערת שוליים במקום הסמן; הטקסט שלה נכתב מתחת לפרק (Ctrl+Alt+F, כמו ב-Word). נשמרת כהערת שוליים אמיתית של Word')} disabled={!on} onMouseDown={(e) => e.preventDefault()} onClick={() => chain().insertFootnote().run()}>
          <Icon name="footnote" />
          <span className="lbl">{tx('הערת שוליים')}</span>
        </button>
  {onNote && (
  <>
        <button className="ib" title={tx('הערה פרטית לעצמך, על המילים המסומנות או על הפרק (Ctrl+Alt+M). לא נכנסת לקובץ ולא לייצוא')} disabled={!editor} onMouseDown={(e) => e.preventDefault()} onClick={onNote}>
          <Icon name="note" />
          <span className="lbl">{tx('הערה')}</span>
        </button>
  </>
  )}
      </div>
      {children && (
        <>
          <span className="grow" />
          <div className="fmt-tools" role="toolbar" aria-label={tx('כלים')}>
            {children}
          </div>
        </>
      )}
      {pop === 'font' && (
        <Popover anchor={fontRef.current} label={tx('הוספת גופן')} width={330} onClose={() => setPop(null)}>
          <FontPanel
            onPick={(f) => {
              setPop(null)
              applyFont(f)
            }}
          />
        </Popover>
      )}
      {pop === 'niqqud' && editor && (
        <Popover anchor={nqRef.current} label={tx('ניקוד')} width={NIQQUD_WIDTH} onClose={() => setPop(null)}>
          <NiqqudPanel editor={editor} />
        </Popover>
      )}
    </div>
  )
}
