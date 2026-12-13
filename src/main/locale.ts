// Feature 39: the interface language is read before any other part of the app loads, so texts that
// are prepared when a module loads (labels, menus) are already in the right language.
// It is kept only in this computer's settings.json; changing it restarts the app.
import { app } from 'electron'
import { readFileSync } from 'fs'
import { join } from 'path'
import { setLocale } from '../shared/i18n'

try {
  setLocale(JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf8')).language)
} catch {
  setLocale('he')
}
