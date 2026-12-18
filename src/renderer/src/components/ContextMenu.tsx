// Round 3.3: the right-click menu, drawn in the app's own design (right-aligned, icons, dark mode).
// Main builds the items (spelling, synonyms, background pages…) and keeps what each does; this draws
// them where the mouse was and sends back the id of the one picked. The menu never takes the focus,
// so the editor keeps its selection for cut/copy and for replacing a misspelled word.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CtxMenu, CtxMenuItem } from '@shared/types'
import { Icon } from './Icons'
import { api } from '../api'

export function ContextMenu() {
  const [menu, setMenu] = useState<CtxMenu | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number; subLeft: boolean } | null>(null)
  const [active, setActive] = useState<string | null>(null)
  const [openSub, setOpenSub] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(
    () =>
      api.onContextMenu((m) => {
        setMenu(m)
        setPos(null)
        setActive(null)
        setOpenSub(null)
      }),
    []
  )

  const close = (id = ''): void => {
    setMenu(null)
    api.contextPick(id)
  }

  // Place it so it stays on screen: in a right-to-left window the menu opens to the left of the mouse
  useLayoutEffect(() => {
    if (!menu || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    const rtl = getComputedStyle(ref.current).direction === 'rtl'
    const W = window.innerWidth
    const H = window.innerHeight
    let x = rtl ? menu.x - r.width : menu.x
    if (x < 4) x = rtl ? Math.min(menu.x, W - r.width - 4) : 4
    if (x + r.width > W - 4) x = Math.max(4, W - r.width - 4)
    let y = menu.y
    if (y + r.height > H - 4) y = Math.max(4, H - r.height - 4)
    // the submenu opens away from the window's edge
    const subLeft = rtl ? x > 200 : x + r.width + 200 > W
    setPos({ x, y, subLeft })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    const away = () => close()
    window.addEventListener('mousedown', down, true)
    window.addEventListener('blur', away)
    window.addEventListener('resize', away)
    window.addEventListener('wheel', away, { passive: true })
    return () => {
      window.removeEventListener('mousedown', down, true)
      window.removeEventListener('blur', away)
      window.removeEventListener('resize', away)
      window.removeEventListener('wheel', away)
    }
  }, [menu])

  // Keyboard: arrows move, Enter picks, Escape closes (the editor keeps the focus, so we listen on the window)
  useEffect(() => {
    if (!menu) return
    const key = (e: KeyboardEvent) => {
      const top = menu.items.filter((i) => !i.sep && !i.disabled)
      const sub = openSub ? (menu.items.find((i) => i.id === openSub)?.sub ?? []).filter((i) => !i.sep && !i.disabled) : null
      const list = sub ?? top
      const at = list.findIndex((i) => i.id === active)
      const rtl = ref.current ? getComputedStyle(ref.current).direction === 'rtl' : true
      const intoSub = rtl ? 'ArrowLeft' : 'ArrowRight'
      const outSub = rtl ? 'ArrowRight' : 'ArrowLeft'
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowDown') setActive(list[(at + 1) % list.length]?.id ?? null)
      else if (e.key === 'ArrowUp') setActive(list[(at - 1 + list.length) % list.length]?.id ?? null)
      else if (e.key === intoSub && !sub) {
        const it = top[at]
        if (it?.sub) {
          setOpenSub(it.id!)
          setActive(it.sub.find((s) => !s.sep && !s.disabled)?.id ?? null)
        }
      } else if (e.key === outSub && sub) {
        setActive(openSub)
        setOpenSub(null)
      } else if (e.key === 'Enter') {
        const it = list[at]
        if (it?.sub) {
          setOpenSub(it.id!)
          setActive(it.sub.find((s) => !s.sep && !s.disabled)?.id ?? null)
        } else if (it) close(it.id)
      } else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [menu, active, openSub])

  if (!menu) return null

  const row = (it: CtxMenuItem, i: number, inSub: boolean) => {
    if (it.sep) return <div key={`s${i}`} className="msep" />
    const cls = [it.bold ? 'cbold' : '', active === it.id ? 'cact' : ''].filter(Boolean).join(' ')
    const button = (
      <button
        key={it.id}
        className={cls}
        disabled={it.disabled}
        tabIndex={-1}
        onMouseEnter={() => {
          setActive(it.id ?? null)
          if (!inSub) setOpenSub(it.sub ? it.id! : null)
        }}
        onClick={() => {
          if (it.sub) setOpenSub(it.id!)
          else close(it.id)
        }}
      >
        <span className="cicon">{it.icon ? <Icon name={it.icon} /> : null}</span>
        <span className="grow">{it.label}</span>
        {it.accel ? <span className="caccel">{it.accel}</span> : null}
        {it.sub ? <Icon name="down" /> : null}
      </button>
    )
    if (!it.sub) return button
    return (
      <div key={it.id} className={'msub' + (pos && !pos.subLeft ? ' to-right' : '') + (openSub === it.id ? ' open' : '')}>
        {button}
        <div className="submenu">{it.sub.map((s, j) => row(s, j, true))}</div>
      </div>
    )
  }

  return (
    <div
      ref={ref}
      className="menu ctxmenu"
      role="menu"
      style={{ left: pos?.x ?? menu.x, top: pos?.y ?? menu.y, visibility: pos ? 'visible' : 'hidden' }}
      // keep the focus (and the selection) in the editor
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.items.map((it, i) => row(it, i, false))}
    </div>
  )
}
