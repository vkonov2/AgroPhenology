import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'

const cells = ['potato', 'apple', 'cucumber', 'onion', 'strawberry', 'tomato']

const orchard = ['winter_garlic', 'zucchini', 'pumpkin', 'pepper', 'gooseberry', 'currant', 'plum', 'pear']

/** The adjacent text names the crop. The illustrations stay decorative. */
export function Botanical({ cropId, sprouting }: { cropId: string; sprouting?: boolean }) {
  const leaves = sprouting && <i className="crop-leaves" />
  const cell = cells.indexOf(cropId)
  if (cell < 0) {
    const index = orchard.indexOf(cropId)
    if (index < 0) return <span aria-hidden="true" className="botanical unknown" />
    return (
      <span
        aria-hidden="true"
        className="botanical illustrated"
        data-crop={cropId}
        style={{ backgroundPosition: ((index % 4) * 100) / 3 + '% ' + Math.floor(index / 4) * 100 + '%' }}
      >
        {fruit[cropId as keyof typeof fruit]}
        {leaves}
      </span>
    )
  }
  return (
    <span
      aria-hidden="true"
      className="botanical"
      data-crop={cropId}
      style={{
        backgroundPosition: (cell % 3) * 50 + '% ' + Math.floor(cell / 3) * 100 + '%, center',
      }}
    >
      {leaves}
    </span>
  )
}

// Both pages use the same header. Keep the controls where they were on the
// first frame, then settle into the calendar's narrower margins.
function headerPositions() {
  return Array.from(document.querySelectorAll<HTMLElement>('.home .top > *'), (item) => ({
    item,
    box: item.getBoundingClientRect(),
  })).filter(({ box }) => box.width && box.top >= 0 && box.bottom <= innerHeight)
}

function settleHeader(previous: ReturnType<typeof headerPositions>) {
  const motions: Animation[] = []
  for (const { item, box } of previous) {
    if (!item.isConnected) continue
    const next = item.getBoundingClientRect()
    if (!next.width) continue
    const x = box.x - next.x + (box.width - next.width) / 2
    const y = box.y - next.y + (box.height - next.height) / 2
    if (Math.max(Math.abs(x), Math.abs(y), Math.abs(box.width - next.width)) < 1) continue
    const move = item.animate(
      [
        { transform: `translate(${x}px, ${y}px) scale(${box.width / next.width})` },
        { transform: 'none' },
      ],
      { duration: 275, easing: 'cubic-bezier(.21,.72,.26,1)' },
    )
    move.id = 'header-arrival'
    // A press that begins during the slide must end over the same control.
    const listener = new AbortController()
    const { signal } = listener
    const release = () => {
      if (move.playState === 'paused') move.play()
    }
    item.addEventListener('pointerdown', () => {
      // pause() alone can advance one more frame beyond the hit test.
      const time = move.currentTime
      move.pause()
      move.currentTime = time
    }, { signal })
    window.addEventListener('pointerup', release, { capture: true, signal })
    window.addEventListener('pointercancel', release, { capture: true, signal })
    window.addEventListener('blur', release, { signal })
    const done = () => listener.abort()
    void move.finished.then(done, done)
    motions.push(move)
  }
  return motions
}

