// Round 3.3: connect Claude Desktop to the book (read only), in the settings' Claude tab
import { tx } from '@shared/i18n'
import { useEffect, useState } from 'react'
import type { DesktopState } from '@shared/types'
import { api } from '../api'

export function DesktopSection() {
  const [st, setSt] = useState<DesktopState | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  useEffect(() => {
    void api.desktopStatus().then((r) => r.ok && r.value && setSt(r.value))
  }, [])
  const run = async (on: boolean) => {
    setBusy(true)
    setMsg(null)
    const r = on ? await api.desktopConnect() : await api.desktopDisconnect()
    setBusy(false)
    if (!r.ok || !r.value) return setMsg({ text: r.error ?? tx('לא הצליח'), error: true })
    setSt(r.value)
    setMsg({ text: on ? tx('מחובר. עכשיו סוגרים את Claude Desktop לגמרי (גם מהמגש ליד השעון) ופותחים אותו שוב.') : tx('נותק. כדי ש־Claude Desktop ירגיש בזה, סוגרים ופותחים אותו שוב.') })
  }
  return (
    <section>
      <h3>{tx('Claude Desktop קורא את הספר')}</h3>
      <div className="set-row">
        <span className={st?.connected ? 'cc-ok' : undefined}>{!st ? tx('בודק…') : st.connected ? tx('מחובר') : st.installed ? tx('לא מחובר') : tx('Claude Desktop לא נמצא במחשב הזה')}</span>
        <span className="grow" />
        {st && !st.connected && (
          <button className="ib" disabled={busy} onClick={() => void run(true)}>
            {tx('חיבור')}
          </button>
        )}
        {st?.connected && (
          <button className="ib" disabled={busy} onClick={() => void run(false)}>
            {tx('ניתוק')}
          </button>
        )}
      </div>
      {msg && <p className={msg.error ? 'err' : 'lp-note'}>{msg.text}</p>}
      <p className="lp-note">
        {tx('אחרי החיבור אפשר לכתוב בצ׳אט של Claude Desktop, למשל "תקרא את פרק 3" או "מה כתוב בדף של נועה?". Claude רואה את הספר שנפתח לאחרונה בהכריכייה (או ספר אחר מהמדף, לפי שם): רשימת פרקים, טקסט של פרק, חיפוש, דפי רקע, מילון מונחים וספר ההמשכיות. הוא קורא בלבד ולא משנה כלום בספר.')}
      </p>
    </section>
  )
}
