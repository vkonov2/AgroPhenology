import { useId } from 'react'
import './season-landscape.css'

// Keep the same house and orchard in view while the garden changes around them.
export function SeasonLandscape({ month }: { month: number }) {
  const season = ['winter', 'spring', 'summer', 'autumn'][Math.floor((month % 12) / 3)]
  const snow = season === 'winter'
  const id = useId()
  return (
    <svg className="season-landscape" aria-hidden focusable="false" viewBox="0 0 288 90" data-season={season}>
      <defs>
        <radialGradient id={id + 'sky'}>
          <stop stopColor="var(--glow)" stopOpacity=".78" />
          <stop offset="1" stopColor="var(--glow)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id + 'roof'} x2=".35" y2="1">
          <stop stopColor={snow ? '#fff' : '#f49953'} />
          <stop offset="1" stopColor={snow ? '#92b4d2' : '#b54e2b'} />
        </linearGradient>
        <linearGradient id={id + 'leaves'} x2=".85" y2=".6">
          <stop stopColor="var(--leaf)" />
          <stop offset="1" stopColor="var(--shade)" />
        </linearGradient>
      </defs>
      <ellipse cx="106" cy="45" rx="98" ry="45" fill={`url(#${id}sky)`} />
      <g key={month} className="sky-disc">
        <circle cx="85" cy="35" r="15" className="field-sun" fill={snow ? '#f5cb83' : '#ffba43'} />
        <path className="field-moon" fill="#ffefb8" d="M92 21a15 15 0 1 0 6 22A16 16 0 0 1 92 21" />
        <path d="M46 39q19-4 40-1-20 1-40 1M81 43q22-3 32-1-18 2-32 1" fill="#fffbeb" opacity=".8" />
      </g>
      <path
        d="M105 16q5-1 8 3 2-5 8-5-6 2-8 8-2-4-8-6M126 25q4-1 6 2 3-4 7-3-4 0-7 6-2-4-6-5"
        fill="var(--pine)"
      />
      <path d="M0 65Q52 32 95 52Q173 24 288 63L244 72H25" fill="var(--pine)" opacity=".32" />
      <path d="M0 66Q53 37 136 62L258 56L240 73H22" fill="var(--meadow)" />
      <path d="M25 67Q66 51 115 59Q57 54 25 67" fill="#fffadf" opacity=".76" />
      <g fill="var(--pine)">
        {[49, 64, 121, 233, 246].map((x, i) => (
          <path
            key={x}
            transform={`translate(${x} 66) scale(${[1, 0.6, 1.21, 1.3, 0.86][i]})`}
            d="M0-32Q-2-22-6-17L-3-18L-9-9L-5-10L-12 0H10L5-10L9-9L3-18L6-17Z"
          />
        ))}
      </g>
      <g className="cottage">
        <path d="M134 69V50L151 33L168 50V69" fill="#ffe2a1" />
        <path d="M168 50H194V68H168Z" fill="#d9a367" />
        <path d="M150 31L180 33L199 53L167 52Z" fill={`url(#${id}roof)`} />
        {snow && <path d="M151 31L180 33L199 53L167 52" stroke="#99624d" strokeWidth="1.8" fill="none" />}
        <path d="M130 53L150 32L170 53" fill="none" stroke="#8a4936" strokeWidth="4" />
        <path d="M130 50L150 29L170 50" fill="none" stroke="#fff4d9" strokeWidth="2.6" />
        <path d="M165 36V25H172V40Z" fill="#ac674b" />
        <path d="M163 25H174" stroke="#774437" strokeWidth="3" />
        <path d="M139 67V54H148V67" fill="#446b55" />
        <path
          d="M152 55h10v8h-10zM175 55h11v8h-11z"
          fill="var(--window)"
          stroke="#fff1d2"
          strokeWidth="1.7"
        />
        <circle cx="150" cy="45" r="3" fill="var(--window)" />
      </g>
      <path
        fill={`url(#${id}leaves)`}
        d="M192 43q-8-14 4-21 0-13 13-11 13-4 15 11 14 8 4 19-2 14-18 12-9 5-18-10"
      />
      <path fill="var(--leaf)" d="M193 40q-6-10 5-16 0-12 11-11 12-3 12 10-10-4-11 6-9-2-10 8" />
      <path fill="#724e37" d="M207 68l1-20-10-14 11 10 2-23 2 21 9-9-9 15 2 20" />
      {!snow && (
        <path
          d="M200 25h.2M209 18h.2M218 29h.2M227 34h.2M199 42h.2M216 48h.2"
          stroke="var(--fruit)"
          strokeWidth="4.3"
          strokeLinecap="round"
        />
      )}
      <path d="M0 66Q88 74 140 64T288 66Q151 102 0 66" fill="var(--meadow)" />
      <path d="M0 66Q54 59 134 77Q225 57 288 66Q167 105 0 66" fill="var(--shade)" opacity=".68" />
      <path d="M143 65Q92 72 135 84L154 84Q104 74 147 65" fill="#ffefd1" opacity=".85" />
      <path
        d="M76 62l48-1m-47 4 46-1M80 60v8m9-8v8m9-9v8m9-8v8m9-9v8"
        stroke="#fff7df"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M165 71q-1-12 10-8 3-8 12-2 9-11 18 2 7-3 10 4-28 1-50 4" fill="var(--pine)" />
      <path
        d="M78 75h.2m9-3h.2m9 6h.2m79-12h.2m9 2h.2m11-6h.2m20 9h.2"
        stroke="var(--fruit)"
        strokeWidth="3.6"
        strokeLinecap="round"
      />
    </svg>
  )
}
