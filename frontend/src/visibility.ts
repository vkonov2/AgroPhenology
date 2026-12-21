import { useLayoutEffect, useRef } from 'react'

/**
 * Контроль непрерывной видимости именно действия (не высоты страницы).
 * Нативный диалог делает фон инертным, но IntersectionObserver по-прежнему
 * видит его геометрически. Пока диалог открыт, время на фоне не учитываем.
 */
export function useExposure<T extends HTMLElement>(key: string | undefined, send: () => void) {
  const ref = useRef<T>(null)
  const callback = useRef(send)
  useLayoutEffect(() => {
    callback.current = send
  })
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || !key || typeof IntersectionObserver === 'undefined') return
    let visible = false
    let timer: number | undefined
    const active = () => {
      if (!visible || document.visibilityState !== 'visible') return false
      const modals = document.querySelectorAll('dialog[open]')
      return !modals.length || modals[modals.length - 1].contains(node)
    }
    function check() {
      if (!active()) {
        window.clearTimeout(timer)
        timer = undefined
      } else if (timer === undefined) {
        timer = window.setTimeout(() => {
          if (active()) callback.current()
        }, 1000)
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          visible = entry.isIntersecting && entry.intersectionRatio >= 0.5
          check()
        }
      },
      { threshold: [0, 0.5] },
    )
    observer.observe(node)
    const modals = new MutationObserver(check)
    modals.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    })
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
      observer.disconnect()
      modals.disconnect()
    }
  }, [key])
  return ref
}
