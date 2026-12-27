import { memo, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { Balloon } from './Balloon'
import { GardenCat } from './GardenCat'
import { SeasonLandscape } from './SeasonLandscape'

// Keep the glints in the open sky, clear of the headline and the form.
const stars = [
  [3, 18],
  [16, 13],
  [22, 21],
  [7, 31],
  [12, 24],
  [5, 40],
  [13, 48],
  [30, 7],
  [36, 12],
  [46, 5],
  [53, 10],
  [62, 4],
  [70, 13],
  [77, 9],
  [82, 17],
  [93, 14],
  [96, 24],
  [79, 36],
  [89, 39],
  [97, 44],
]

function Clouds() {
  return (
    <svg className="clouds" viewBox="0 0 300 88" fill="white" focusable="false">
      <path
        opacity=".66"
        d="M1 67q14-9 42-10Q57 37 81 44c10-15 24-19 39-16 20-34 75-24 85 8q28-6 39 15 31-4 55 15c-92-4-193 15-298 1"
      />
      <path
        opacity=".55"
        d="M42 59q22-10 42-6 17-28 47-17 20-39 60-16-37-12-52 29Q111 31 94 58l-52 1"
      />
      <path opacity=".75" d="M92 80q54-9 153-5-94 8-153 5M240 38q28-8 51-1l-51 1" />
    </svg>
  )
}

function NorthernLights() {
  return (
    <svg className="northern-lights" viewBox="0 0 900 190" preserveAspectRatio="none" focusable="false">
      <defs>
        <linearGradient id="sky-veil" x2="0" y2="1">
          <stop stopColor="#5596ec" stopOpacity="0" />
          <stop offset=".58" stopColor="#4dd8e1" stopOpacity=".16" />
          <stop offset=".94" stopColor="#64f8b8" stopOpacity=".65" />
          <stop offset="1" stopColor="#98ffe0" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g fill="url(#sky-veil)">
        <path d="M0-80H900V35C685 100 635 185 405 112S141 58 0 169Z" />
        <path opacity=".54" d="M0-45H900V126C634 13 538 188 284 99Q98 35 0 97Z" />
      </g>
    </svg>
  )
}

function Butterfly({ blue = false }: { blue?: boolean }) {
  return (
    <div className={'butterfly ' + (blue ? 'blue' : 'amber')}>
      {['left', 'right'].map((side) => (
        <div key={side} className={'half ' + side}>
          <div className="wing">
            <svg viewBox="0 0 40 60">
              <path
                d="M40 36C27 12 12 1 5 4c-6 3 2 24 14 29C1 42 21 66 40 42Z"
                stroke="#493529"
                strokeWidth="3"
              />
              <path
                d="M9 10Q22 15 34 31Q15 26 9 10M18 40Q26 38 35 42Q22 55 18 40"
                fill="#fffdf3"
                opacity=".6"
              />
              <path
                d="M6 9Q14 31 39 36L19 33M15 38L39 37M24 50L37 39"
                stroke="#633918"
                strokeWidth="1.7"
                fill="none"
              />
              <path
                d="M6 8l5 11M17 48l5 4"
                stroke="white"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeDasharray=".5 5"
              />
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

export const Garden = memo(function Garden({ evening, paused }: { evening: boolean; paused: boolean }) {
  const light = useRef<HTMLDivElement>(null)
  const flight = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const glow = light.current
    const balloon = flight.current
    if (!glow || !balloon) return
    // Keep the current frame of a pointer glide when pause is pressed.
    // CSS animation-play-state only affects keyframes, not transitions.
    for (const layer of [glow, balloon]) {
      for (const slide of layer.getAnimations()) {
        if (paused) slide.pause()
        else if (slide.playState === 'paused') slide.play()
      }
    }
    if (paused) return
    const motion = matchMedia('(prefers-reduced-motion: no-preference) and (any-pointer: fine)')
    let frame: number | undefined
    let point: PointerEvent
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || (e.target instanceof Element && e.target.closest('dialog'))) return
      point = e
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        glow.style.transform = `translate3d(${point.pageX}px,${point.pageY}px,0)`
        // Move only the small foreground layer. Its slow drift runs independently.
        const x = (0.5 - point.clientX / innerWidth) * 18
        const y = (0.5 - point.clientY / innerHeight) * 8
        balloon.style.transform = `translate3d(${x}px,${y}px,0)`
      })
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
    }
    const sync = () => {
      if (motion.matches) window.addEventListener('pointermove', move, { passive: true })
      else stop()
    }
    sync()
    motion.addEventListener('change', sync)
    return () => {
      motion.removeEventListener('change', sync)
      stop()
    }
  }, [paused])
  return (
    <div className="landscape" aria-hidden>
      <div className="sky" />
      {evening ? (
        <NorthernLights />
      ) : (
        <div className="cloud-bank">
          <Clouds />
          <Clouds />
        </div>
      )}
      {evening && (
        <div className="constellation">
          {stars.map(([x, y], i) => (
            <i
              key={i}
              style={{
                left: x + '%',
                // On short screens keep a small, irregular gap below the masthead.
                top: `max(${y}%, ${68 + ((i * 13) % 31)}px)`,
                animationDelay: -i * 0.91 + 's',
              }}
            />
          ))}
          <span className="meteor" />
        </div>
      )}
      <div className="sunlight" ref={light} />
      <div className="sun">
        {!evening && <i className="sunbeams" />}
        <div />
      </div>
      <div className="flight" ref={flight}>
        <Balloon />
      </div>
      <div className="painting">
        <SeasonLandscape month={7} />
      </div>
      <div className="garden-friend">
        <GardenCat />
        {!evening && <Butterfly />}
      </div>
      {!evening && (
        <>
          <div className="flock">
            {[0, 1, 2].map((i) => (
              <svg key={i} viewBox="0 0 60 32">
                <path d="M1 5Q17 2 30 19Q41 3 59 3Q43 9 33 23l1 7-4-3-4 3 1-7Q16 10 1 5" />
              </svg>
            ))}
          </div>
          <Butterfly blue />
        </>
      )}
      <div className="motes">
        {Array.from({ length: 11 }, (_, i) => (
          <i
            key={i}
            style={
              {
                '--x': ((i * 37 + 3) % 96) + '%',
                '--y': ((i * 7 + 3) % 20) + '%',
                '--delay': -i * 1.9 + 's',
              } as CSSProperties
            }
          />
        ))}
      </div>
    </div>
  )
})
