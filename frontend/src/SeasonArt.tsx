import { useId } from 'react'
import { fruit } from './Botanical'

/** Reuse the crop picker drawings in the basket, including the calendar-only crops. */
function Fruit({ crop }: { crop: string }) {
  const drawing = fruit[crop as keyof typeof fruit]
  if (drawing)
    return (
      <svg x="-22" y="-22" width="44" height="44" viewBox="0 0 64 64">
        {drawing}
      </svg>
    )
  switch (crop) {
    case 'strawberry':
      return (
        <>
          <path fill="#d73937" d="M0-10C-16-18-19-1-4 13Q0 17 4 13C19-1 16-18 0-10" />
          <path fill="#508139" d="M1-10Q6-22 12-17L6-12L15-10L4-7L1-2L-3-8L-13-10L-6-13L-10-17Z" />
          <path
            stroke="#ffdc82"
            strokeWidth="1.6"
            strokeLinecap="round"
            d="M-8-4v1m9 3v1m5-5v1m-11 5v1m6 4v1m5-6v1"
          />
        </>
      )
    case 'potato':
      return (
        <>
          <path d="M-16 5C-19-5-6-15 7-13C19-11 20 6 6 10Q-13 18-16 5" fill="#d99938" />
          <path d="M-16 2Q-10-15 9-12Q16-7 8 0T-13 8Z" fill="#f4c36a" />
          <path stroke="#a76425" d="M-8-2l1 1M-1 6l2-1M6-8l2 1m0 9h1" strokeLinecap="round" strokeWidth="2" />
        </>
      )
    case 'onion':
      return (
        <>
          <path d="M0-4Q-3-25 4-29L2-13L10-27L5-6" fill="#4b8233" />
          <path fill="#d98530" d="M-1-18C-4-7-15-9-14 2C-13 17 10 17 13 4Q15-4 5-10L2-18Z" />
          <path fill="#ffcb6e" d="M0-13Q-17-2-7 9L-1 11Q-7 3 0-13M2-11Q5 2 2 11Q15-1 2-11" />
        </>
      )
    case 'cucumber':
      return (
        <>
          <path d="M-5 17Q-17 12-9 4Q-2-2 0-14C2-24 17-21 14-9Q12 9-5 17" fill="#3a8239" />
          <path d="M-7 11Q4 3 7-13" stroke="#94bf40" strokeLinecap="round" strokeWidth="6" fill="none" />
          <path
            stroke="#295b31"
            strokeWidth="2"
            strokeLinecap="round"
            d="M2-6h1M6 1h1M-5 6h1M9-11h1M-2 11h1"
          />
        </>
      )
    case 'apple':
      return (
        <>
          <path d="M0-10C-17-21-19 14-4 14L0 13C18 20 20-21 0-10" fill="#ce3534" />
          <path d="M-3-8Q-14-12-11 5Q-7 14 1 10Q6-5-3-8" fill="#ef5b40" />
          <path d="M0-8l3-11" stroke="#71502f" strokeWidth="3" />
          <path d="M2-13Q6-25 16-19Q13-12 2-13" fill="#578837" />
          <path d="M-10-2q0-3 3-4" stroke="#ffd99a" strokeWidth="2" strokeLinecap="round" fill="none" />
        </>
      )
    default:
      return (
        <>
          <ellipse cy="1" rx="15" ry="13" fill="#ce3e29" />
          <ellipse cy="-1" cx="-2" rx="12" ry="11" fill="#f05d35" />
          <path d="M0-11L-6-18L-4-12L-14-13L-5-9L-9-5L0-8L7-6L5-10L11-15L2-12L3-19Z" fill="#528046" />
          <ellipse cx="-9" cy="-3" rx="2" ry="3" fill="#ffc698" />
        </>
      )
  }
}
export function SeasonArt({
  planting,
  crop,
  compact = false,
}: {
  planting: boolean
  crop: string
  compact?: boolean
}) {
  const gradient = useId()
  const leaves = 'url(#' + gradient + ')'
  return (
    <svg
      viewBox={compact ? '19 -3 120 96' : '0 0 154 82'}
      className={compact ? 'season-sketch' : 'season-art'}
      aria-hidden
      focusable="false"
    >
      <defs>
        <linearGradient id={gradient} x2="0.15" y2="1">
          <stop stopColor={planting ? '#b3d25d' : '#8cc8a0'} />
          <stop offset="1" stopColor={planting ? '#548d46' : '#378265'} />
        </linearGradient>
      </defs>
      {compact ? (
        <>
          <circle cx="80" cy="46" r="42" fill={planting ? '#e4f4aa' : '#ffda82'} opacity=".54" />
          <ellipse cx="79" cy="81" rx="50" ry="5" fill="#795627" opacity=".19" />
          <path
            className="dewdrop"
            fill={planting ? '#66a130' : '#d77910'}
            d="M44 4q1 10 10 11-9 1-10 11-1-10-10-11Q43 14 44 4M121 11q1 6 6 7-5 1-6 7-1-6-6-7 5-1 6-7"
          />
        </>
      ) : (
        <>
          <circle cx="80" cy="59" r="47" fill={planting ? '#ecf7c1' : '#ecf6d8'} />
          <path d="M7 82Q36 42 78 67Q120 40 155 82" fill={planting ? '#bcd898' : '#9dceb0'} />
          <path d="M0 82Q46 69 88 74Q96 62 145 82" fill={planting ? '#81b879' : '#62a581'} />
        </>
      )}
      {planting ? (
        <g className="seedling">
          <g className="shoot">
            <path d="M78 79Q79 38 71 31" stroke="#407148" strokeWidth="3.5" fill="none" />
            <g className="first-leaf">
              <path d="M77 58Q48 64 39 32Q67 28 77 58" fill={leaves} />
              <path d="M76 58L52 42" fill="none" stroke="#4f763b" strokeWidth="1.7" />
            </g>
            <g className="top-leaf">
              <path d="M76 42Q75 10 112 9Q111 39 76 42" fill={leaves} />
              <path d="M76 43Q90 25 102 19" fill="none" stroke="#4f763b" strokeWidth="2" />
              <path d="M77 42Q55 31 63 13Q83 24 77 42" fill="#69a763" />
            </g>
          </g>
          <path d="M46 81Q74 57 105 81" fill="#815826" />
          <path d="M62 73l4-1m22 2 3 1m-14 1 4 1" strokeWidth="2" strokeLinecap="round" stroke="#c79854" />
          <g className="drops" fill="#70b9c2">
            <path d="M117 38q11 15 0 15t0-15" />
            <path d="M32 12q8 12 0 12t0-12" />
          </g>
        </g>
      ) : (
        <g className="basket">
          <path d="M49 55a30 30 0 0 1 60 0" stroke="#b6752f" strokeWidth="5" fill="none" />
          <path d="M55 58Q17 40 36 32Q31 14 44 25Q51 20 54 37Q60 40 55 58" fill={leaves} />
          <path d="M45 30l13 27" stroke="#27593d" strokeWidth="2" />
          <path d="M104 39Q116 15 122 26L111 40Q120 29 131 37L108 48" fill="#428157" />
          <g className="picked">
            <g transform="translate(80 34) rotate(14)">
              <Fruit crop={crop} />
            </g>
          </g>
          <g transform="translate(56 45) rotate(-35)">
            <Fruit crop={crop} />
          </g>
          <g transform="translate(102 44) rotate(28)">
            <Fruit crop={crop} />
          </g>
          <g transform="translate(79 53) rotate(-12)">
            <Fruit crop={crop} />
          </g>
          <path d="M35 50h87l-15 31H49Z" fill="#bc7b36" />
          <path
            d="M38 55h81M41 62h74M45 69h66M48 76h60"
            stroke="#e9b461"
            strokeWidth="4"
            strokeLinecap="round"
          />
          <path d="M52 54l8 26m45-26-8 26M79 54v26" stroke="#a6612a" strokeWidth="2.5" />
        </g>
      )}
    </svg>
  )
}
