import { useEffect, useRef, type CSSProperties } from 'react'

function Butterfly({ blue = false }: { blue?: boolean }) {
  return (
    <div className={'butterfly ' + (blue ? 'blue' : 'amber')}>
      {['left', 'right'].map((side) => (
        <div key={side} className={'half ' + side}>
          <div className="wing">
            <svg viewBox="0 0 40 60">
              <path d="M40 36C18-6-7-9 7 21q3 8 13 12c-24 8 6 36 20 7Z" stroke="#423329" strokeWidth="2" />
              <path d="M8 5q-2 19 25 25Q18 8 8 5M18 40q-1 12 14 3Z" fill="white" opacity=".52" />
              <path d="M5 8q-1 16 16 22L7 6M14 38q0 13 12 13l-12-16Z" fill="#493a25" />
            </svg>
          </div>
        </div>
      ))}
      <svg className="body" viewBox="0 0 80 60">
        <path
          d="M40 53V29l-6-10m6 10 6-10"
          fill="none"
          stroke="#312e20"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      </svg>
    </div>
  )
}

/** A pointer moves the light on its own layer. No layout reads while the pointer moves. */
export function Garden() {
  const light = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    const move = (e: PointerEvent) => {
      if (reduce.matches || e.pointerType !== 'mouse' || light.current?.closest('.paused')) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (light.current) light.current.style.transform = `translate3d(${e.clientX}px,${e.clientY}px,0)`
      })
    }
    window.addEventListener('pointermove', move, { passive: true })
    return () => {
      window.removeEventListener('pointermove', move)
      cancelAnimationFrame(frame)
    }
  }, [])
  return (
    <div className="landscape" aria-hidden>
      <div className="sky" />
      <div className="constellation">
        {Array.from({ length: 42 }, (_, i) => (
          <i
            key={i}
            style={{
              left: ((i * 73.67 + 7) % 99) + '%',
              top: ((i * i * 23.18 + 4) % 74) + '%',
              animationDelay: -i * 0.91 + 's',
            }}
          />
        ))}
        <span className="meteor" />
      </div>
      <div className="sunlight" ref={light} />
      <div className="sun">
        <div />
      </div>
      <div className="painting" />
      <div className="flock">
        {[0, 1, 2].map((i) => (
          <svg key={i} viewBox="0 0 60 32">
            <path d="M1 4Q18 3 30 23Q40 4 59 3Q43 9 30 29Q15 7 1 4" />
          </svg>
        ))}
      </div>
      <Butterfly />
      <Butterfly blue />
      <div className="motes">
        {Array.from({ length: 17 }, (_, i) => (
          <i
            key={i}
            style={
              {
                '--x': ((i * 47) % 99) + '%',
                '--y': ((i * 13) % 31) + '%',
                '--delay': -i * 1.7 + 's',
              } as CSSProperties
            }
          />
        ))}
      </div>
    </div>
  )
}
