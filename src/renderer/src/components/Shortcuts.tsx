// v3.4: the keyboard shortcuts page in the settings (asked by שלומי 2026-12-18). Every shortcut of
// the app in one list, by subject. Keys are by their place on the keyboard, so with a Hebrew layout
// Ctrl+Shift+K is the key of ל: the Hebrew interface shows that letter next to the English one.

import { tx, getLocale } from '@shared/i18n'
import { useEffect, useState } from 'react'
import { quickNoteLabel } from '@shared/quicknote'
import { api } from '../api'

/** The Hebrew letter on the same key, for the Hebrew interface */
const HEB: Record<string, string> = { B: 'נ', D: 'ג', E: 'ק', F: 'כ', G: 'ע', H: 'י', I: 'ן', J: 'ח', K: 'ל', L: 'ך', M: 'צ', N: 'מ', P: 'פ', R: 'ר', S: 'ד', T: 'א', U: 'ו', X: 'ס', Y: 'ט', Z: 'ז' }

/** "Ctrl+Shift+K" → keys to show; in Hebrew a letter key also shows its Hebrew letter */
function Keys({ combo }: { combo: string }) {
  const parts = combo.split('+')
  return (
    <span className="kb-combo" dir="ltr">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && <span className="kb-plus">+</span>}
          <kbd>{p}</kbd>
          {getLocale() === 'he' && i === parts.length - 1 && parts.length > 1 && HEB[p] && <span className="kb-heb">({HEB[p]})</span>}
        </span>
      ))}
    </span>
  )
}

type Row = [string, string]

export function ShortcutsSection() {
  const [qn, setQn] = useState('')
  useEffect(() => {
    void api.quickNoteKey().then((r) => setQn(r.key))
  }, [])

  const groups: { title: string; rows: Row[] }[] = [
    {
      title: tx('כללי'),
      rows: [
        ['Ctrl+P', tx('מעבר מהיר לפרק, דף רקע או סימנייה')],
        ['Ctrl+S', tx('שמירה עכשיו (הכול נשמר גם לבד)')],
        ['Ctrl+Shift+D', tx('מצב כהה / בהיר')],
        ['F11', tx('כתיבה ממוקדת (גם Ctrl+Shift+F); Esc יוצא')],
        ['Ctrl+=', tx('הגדלת הממשק')],
        ['Ctrl+-', tx('הקטנת הממשק')],
        ['Ctrl+0', tx('גודל רגיל')]
      ]
    },
    {
      title: tx('כתיבה ועיצוב'),
      rows: [
        ['Ctrl+B', tx('מודגש')],
        ['Ctrl+I', tx('נטוי')],
        ['Ctrl+U', tx('קו תחתון')],
        ['Ctrl+Z', tx('ביטול')],
        ['Ctrl+Y', tx('ביצוע מחדש')],
        ['Ctrl+R', tx('יישור לימין')],
        ['Ctrl+L', tx('יישור לשמאל')],
        ['Ctrl+E', tx('מרכוז')],
        ['Ctrl+J', tx('יישור לשני הצדדים')],
        ['Ctrl+Shift+Enter', tx('מעבר סצנה')],
        ['Ctrl+Alt+F', tx('הערת שוליים')],
        ['Ctrl+Alt+M', tx('הערה פרטית במקום הסמן')],
        ['Ctrl+Shift+B', tx('חלונית הניקוד')],
        ['Shift+F7', tx('מילים נרדפות למילה שבמקום הסמן')],
        ['Tab', tx('השלמת שם של דמות, מקום או מונח')],
        ['Ctrl+Shift+M', tx('העברת הטקסט המסומן למגירה')]
      ]
    },
    {
      title: tx('חיפוש וניווט'),
      rows: [
        ['Ctrl+F', tx('חיפוש')],
        ['Ctrl+H', tx('חיפוש והחלפה')],
        ['F3', tx('המופע הבא (Shift+F3 הקודם)')],
        ['Ctrl+Shift+K', tx('סימנייה במקום הסמן (שוב באותו מקום מסיר אותה)')],
        ['F2', tx('שינוי שם של פרק או סימנייה ברשימה')]
      ]
    },
    {
      title: tx('חלונות בכתיבה'),
      rows: [
        ['Ctrl+Shift+N', tx('עוד חלון לצד החלון הפעיל')],
        ['Ctrl+Shift+X', tx('סגירת החלון הפעיל (גם Ctrl+W)')],
        ['Ctrl+Shift+I', tx('"על הפרק" של החלון הפעיל')]
      ]
    },
    {
      title: tx('תרגום'),
      rows: [['Ctrl+Shift+T', tx('שליחת הטקסט המסומן לגוגל תרגום')]]
    },
    {
      title: tx('תכנון ומפות'),
      rows: [
        ['Ctrl+I', tx('הוספת תמונות ללוח ההשראה')],
        ['Ctrl+G', tx('קבוצה חדשה בלוח ההשראה')],
        ['Ctrl+Z', tx('ביטול במפה (Ctrl+Y מחזיר)')]
      ]
    },
    {
      title: tx('מכל תוכנה'),
      rows: [[qn ? quickNoteLabel(qn) : '', qn ? tx('פתק מהיר לערימת הרעיונות (משנים בלשונית כתיבה)') : tx('פתק מהיר: כבוי (מפעילים בלשונית כתיבה)')]]
    }
  ]

  return (
    <section className="kb-page">
      <h3>{tx('קיצורי מקלדת')}</h3>
      <p className="lp-note">{tx('הקיצורים עובדים לפי מקום המקש, גם כשהמקלדת בעברית. בסוגריים: האות העברית שעל אותו מקש.')}</p>
      {groups.map((g) => (
        <div key={g.title} className="kb-group">
          <div className="set-sub">{g.title}</div>
          <table className="kb-table">
            <tbody>
              {g.rows.map(([k, what], i) => (
                <tr key={i}>
                  <td>{k ? <Keys combo={k} /> : '–'}</td>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  )
}
