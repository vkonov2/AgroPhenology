import { useEffect, useRef, useState } from 'react'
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
  const needsSky = garden && !evening
  useEffect(() => {
    if (!garden) image.current = undefined
  }, [garden])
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
    if (pending) return
    if (needsSky) {
      setPending(true)
      let timer: number | undefined
      try {
        // Give the illustration a short head start. A stalled image must
        // never block access to the evening palette or the calendar.
        await Promise.race([
          prepare().decode(),
          new Promise<void>((ready) => {
            timer = window.setTimeout(ready, 160)
          }),
        ])
      } catch {
        image.current = undefined
      } finally {
        window.clearTimeout(timer)
        setPending(false)
      }
    }
    if (!ref.current) return
    if (paused || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      change(!evening)
      return
    }
    const rect = ref.current.getBoundingClientRect()
    const root = document.documentElement
    root.style.setProperty('--reveal-x', rect.left + rect.width / 2 + 'px')
    root.style.setProperty('--reveal-y', rect.top + rect.height / 2 + 'px')
    // Swap once while the browser holds the first frame. No scrolling or focus changes.
    document.startViewTransition(() => flushSync(() => change(!evening)))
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