export function usePlantArrival(cropId: string | undefined, paused: boolean) {
  const origin = useRef<{ box: DOMRect; header: ReturnType<typeof headerPositions> } | undefined>(undefined)
  useLayoutEffect(() => {
    const start = origin.current
    origin.current = undefined
    if (!cropId || !start || paused) return
    const from = start.box
    const plant = document.querySelector<HTMLElement>('.context .pair .botanical')
    const planner = plant?.closest<HTMLElement>('.planner')
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    if (!plant || !planner || reduce.matches || !plant.animate) return
    planner.dataset.arrival = 'plant'
    const to = plant.getBoundingClientRect()
    if (!to.width) return
    const x = from.x - to.x + (from.width - to.width) / 2
    const y = from.y - to.y + (from.height - to.height) / 2
    const scale = from.width / to.width
    const arrival = plant.animate(
      [
        { transform: 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ') rotate(-7deg)' },
        {
          transform: 'translate(' + (x * 0.62 - 18) + 'px,' + y * 0.51 + 'px) scale(.82) rotate(4deg)',
          offset: 0.5,
        },
        { transform: 'translate(0,0) scale(1.04) rotate(0)', offset: 0.85 },
        { transform: 'none' },
      ],
      { duration: 330, easing: 'cubic-bezier(.25,.4,.3,1)' },
    )
    arrival.id = 'plant-arrival'
    const header = settleHeader(start.header)
    const stop = () => {
      arrival.cancel()
      for (const movement of header) movement.cancel()
    }
    reduce.addEventListener('change', stop)
    return () => {
      reduce.removeEventListener('change', stop)
      stop()
    }
  }, [cropId, paused])
  return () => {
    if (paused || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const box = document.querySelector('.choice .input-wrap > .botanical')?.getBoundingClientRect()
    if (box && box.width > 0 && box.top >= 0 && box.bottom <= innerHeight)
      origin.current = { box, header: headerPositions() }
  }
}

// Each visible copy needs its own paint server, including the same crop in a popup and in the field.
function CropIcon({ tones, children }: { tones: [string, string, string]; children: ReactNode }) {
  const gradient = useId()
  return (
    <svg viewBox="0 0 64 64" width="100%" height="100%" strokeLinejoin="round" strokeLinecap="round">
      <defs>
        <radialGradient id={gradient} cx="30%" cy="24%" r="80%">
          <stop stopColor={tones[0]} />
          <stop offset=".58" stopColor={tones[1]} />
          <stop offset="1" stopColor={tones[2]} />
        </radialGradient>
      </defs>
      <ellipse cx="32" cy="55" rx="18" ry="3" fill="#82480b" opacity=".1" />
      <g fill={`url(#${gradient})`}>{children}</g>
    </svg>
  )
}

const leaf = (
  <>
    <path d="M0 0Q5-15 22-10Q15 6 0 0" fill="#44762b" />
    <path d="M0 0Q6-15 22-10Q9-6 0 0" fill="#8dab36" />
    <path d="M0 0Q11-8 17-9" stroke="#ccdf76" fill="none" />
  </>
)

export const fruit = {
  winter_garlic: (
    <CropIcon tones={['#fffdf7', '#f7e6e3', '#b989ac']}>
      <path d="M33 25L27 6l8-2 2 22" fill="#c59f61" />
      <path d="M32 18L30 6" stroke="#ffe8b6" strokeWidth="2" />
      <path d="M24 50l-5 5m10-4-3 6m6-6v8m4-8 4 6m0-7 6 5" stroke="#a57f48" strokeWidth="1.6" />
      <g stroke="#9e6580" strokeWidth="1.2">
        <path d="M30 16C28 25 6 23 8 41Q10 55 31 51Q55 56 56 40C57 25 39 25 36 16" />
        <path d="M31 17C31 24 11 31 17 47Q21 55 34 52Q49 55 49 40C48 28 37 25 35 17" />
        <path d="M33 21C30 30 18 42 27 52Q32 56 38 52C46 44 35 30 33 21" />
      </g>
    </CropIcon>
  ),
  zucchini: (
    <CropIcon tones={['#bbce5a', '#498535', '#15532c']}>
      <g transform="rotate(39 32 32)">
        <path d="M26 16L26 4l9-1 1 11-2 5" fill="#6d8d27" />
        <path d="M30 5l1 9" stroke="#bed17a" strokeWidth="2" />
        <path d="M30 12C18 13 17 50 24 55Q33 62 44 54C50 46 36 35 37 18Q38 11 30 12Z" stroke="#36652b" />
        <path
          d="M28 17Q21 37 28 52M32 17Q31 36 39 51"
          fill="none"
          stroke="#def09a"
          opacity=".76"
          strokeWidth="1.8"
        />
        <path d="M29 56q6-4 11 0l-4 3Z" fill="#be8c3c" />
      </g>
    </CropIcon>
  ),
  pumpkin: (
    <CropIcon tones={['#ffda56', '#ff9123', '#bf4f0e']}>
      <path d="M32 23Q35 11 24 8L29 4Q38 10 36 23" fill="#585c23" />
      <g transform="translate(33 17) rotate(-5)">{leaf}</g>
      {[17, 47, 24, 40, 32].map((x) => (
        <ellipse
          key={x}
          cx={x}
          cy={36}
          rx={x === 32 ? 10 : 11}
          ry={20 - Math.abs(32 - x) / 3}
          stroke="#b6550f"
        />
      ))}
      <path d="M27 24Q24 29 25 36" stroke="#ffeca1" strokeWidth="2" fill="none" />
    </CropIcon>
  ),
  pepper: (
    <CropIcon tones={['#ff8b4d', '#ed3120', '#9c1a17']}>
      <path d="M11 28C11 13 27 15 32 20C56 10 56 26 51 39Q46 56 38 52Q19 60 15 44Z" />
      <path d="M22 30C19 16 41 13 42 29L40 48Q40 56 32 56C19 57 24 40 22 30Z" />
      <path
        d="M20 22Q14 24 17 32M27 27Q25 32 27 39"
        stroke="#ffdcaa"
        strokeWidth="2.6"
        opacity=".75"
        fill="none"
      />
      <path d="M21 20Q35 17 25 7L31 5Q37 10 35 16L46 21L36 20L30 25L29 21Z" fill="#43732e" />
      <path d="M29 8Q33 12 32 18" stroke="#9ab636" strokeWidth="2" fill="none" />
    </CropIcon>
  ),
  gooseberry: (
    <CropIcon tones={['#eef895', '#a8c94e', '#608328']}>
      <path d="M20 27Q20 10 34 14Q41 15 42 23" fill="none" stroke="#6b7424" strokeWidth="2" />
      <g transform="translate(30 15) scale(-1 1)">{leaf}</g>
      <g transform="translate(30 15) rotate(15)">{leaf}</g>
      {[21, 43].map((x) => (
        <g key={x} transform={`rotate(${x - 32} ${x} 37)`}>
          <ellipse cx={x} cy={37} rx={13} ry={16} stroke="#728f26" />
          <ellipse cx={x} cy={37} rx={6} ry={16} stroke="#e9f4ab" strokeWidth="1.5" fill="none" />
          <path d={`M${x - 3} 54q3-4 6 0m-3 0v2`} stroke="#69432b" fill="none" strokeWidth="2" />
        </g>
      ))}
    </CropIcon>
  ),
  currant: (
    <CropIcon tones={['#9881a5', '#453958', '#19162c']}>
      <path d="M36 51Q29 23 31 7M32 18L14 28M34 33L45 40" stroke="#695a32" strokeWidth="2" fill="none" />
      <path d="M30 17Q16 22 8 12l6-1-2-5 6 1 1-4Q29 5 30 17" fill="#60862a" />
      <g transform="translate(31 16) rotate(15)">{leaf}</g>
      {[
        [32, 34],
        [15, 28],
        [28, 22],
        [40, 27],
        [24, 41],
        [45, 41],
        [35, 51],
      ].map(([x, y]) => (
        <g key={x}>
          <circle cx={x} cy={y} r={8.5} />
          <circle cx={x - 3} cy={y - 3} r="1.6" fill="#f3e5ff" opacity=".8" />
          <circle cx={x + 2} cy={y + 6} r="1.7" fill="#180d19" />
        </g>
      ))}
    </CropIcon>
  ),
  plum: (
    <CropIcon tones={['#a59ac7', '#56478d', '#35174d']}>
      <path d="M33 23Q30 13 37 6" stroke="#735020" strokeWidth="3" fill="none" />
      <g transform="translate(33 13) rotate(32)">{leaf}</g>
      <g transform="rotate(17 32 36)">
        <ellipse cx="32" cy="36" rx="19" ry="21" />
        <path d="M32 16Q20 32 32 56" fill="none" stroke="#382558" strokeWidth="2" />
        <path d="M23 23Q17 28 18 36" fill="none" stroke="#e6d3ff" strokeWidth="2.5" opacity=".7" />
      </g>
    </CropIcon>
  ),
  pear: (
    <CropIcon tones={['#fff48c', '#ecc332', '#c47019']}>
      <path d="M34 22Q32 11 38 5" fill="none" stroke="#6e5029" strokeWidth="3" />
      <g transform="translate(34 14) scale(-1 1)">{leaf}</g>
      <path d="M23 25Q25 14 34 15Q42 15 43 24C44 34 55 36 51 47Q47 58 32 56Q14 58 13 45C12 35 22 33 23 25Z" />
      <path d="M25 33Q17 40 20 46" stroke="#fff9bc" strokeWidth="3.6" fill="none" />
      <path
        d="M38 27h.1M44 37h.1M37 39h.1M43 47h.1M31 49h.1M26 46h.1"
        stroke="#97561b"
        strokeWidth="1.7"
        fill="none"
      />
    </CropIcon>
  ),
}
