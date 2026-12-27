import { useId } from 'react'
import { fruit } from './Botanical'

// Decoration is independent of the dates. Nothing in this drawing represents a day or a risk.
export function FieldEdge({ planting }: { planting: boolean }) {
  return (
    <div className="field-edge" aria-hidden>
      <svg viewBox="0 0 280 60" preserveAspectRatio="xMinYMax slice" focusable="false">
        <path fill="var(--hill)" opacity=".55" d="M-5 24Q42 2 105 27T220 22Q259 9 289 15V70H-5Z" />
        <path fill="var(--hill)" d="M0 39Q64 16 127 31T218 34L281 21V61H0Z" />
        <path fill="var(--field)" d="M0 32Q53 23 119 42Q184 20 282 28V62H0Z" />
        <path fill="var(--furrow)" d="M0 46Q66 29 148 47T284 32V62H0Z" />
        <path
          fill="var(--stripe)"
          opacity=".8"
          d="M82 61Q101 43 159 32Q121 42 100 61M112 61Q127 44 175 32Q143 42 133 61M150 61Q153 46 190 31Q163 46 171 61M196 61Q178 47 206 30Q191 45 226 61M47 61Q70 46 121 41Q78 48 67 61"
        />
        <path fill="var(--hedge)" d="M-1 35q17-9 24 6 14-7 19 6 11-2 17 10 20-6 28 7H-1Z" />
        {planting ? (
          <g className="field-bloom">
            {[8, 24, 39, 54].map((x, i) => (
              <g
                key={x}
                transform={`translate(${x} ${[20, 32, 24, 42][i]}) rotate(${(i % 2 ? 1 : -1) * 12})`}
              >
                <path
                  d="M0 5q-5 13 4 38M-2 25q-8-3-7-10 6 2 7 10M-2 19q0-9 10-10-3 7-10 10"
                  stroke="#477943"
                  fill="#699b45"
                  strokeWidth="1.6"
                />
                <path fill="#fffdf0" d="M-2-2q2-12 5 0 11-3 1 4 5 10-4 3-10 7-4-3-10-6 2-4" />
                <circle cy="1" r="2.6" fill="#eca424" />
              </g>
            ))}
          </g>
        ) : (
          <g className="field-bloom" fill="#cb791d" stroke="#a76821" strokeWidth="1">
            {[13, 26, 34, 43, 58].map((x, i) => (
              <g
                key={x}
                transform={`translate(${x} ${[24, 11, 34, 20, 30][i]}) rotate(${[8, 17, 0, -11, -25][i]})`}
              >
                <path d="M0 14V54M0 19q-6-3-5-8 5 2 5 8M0 14q-6-3-5-8 5 2 5 8M0 17q6-3 5-8-5 2-5 8M0 12q6-3 5-8-5 2-5 8M0 9q-4-5 0-9 4 5 0 9" />
              </g>
            ))}
          </g>
        )}
      </svg>
    </div>
  )
}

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

export function CareArt({ kind }: { kind: 'feeding' | 'care' | 'skip' }) {
  const feeding = kind === 'feeding'
  return (
    <svg
      className="care-art"
      viewBox="0 0 84 60"
      aria-hidden
      focusable="false"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="42" cy="54" rx="33" ry="3" fill="#573e2b" opacity=".14" />
      <path d="M4 39Q9 33 24 34Q38 27 57 34Q73 32 80 39L73 50Q47 61 11 50Z" fill="#855035" />
      <path d="M4 39Q9 33 24 34Q38 27 57 34Q73 32 80 39Q71 46 58 42T30 43Q14 46 4 39" fill="#bd7746" />
      <path d="M7 37Q16 32 23 35Q37 28 54 34Q36 32 23 39Q13 36 7 37" fill="#e0a55c" />
      <path d="M13 46h2m5-7h1m1 10h3m28 0 3-1m9-10h3m-2 9h1" fill="none" stroke="#df9e64" strokeWidth="2" />
      {feeding && (
        <path
          d="M35 35Q38 42 39 52M37 41Q31 41 28 46M32 43l-1 6M38 45l7-5 5 1M38 47l8 4"
          fill="none"
          stroke="#ffe5ae"
          strokeWidth="1.8"
        />
      )}
      <g className="care-art-plant">
        <path d="M35 35Q35 20 24 16M33 26Q36 17 42 14" stroke="#33653b" strokeWidth="3.3" fill="none" />
        <path d="M30 22Q10 27 5 7Q28 4 30 22" fill="#378052" />
        <path d="M5 7Q28 4 30 22Q21 12 5 7" fill="#94c944" />
        <path d="M35 21Q34 2 56 2Q54 22 35 21" fill="#46974c" />
        <path d="M35 21Q34 2 56 2Q43 10 35 21" fill="#b5d951" />
        <path d="M29 22 12 11M20 16l-5 1m21 3L50 7m-8 8 6-1" stroke="#dff394" strokeWidth="1.4" fill="none" />
      </g>
      <g className="care-art-detail">
        {feeding ? (
          <g fill="#ffca42" stroke="#a76219" strokeWidth="1.1">
            <circle cx="23" cy="31" r="3.4" />
            <circle cx="46" cy="31" r="2.6" />
            <circle cx="57" cy="39" r="3.8" />
            <circle cx="66" cy="27" r="2.8" />
            <path d="M60 10Q61 17 67 18Q61 19 60 25Q59 19 53 18Q59 17 60 10" fill="#ffde6e" />
            <path d="M22 30h.1m34 8h.1m9-12h.1" stroke="#fff4af" strokeWidth="2.3" />
          </g>
        ) : kind === 'care' ? (
          <g transform="translate(59 28) rotate(29)">
            <path d="M0-12V5" stroke="#79502e" strokeWidth="5" />
            <path d="M-1-12V5" stroke="#eec28a" strokeWidth="1.6" />
            <path d="M-7-21H7Q7-11 0-11T-7-21Z" stroke="#9d5a19" strokeWidth="6" fill="none" />
            <path d="M-7-21H7Q7-11 0-11T-7-21Z" stroke="#ffc941" strokeWidth="3.5" fill="none" />
            <path d="M-9 0Q0-3 9 0Q10 13 0 17Q-10 13-9 0" fill="#f3a322" stroke="#9d5a19" strokeWidth="1.4" />
            <path d="M-7 1L0 0V15Q-7 10-7 1" fill="#ffdc68" />
            <path d="M0 0V9" stroke="#bd751b" strokeWidth="2" />
          </g>
        ) : (
          <>
            <path d="M67 5A12 12 0 1 0 78 22Q61 23 67 5Z" fill="#ffdc78" stroke="#d59835" strokeWidth="1.4" />
            <path
              d="M74 6l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5ZM48 22l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z"
              fill="#efac37"
            />
          </>
        )}
      </g>
    </svg>
  )
}
