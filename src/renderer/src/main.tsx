import { createRoot } from 'react-dom/client'
import './fonts'
import './styles.css'
import App from './App'
import { runPrint } from './print'
import { QuickNote } from './components/QuickNote'

import { getLocale, tx, uiDir } from '@shared/i18n'

// Feature 39: the interface language and its direction (Hebrew right to left, English and Russian left to right)
document.documentElement.lang = getLocale()
document.documentElement.dir = uiDir()
document.documentElement.classList.toggle('ltr-ui', uiDir() === 'ltr')
document.title = tx('הכריכייה')

// The same page also serves the hidden print window of the PDF export (feature 16)
if (location.hash === '#print') void runPrint()
// feature 70: the small quick note window
else if (location.hash === '#quicknote') createRoot(document.getElementById('root')!).render(<QuickNote />)
else createRoot(document.getElementById('root')!).render(<App />)
