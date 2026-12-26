import { useLayoutEffect, useRef } from 'react'

const cells = ['potato', 'apple', 'cucumber', 'onion', 'strawberry', 'tomato']

/** A single locally served plate. The adjacent text names the crop. */
export function Botanical({ cropId }: { cropId: string }) {
  const cell = cells.indexOf(cropId)
  if (cell < 0)
    return (
      <span aria-hidden="true" className="botanical illustrated" data-crop={cropId}>
        <svg viewBox="0 0 64 64" width="100%" height="100%">
          {fruit[cropId as keyof typeof fruit]}
        </svg>
      </span>
    )
  return (
    <span
      aria-hidden="true"
      className="botanical"
      data-crop={cropId}
      style={{
        backgroundPosition: (cell % 3) * 50 + '% ' + Math.floor(cell / 3) * 100 + '%, center',
      }}
    />
  )
}

// Match the selected plant in the form to its new position in the calendar.
// The actual header is animated once. There is no snapshot overlay or blocked click.
export function usePlantArrival(cropId: string | undefined, paused: boolean) {
  const origin = useRef<DOMRect | undefined>(undefined)
  useLayoutEffect(() => {
    const from = origin.current
    origin.current = undefined
    if (!cropId || !from || paused) return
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
    const stop = () => arrival.cancel()
    reduce.addEventListener('change', stop)
    return () => {
      reduce.removeEventListener('change', stop)
      stop()
    }
  }, [cropId, paused])
  return () => {
    if (paused || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const box = document.querySelector('.choice .input-wrap > .botanical')?.getBoundingClientRect()
    if (box && box.width > 0 && box.top >= 0 && box.bottom <= innerHeight) origin.current = box
  }
}

// Для новых культур рисуем силуэт плода на той же круглой подложке.
const fruit = {
  winter_garlic: (
    <g fill="#e1cbe8" stroke="#875f98" strokeWidth="1.5">
      <path d="M32 9 Q30 23 19 29 C4 37 10 54 28 53 L38 53 C58 53 60 34 44 29 Q36 25 36 9Z" />
      <path fill="#fffdf7" d="M33 18 C28 31 16 31 20 46 Q25 58 34 52 Q49 55 48 40 C47 32 37 32 33 18Z" />
      <path fill="#f3e5fb" d="M33 26 Q21 50 33 54 Q44 50 33 26Z" />
    </g>
  ),
  zucchini: (
    <g transform="rotate(42 32 32)">
      <path fill="#639d47" d="M28 13 L25 4 L34 4 L36 14Z" />
      <path fill="#316644" d="M27 11 C18 17 20 46 25 54 Q37 62 45 52 C45 39 34 27 37 13Z" />
      <path fill="none" stroke="#b6ce72" strokeWidth="3" strokeLinecap="round" d="M28 16 Q23 35 31 51" />
    </g>
  ),
  pumpkin: (
    <g>
      <path d="M33 20 Q33 10 25 9" stroke="#5d7430" strokeWidth="6" fill="none" />
      {[21, 43, 32].map((x) => (
        <ellipse
          key={x}
          cx={x}
          cy={35}
          rx={13}
          ry={x === 32 ? 18 : 16}
          fill={x === 32 ? '#ffa72f' : '#e9741d'}
          stroke="#d06319"
          strokeWidth="1.4"
        />
      ))}
    </g>
  ),
  pepper: (
    <g>
      <path fill="#d73624" d="M15 28 C16 12 41 14 46 19 C57 26 49 40 45 51 Q40 57 32 51 Q19 57 17 44Z" />
      <path d="M24 25 Q20 34 25 44" stroke="#ff9764" strokeWidth="4" fill="none" strokeLinecap="round" />
      <path fill="#43833d" d="M25 19 Q35 14 27 6 L35 5 L38 16 L46 21 L35 20 L31 24Z" />
    </g>
  ),
  gooseberry: (
    <g>
      <path fill="#478a41" d="M36 21 Q20 20 18 6 Q31 7 36 16 Q46 8 55 12 Q50 23 36 21" />
      {[23, 42].map((x) => (
        <g key={x} transform={'rotate(' + (x - 33) + ' ' + x + ' 37)'}>
          <ellipse cx={x} cy={37} rx={13} ry={16} fill="#97b745" stroke="#628c2d" strokeWidth="1.6" />
          <ellipse cx={x} cy={37} rx={5} ry={16} stroke="#dce695" strokeWidth="2" fill="none" />
          <circle cx={x} cy={53} r="2" fill="#6b4d2e" />
        </g>
      ))}
    </g>
  ),
  currant: (
    <g>
      <path fill="#4a8637" d="M36 20 Q17 25 12 9 Q23 5 31 13 Q40 4 52 11 Q47 23 36 20" />
      {[
        [21, 29],
        [37, 25],
        [46, 39],
        [29, 41],
        [36, 52],
      ].map(([x, y]) => (
        <g key={x}>
          <circle cx={x} cy={y} r={9} fill="#4b365f" stroke="#2d263e" strokeWidth="1.6" />
          <circle cx={x - 3} cy={y - 3} r="3" fill="#aaa0cf" />
        </g>
      ))}
    </g>
  ),
  plum: (
    <g transform="rotate(22 32 32)">
      <path fill="#508945" d="M31 19 Q40 4 52 7 Q51 19 31 19" />
      <ellipse cx="32" cy="37" rx="18" ry="21" fill="#59488b" />
      <path d="M32 17 Q18 35 31 56" fill="none" stroke="#362c61" strokeWidth="2" />
      <ellipse cx="39" cy="30" rx="5" ry="8" fill="#9985ca" />
    </g>
  ),
  pear: (
    <g>
      <path fill="#507137" d="M33 18 Q32 3 19 7 Q19 16 32 18 L36 6 L39 8 L36 18Z" />
      <path
        d="M25 24 Q26 14 34 15 Q41 15 42 23 C43 31 55 36 51 46 Q48 58 32 56 Q14 57 14 44 C13 36 23 31 25 24Z"
        fill="#e6bf38"
      />
      <path
        d="M29 27 C28 34 18 38 21 45"
        stroke="#fff195"
        strokeWidth="5"
        fill="none"
        strokeLinecap="round"
      />
    </g>
  ),
}
