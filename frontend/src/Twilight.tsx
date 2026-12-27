import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

export function Twilight({
  evening,
  change,
  paused,
  garden,
}: {
  evening: boolean
  change: (value: boolean) => void
  paused: boolean
  garden: boolean
}) {
  const [pending, setPending] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  const image = useRef<HTMLImageElement | undefined>(undefined)
  const active = useRef<{ target: boolean; cancel: () => void; finish: () => void } | null>(null)
  const needsSky = garden && !evening
  useLayoutEffect(() => {
    if (!garden) image.current = undefined
    // Don't let a garden snapshot start or continue over a paused page or the calendar.
    active.current?.finish()
  }, [garden, paused])
  useLayoutEffect(() => () => active.current?.cancel(), [])
  function prepare() {
    if (!image.current) {
      const sky = new Image()
      sky.src = '/garden-evening.webp'
      image.current = sky
    }
    return image.current
  }
  useEffect(() => {
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', evening ? '#092536' : '#faf9f2')
    document.documentElement.style.colorScheme = evening ? 'dark' : 'light'
  }, [evening])

  async function toggle() {
    // Another click can precede both decode() and the browser's update callback.
    const target = !(active.current?.target ?? evening)
    active.current?.cancel()
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    if (target === evening || paused || !document.startViewTransition || motion.matches) {
      change(target)
      return
    }

    const controller = new AbortController()
    const { signal } = controller
    const root = document.documentElement
    let transition: ViewTransition | undefined
    let timer: number | undefined
    function cleanup() {
      controller.abort()
      root.style.removeProperty('view-transition-name')
      active.current = null
    }
    function cancel() {
      transition?.skipTransition()
      window.clearTimeout(timer)
      cleanup()
      setPending(false)
    }
    function finish() {
      cancel()
      change(target)
    }
    active.current = { target, cancel, finish }
    // A snapshot must yield immediately to the next interaction.
    function interrupt(event: Event) {
      if (!ref.current?.contains(event.target as Node)) finish()
    }
    for (const type of ['pointerdown', 'click', 'focusin', 'input', 'keydown'])
      document.addEventListener(type, interrupt, { capture: true, signal })
    motion.addEventListener('change', finish, { signal })

    if (needsSky) {
      setPending(true)
      try {
        // Give the illustration a short head start. A stalled image must
        // never block access to the evening palette or the calendar.
        await Promise.race([
          prepare().decode(),
          new Promise<void>((ready) => {
            timer = window.setTimeout(ready, 160)
            signal.addEventListener('abort', () => ready(), { once: true })
          }),
        ])
      } catch {
        if (!signal.aborted) image.current = undefined
      }
      if (signal.aborted) return
      window.clearTimeout(timer)
      setPending(false)
    }
    if (!ref.current) return cancel()
    const rect = ref.current.getBoundingClientRect()
    root.style.setProperty('--reveal-x', rect.left + rect.width / 2 + 'px')
    root.style.setProperty('--reveal-y', rect.top + rect.height / 2 + 'px')
    // Only the old page is a snapshot. The new page must remain hit-testable.
    try {
      transition = document.startViewTransition(() => {
        if (signal.aborted) return
        root.style.viewTransitionName = 'none'
        flushSync(() => change(target))
      })
      await transition.finished
    } finally {
      if (!signal.aborted) cleanup()
    }
  }
  return (
    <button
      ref={ref}
      className="time-toggle"
      aria-label="Вечерняя тема"
      aria-pressed={evening}
      aria-busy={pending}
      title={evening ? 'Вернуть дневную тему' : 'Включить вечернюю тему'}
      onPointerDown={needsSky ? prepare : undefined}
      onClick={toggle}
    >
      <span className="dial" aria-hidden>
        <span className="orb" />
        <svg viewBox="0 0 68 34" fill="none">
          <path d="M0 27Q20 20 37 25Q55 8 69 21V34H0Z" fill="currentColor" opacity=".45" />
          <path d="M0 30Q12 25 28 29Q50 31 69 22V34H0Z" fill="currentColor" />
          <path d="M51 10h8a3 3 0 0 0-5-1q-3-5-8 0h-4v2h9Z" fill="white" opacity={evening ? 0 : 0.8} />
          <path
            d="m13 6 1 3 3 1-3 1-1 3-1-3-3-1 3-1ZM23 16l1 2 2 1-2 1-1 2-1-2-2-1 2-1Z"
            fill="#fff5ce"
            opacity={evening ? 1 : 0}
          />
        </svg>
      </span>
    </button>
  )
}
