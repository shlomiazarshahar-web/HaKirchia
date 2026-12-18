import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

/**
 * Round 21 (toolbars): a bar that has to stay on one line at any window width, DPI and interface
 * language. When its buttons do not fit, it steps through "levels" (the bar's CSS hides labels,
 * narrows lists...) until they do: level 0 is the full bar. Measured before paint, so no level is
 * seen flickering. `key` names what is in the bar now (screen, language...): a new key starts over.
 */
export function useFit(ref: RefObject<HTMLElement | null>, max: number, key: string): number {
  const [level, setLevel] = useState(0)
  const [seen, setSeen] = useState(key)
  if (seen !== key) {
    setSeen(key)
    setLevel(0)
  }
  // every render: the buttons may have changed (a label that grew, a button that appeared)
  useLayoutEffect(() => {
    const el = ref.current
    if (el && level < max && el.scrollWidth > el.clientWidth + 1) setLevel(level + 1)
  })
  // a wider or narrower window: start again from the full bar
  const width = useRef(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    width.current = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - width.current) < 1) return
      width.current = el.clientWidth
      setLevel(0)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return level
}

/** The classes of a bar at a fit level: fit1 … fitN, so the CSS of each level adds to the ones before */
export const fitClass = (level: number): string => Array.from({ length: level }, (_, i) => ` fit${i + 1}`).join('')
