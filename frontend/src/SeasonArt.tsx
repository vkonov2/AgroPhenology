import { useId } from 'react'
import { fruit } from './Botanical'
import type { Issue } from './catalog'

// The same flower opens for both answers, only after the server confirms.
export function AnswerPlant({ open = false }: { open?: boolean }) {
  return (
    <svg className="answer-plant" viewBox="0 0 96 86" fill="none" aria-hidden focusable="false">
      <ellipse cx="46" cy="79" rx="33" ry="4" fill="#173629" opacity=".16" />
      <path d="M47 54Q40 38 51 24M42 54Q38 44 29 39M47 53Q56 42 65 42" stroke="#347055" strokeWidth="3" />
      <g className="answer-leaves">
        <path d="M39 46Q14 51 12 25Q36 23 39 46" fill="#488854" />
        <path d="M12 25Q36 23 39 46Q22 40 12 25" fill="#8bb849" />
        <path d="M51 50Q58 30 84 34Q74 55 51 50Z" fill="#3c8653" />
        <path d="M51 50Q58 30 84 34Q64 37 51 50" fill="#9cc44d" />
        <path
          d="M39 46Q23 37 19 31M27 37l-1-6M52 49Q57 43 75 37M62 43l9 1"
          stroke="#d7ec8a"
          strokeWidth="1.6"
        />
      </g>
      <g transform="translate(52 21)">
        {open ? (
          <g className="answer-flower">
            {[0, 60, 120, 180, 240, 300].map((angle) => (
              <g transform={`rotate(${angle})`} key={angle}>
                <path d="M0 1C-18-15-3-23 0-17C8-22 14-9 0 1" fill="#ffb394" stroke="#cc5941" />
                <path d="M0 1Q-9-18 2-14Q8-11 0 1" fill="#f57b5f" />
              </g>
            ))}
            <circle r="7.5" fill="#dc722b" />
            <circle cy="-1" r="6" fill="#ffcf48" />
            <path d="M-3-1h1m1-3h.5M2 0h1" stroke="#fff9b7" strokeWidth="2" strokeLinecap="round" />
          </g>
        ) : (
          <g transform="rotate(18)">
            <path d="M0 6Q-13 1-7-10Q-3-7-1-13Q2-18 5-10Q14-5 0 6" fill="#ec704d" />
            <path d="M-3 3Q-7-2 0-11Q6-7-3 3" fill="#ffd18c" />
            <path d="M-2 9Q-14 3-10-5L0 3 10-4Q10 6-2 9" fill="#559558" />
          </g>
        )}
      </g>
      <path d="M26 56H67L62 76Q61 80 46 80T31 76Z" fill="#ba5940" />
      <path d="M28 58H56L53 79H39Q32 78 31 76Z" fill="#e88253" />
      <path d="M32 63L35 75" stroke="#ffbb78" strokeWidth="3" strokeLinecap="round" />
      <rect x="22" y="52" width="49" height="9" rx="3" fill="#9e4b31" />
      <rect x="22" y="51" width="49" height="8" rx="3" fill="#f0995c" />
      <path d="M27 53H51" stroke="#ffca88" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M39 66Q45 61 46 67Q51 61 54 66Q55 70 46 74Q37 69 39 66Z" fill="#ffe5b8" />
    </svg>
  )
}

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

// A small botanical plate. Its silhouette follows the catalogue phase, never the displayed month.
function Blade({ pose, autumn = false }: { pose: string; autumn?: boolean }) {
  return (
    <g transform={pose}>
      <path d="M0 0C-4-22 14-30 34-27Q29-1 0 0" fill={autumn ? '#c4632e' : '#34845a'} />
      <path d="M0 0C-4-22 14-30 34-27Q14-22 0 0" fill={autumn ? '#fbb130' : '#87bd42'} />
      <path d="M0 0Q10-17 29-25M10-12l2-9m4 5 9-1" fill="none" stroke="#f0f995" strokeWidth="1.5" />
    </g>
  )
}

function PhasePlant({ phase, crop }: { phase: string; crop: string }) {
  const allium = crop === 'onion' || crop === 'winter_garlic'
  const knownFruit =
    Object.hasOwn(fruit, crop) || ['tomato', 'apple', 'cucumber', 'strawberry'].includes(crop)
  // Fruit's existing basket fallback is a tomato. Never imply that crop for a new catalogue entry.
  if (!allium && !knownFruit && crop !== 'potato') phase = 'growth'
  if (allium && (phase === 'bulb' || phase === 'fruiting'))
    return (
      <>
        <path d="M9 49Q41 36 87 49Q84 65 47 64T9 49" fill="#b57545" />
        <path d="M15 50h3m8 7 3 1m40-2 2-1m6-4h3" stroke="#ffd085" strokeWidth="2" />
        <g className="phase-accent">
          <path
            d="M46 44Q44 21 21 9Q32 21 41 45M44 40Q36 14 48 4L51 39Q56 11 76 8Q62 19 54 44"
            fill="#47904e"
          />
          <path d="M47 36Q43 18 48 4L50 37M52 39Q56 11 76 8Q62 16 52 39" fill="#9dca4b" />
        </g>
        <g transform={phase === 'bulb' ? 'translate(48 46) scale(.93)' : 'translate(48 43) scale(1.33)'}>
          <Fruit crop={crop} />
        </g>
      </>
    )
  if (phase === 'fruiting' && knownFruit)
    return (
      <>
        <Blade pose="translate(40 43) scale(-.95 .95)" />
        <Blade pose="translate(57 33) scale(.85)" />
        <Blade pose="translate(43 53) rotate(25) scale(1.22 .93)" />
        <g className="phase-accent">
          <g transform="translate(45 37) scale(1.5)">
            <Fruit crop={crop} />
            {crop === 'strawberry' && (
              <path d="M-11-3Q-11-6-9-7" stroke="#ffafa5" strokeWidth="2" fill="none" />
            )}
            {crop === 'cucumber' && (
              <path d="M5-10Q8-17 11-15" stroke="#d6e985" strokeWidth="2" fill="none" />
            )}
          </g>
        </g>
      </>
    )
  if (phase === 'winter')
    return (
      <>
        <path d="M14 59Q39 49 69 17M37 46L34 20M50 35L77 36" stroke="#925237" strokeWidth="5" fill="none" />
        <path d="M14 58Q38 47 68 16" stroke="#edb76b" strokeWidth="2" fill="none" />
        <Blade pose="translate(35 37) scale(-.83 1)" autumn />
        <Blade pose="translate(42 46) rotate(50)" autumn />
        <g className="phase-accent" stroke="#60b6ce" strokeWidth="2.4">
          {[0, 60, 120, 180, 240, 300].map((angle) => (
            <path key={angle} d="M54 19V5m-4 3 4 4 4-4" transform={`rotate(${angle} 54 19)`} />
          ))}
        </g>
      </>
    )
  if (phase === 'green_cone' || phase === 'budding') {
    const pink = phase === 'budding'
    return (
      <>
        <path
          d="M18 61Q47 47 64 22M36 50L31 28M48 40L68 42"
          stroke={pink ? '#377448' : '#8c5634'}
          strokeWidth="5"
          fill="none"
        />
        <path d="M17 60Q48 44 61 24" stroke={pink ? '#b5d244' : '#e5a464'} strokeWidth="1.8" fill="none" />
        <g className="phase-accent">
          {[
            'translate(30 34) rotate(-23)',
            'translate(59 29) rotate(32) scale(1.13)',
            'translate(64 42) rotate(78) scale(.87)',
          ].map((pose) => (
            <g key={pose} transform={pose}>
              <path fill={pink ? '#d84970' : '#6da035'} d="M0 0C-10-3-9-17-1-23Q13-10 0 0" />
              <path fill={pink ? '#ffb1b8' : '#cdf069'} d="M-2-2Q-13-14-1-23Q-6-17-2-2" />
              <path fill={pink ? '#458347' : '#aa6a34'} d="M0 2Q-11 0-10-12L0-4L9-13Q10-4 0 2" />
            </g>
          ))}
        </g>
      </>
    )
  }
  return (
    <>
      <path d="M44 61Q50 42 46 22" stroke="#357048" strokeWidth="4" fill="none" />
      <Blade pose="translate(46 57) scale(-1 1)" />
      <Blade pose="translate(47 51) rotate(7)" />
      <g className="phase-accent">
        {phase === 'flowering' ? (
          <g transform="translate(45 25)">
            {[0, 72, 144, 216, 288].map((angle) => (
              <g key={angle} transform={`rotate(${angle})`}>
                <path
                  d="M0 2C-25-17 0-27 0-19C3-27 21-15 0 2"
                  fill={crop === 'potato' ? '#c39bea' : '#fffdf5'}
                  stroke={crop === 'potato' ? '#774b9e' : '#c6909a'}
                  strokeWidth="1.1"
                />
                <path d="M0-3L-2-12L1-7L5-12L2-3" fill="#f3cce4" />
              </g>
            ))}
            <circle r="8" fill="#d67717" />
            <circle cx="-1" cy="-1" r="6.5" fill="#ffca39" />
            <path d="M-4-3h1m4-1h1m-4 6h1" stroke="#fff6a9" strokeWidth="2.6" />
          </g>
        ) : phase === 'setting' ? (
          <>
            <path d="M45 39Q48 9 23 19M46 22Q65 1 71 22" stroke="#478141" strokeWidth="3" fill="none" />
            {[23, 71].map((x) => (
              <g key={x} transform={`translate(${x} ${x === 23 ? 23 : 26})`}>
                <ellipse rx="9" ry="11" fill="#5c942c" />
                <ellipse cx="-2" cy="-2" rx="6" ry="8" fill="#b2d853" />
                <path d="M-8-4L0-12L8-5L0-8" fill="#336c39" />
                <circle cx="-4" cy="-3" r="2" fill="#f1ffa0" />
              </g>
            ))}
          </>
        ) : (
          <>
            <Blade pose="translate(47 30) rotate(-10) scale(.74)" />
            {phase === 'leaf_growth' && <Blade pose="translate(47 37) scale(-.89 .98)" />}
            <path d="M25 14Q16 26 25 26T25 14" fill="#76c1cd" />
            <circle cx="23" cy="21" r="1.5" fill="white" />
          </>
        )}
      </g>
    </>
  )
}

export function PhaseArt({ phase, crop }: { phase: string; crop: string }) {
  return (
    <svg
      className="phase-art"
      viewBox="0 0 96 72"
      aria-hidden
      focusable="false"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="48" cy="64" rx="32" ry="3" fill="#583304" opacity=".14" />
      <g className="phase-shoot">
        <PhasePlant phase={phase} crop={crop} />
      </g>
    </svg>
  )
}

// Sowing, transplanting and planting stock are different jobs even on the same day.
export function PlantingArt({ phase, crop }: { phase: string; crop: string }) {
  const tray = phase === 'seedlings'
  const pot = phase === 'transplant'
  const stock = ['potato', 'onion', 'winter_garlic'].includes(crop)
  return (
    <svg className="planting-art" viewBox="0 0 96 72" aria-hidden focusable="false" strokeLinecap="round">
      <g className="planting-base">
        <ellipse cx="48" cy="65" rx="35" ry="3" fill="#624734" opacity=".16" />
        {tray || pot ? (
          <g transform={tray ? 'translate(48 39)' : 'translate(48 36) scale(.66 1.14)'}>
            <path d="M-36 1H36L30 24Q0 29-30 24Z" fill="#a2492d" />
            <path d="M-34 2H17L13 24Q-12 26-28 22Z" fill="#de7950" />
            <path d="M-29 5L-25 19" stroke="#ffa66b" strokeWidth="4" />
            {tray && <path d="M-12 6l2 19M12 6l-2 19" stroke="#943a27" strokeWidth="3" />}
            <rect x="-40" y="-2" width="80" height="10" rx="4" fill="#f09659" />
            <ellipse rx="39" ry="6" fill="#ffb479" />
            <ellipse cy="1" rx="35" ry="4" fill="#775135" />
          </g>
        ) : (
          <>
            <path d="M5 56Q9 46 27 47Q47 31 68 45Q84 44 91 56Q84 66 44 65T5 56" fill="#9d5936" />
            <path d="M6 54Q12 45 27 45Q48 31 68 45Q84 43 90 54Q76 59 47 57T6 54" fill="#c8874d" />
            <path d="M16 53l3-1m11 7 3 1m38-8 3 1m-15 7h3" stroke="#ffd992" strokeWidth="3" />
          </>
        )}
      </g>
      <g className="planting-detail">
        {phase === 'direct' ? (
          <>
            <g transform="translate(41 23) rotate(29)">
              <rect x="-19" y="-16" width="38" height="33" rx="3" fill="#f6bd44" />
              <path d="M-17-11H17V11H-17Z" fill="#fff3cd" />
              <Blade pose="translate(-8 9) scale(.55)" />
              <path d="M-14-13H14M-14 14H14" stroke="#b37a28" strokeDasharray="2 3" />
            </g>
            {[
              [46, 40],
              [58, 44],
              [68, 36],
              [39, 51],
            ].map(([x, y]) => (
              <path
                key={x}
                className="falling-seed"
                transform={`translate(${x} ${y})`}
                d="M0-5Q-7 3 0 4Q6 4 0-5"
                fill="#fff0b0"
                stroke="#a6662e"
              />
            ))}
          </>
        ) : tray ? (
          [-22, 0, 22].map((x) => (
            <g key={x} transform={`translate(${48 + x} 39) scale(${x ? 0.78 : 1})`}>
              <path d="M0 0L-1-18" stroke="#437a3b" strokeWidth="3" />
              <Blade pose="translate(0 -14) scale(.43)" />
              <Blade pose="translate(0 -10) scale(-.46 .44)" />
            </g>
          ))
        ) : stock ? (
          <g transform="translate(48 35) scale(1.42)">
            <Fruit crop={crop} />
          </g>
        ) : (
          <>
            <path
              d={pot ? 'M48 36Q48 24 44 14' : 'M48 49Q49 29 44 13'}
              fill="none"
              stroke={pot ? '#37703b' : '#85532a'}
              strokeWidth="4"
            />
            <Blade pose="translate(47 26) scale(-.81 .68)" />
            <Blade pose="translate(47 28) scale(.87 .74)" />
            <Blade pose="translate(45 15) rotate(-17) scale(.43)" />
            {!pot && <Blade pose="translate(48 38) rotate(-15) scale(-.58 .6)" />}
          </>
        )}
      </g>
    </svg>
  )
}

// Decorative index marks, not pictures of symptoms. Unfamiliar entries get
// the neutral inspection drawing instead of another species or a default fruit.
const pestMarks: Partial<Record<string, string>> = {
  codling_moth: 'moth',
  plum_moth: 'moth',
  gooseberry_moth: 'moth',
  onion_fly: 'fly',
  sawfly: 'fly',
  pear_psylla: 'fly',
  weevil: 'weevil',
  onion_weevil: 'weevil',
  blossom_weevil: 'weevil',
  colorado_beetle: 'beetle',
  mite: 'mite',
  bud_mite: 'mite',
  spider_mite: 'mite',
  aphid: 'aphid',
  melon_aphid: 'aphid',
  slugs: 'slug',
}

function Visitor({ mark }: { mark: string }) {
  if (mark === 'slug')
    return (
      <g transform="translate(48 38) rotate(-12)">
        <path d="M-21-5l-8-12m17 10 5-12" fill="none" stroke="#67442f" strokeWidth="3" />
        <path d="M-29-17h.1M-7-19h.1" stroke="#523329" strokeWidth="6" />
        <path d="M-28 1C-30-10-13-15-6-4Q17-3 32 12Q18 19-17 13Q-26 10-28 1" fill="#9a592e" />
        <path d="M-27 1Q-24-14-6-3Q11-4 24 8Q0 3-13 6T-27 1" fill="#edac55" />
        <path d="M-22 8Q-15 14 29 12" fill="none" stroke="#ffd989" strokeWidth="4" />
        <path d="M-21-3l4-1M-3 1h2m5 1h1" stroke="#ffe087" strokeWidth="2.5" />
      </g>
    )
  if (mark === 'moth' || mark === 'fly')
    return (
      <g transform="translate(47 32) rotate(-18)">
        <path d="M-12-22Q-3-22 0-7Q5-21 12-20" stroke="#654226" strokeWidth="2" fill="none" />
        <ellipse rx="6" ry="17" fill="#573e32" />
        <path d="M-4 7h8m-7 5h6" stroke="#f4ba4e" strokeWidth="2" />
        {[-1, 1].map((side) => (
          <g key={side} transform={`scale(${side} 1)`}>
            <g className="watch-wing">
              {mark === 'moth' ? (
                <>
                  <path fill="#8d5135" d="M1-11Q17-19 34-7Q27 12 7 22Q1 13 1-11" />
                  <path fill="#ecaa4a" d="M2-10Q13-18 31-7L24 0Q15-3 3 12Z" />
                  <path d="M4 13Q13 1 24 0M9-8l6 1" fill="none" stroke="#fff1bc" strokeWidth="3" />
                  <path d="M7 17l3-2m4-1 3-3" stroke="#ffce78" strokeWidth="2" />
                </>
              ) : (
                <>
                  <path d="M3-6C12-17 40 4 25 12Q16 18 3-6" fill="#acf0ee" stroke="#377880" strokeWidth="2" />
                  <path d="M4-5L26 8M12 0l11-1" stroke="#5794a0" strokeWidth="1.5" />
                  <ellipse cx="4" cy="-13" rx="4" ry="5" fill="#a24a24" />
                </>
              )}
            </g>
          </g>
        ))}
      </g>
    )
  const tiny = mark === 'mite' || mark === 'aphid'
  const weevil = mark === 'weevil'
  const shell = { mite: '#db5a31', aphid: '#9ab63d', weevil: '#945539', beetle: '#ffba32' }[mark]
  return (
    <g transform={`translate(48 33) rotate(${weevil ? -53 : -28})`}>
      {[-1, 1].map((side) => (
        <g key={side} transform={`scale(${side} 1)`} fill="none" stroke="#543829" strokeWidth="2.6">
          <path d="M8-7l10-6 2-6M11 1l10-1 4-5M9 10l10 4 2 6" />
          <path d={mark === 'mite' ? 'M4-8l5-12 5-3' : 'M3-14Q4-23 11-24'} />
        </g>
      ))}
      {weevil && <path d="M0-12Q0-25-10-29" stroke="#492e24" strokeWidth="5" fill="none" />}
      <ellipse cy="-11" rx="9" ry="8" fill="#53382c" />
      <ellipse cy="3" rx={tiny ? 13 : 15} ry="17" fill={shell} stroke="#67462f" strokeWidth="1.7" />
      {tiny ? (
        <path d="M-8 0q1-6 7-7m7 16h.1" fill="none" stroke="#fff1a7" strokeWidth="4" />
      ) : (
        <>
          <path
            d="M0-10V18M-6-9Q-14 3-6 15M6-9Q14 3 6 15"
            fill="none"
            stroke={weevil ? '#582f25' : '#493020'}
            strokeWidth="3"
          />
          <path d="M-8-10q6-5 15 0" stroke="#ffe8ad" strokeWidth="3" fill="none" />
        </>
      )}
    </g>
  )
}

export function WatchArt({ issue, crop }: { issue: Issue; crop: string }) {
  const pest = issue.type === 'pest' && pestMarks[issue.issue_id]
  const fruitCheck = issue.type === 'disorder' && (crop === 'tomato' || crop === 'pepper')
  return (
    <svg
      className="watch-art"
      viewBox="0 0 96 76"
      focusable="false"
      aria-hidden
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="49" cy="68" rx="32" ry="3" fill="#634629" opacity=".14" />
      <g className="watch-leaves">
        <Blade pose="translate(44 62) rotate(10) scale(1.11 .97)" />
        <Blade pose="translate(46 64) rotate(-9) scale(-1.07 .91)" />
      </g>
      {pest ? (
        <g className="watch-visitor" data-shape={pest}>
          <Visitor mark={pest} />
        </g>
      ) : (
        <>
          {fruitCheck ? (
            <g transform="translate(39 36) scale(1.46)">
              <Fruit crop={crop} />
            </g>
          ) : (
            <g transform="translate(39 56) rotate(-17)">
              <Blade pose="translate(0 0) scale(1.25 1.33)" />
              <Blade pose="translate(0 0) scale(-.64 1.14)" />
            </g>
          )}
          <g className="watch-lens">
            <path d="M65 45l16 16" stroke="#754029" strokeWidth="11" />
            <path d="M67 47l14 14" stroke="#f0a045" strokeWidth="7" />
            <path d="M70 48l10 10" stroke="#ffdb7c" strokeWidth="2" />
            <circle
              cx="53"
              cy="32"
              r="20"
              fill="#bef9fc"
              fillOpacity=".25"
              stroke="#124740"
              strokeWidth="5"
            />
            <path d="M36 21a20 20 0 0 1 32-2" stroke="#548579" strokeWidth="3" fill="none" />
            <path d="M41 29q2-9 10-10m11 23 2-2" stroke="#fffde1" strokeWidth="3.5" fill="none" />
          </g>
        </>
      )}
    </svg>
  )
}

// This is a crop identifier, independent of the selected date and calendar phase.
// The strawberry advice always concerns flowers. A new crop gets neutral foliage.
function InspectionSprig({ crop }: { crop: string }) {
  if (crop === 'onion')
    return (
      <>
        <path d="M27 29Q23 12 6 6Q15 16 24 33M30 28Q24 8 34 1L35 25Q47 5 59 5L35 33" fill="#569642" />
        <path d="M29 27Q25 9 34 1L32 27M34 28Q46 5 59 5Q44 13 37 31" fill="#c4dc59" />
        <g transform="translate(30 34) scale(1.34)">
          <Fruit crop={crop} />
        </g>
        <path d="M22 48l-4 3m9-2-2 4m7-4 1 4m3-5 3 3" stroke="#fddc8d" strokeWidth="1.5" />
      </>
    )
  if (crop === 'potato')
    return (
      <>
        <Blade pose="translate(29 30) scale(-.73 .73) rotate(5)" />
        <Blade pose="translate(28 29) rotate(-39) scale(.67)" />
        <Blade pose="translate(30 29) scale(.86)" />
        <g transform="translate(39 31) rotate(10) scale(1.16)">
          <Fruit crop={crop} />
        </g>
        <g transform="translate(19 40) rotate(-12)">
          <Fruit crop={crop} />
        </g>
        <g transform="translate(16 19)">
          {[0, 72, 144, 216, 288].map((angle) => (
            <path key={angle} transform={`rotate(${angle})`} d="M0 1Q-6-4 0-11Q6-4 0 1" fill="#efdcff" />
          ))}
          <circle r="3.5" fill="#ffb928" />
        </g>
      </>
    )
  if (crop === 'cucumber')
    return (
      <>
        <path d="M47 13C27-5 9 5 14 15C18 23 26 15 20 12" stroke="#d4e782" strokeWidth="2" />
        <Blade pose="translate(37 14) scale(-.8 .8) rotate(71)" />
        <g transform="translate(34 28) rotate(10) scale(1.21)">
          <Fruit crop={crop} />
        </g>
        <path d="M17 44L7 40 12 46 5 51 15 50 19 54 21 48 28 45 21 43 19 36Z" fill="#ffdd4d" />
        <circle cx="17" cy="46" r="3" fill="#ee9520" />
      </>
    )
  if (crop === 'tomato' || crop === 'apple')
    return (
      <>
        <Blade pose="translate(32 16) scale(-.77 .77) rotate(63)" />
        <Blade pose="translate(31 18) rotate(15) scale(.78)" />
        {crop === 'tomato' && (
          <g transform="translate(42 22) scale(.86)">
            <Fruit crop={crop} />
          </g>
        )}
        <g transform={crop === 'apple' ? 'translate(28 31) scale(1.46)' : 'translate(23 35) scale(1.27)'}>
          <Fruit crop={crop} />
        </g>
      </>
    )
  return (
    <>
      <path d="M22 42Q19 27 23 14M20 38Q25 23 38 18" stroke="#47713f" strokeWidth="2.8" />
      <path d="M21 32Q4 32 2 12Q18 11 21 32" fill="#488453" />
      <path d="M2 12Q19 11 21 32Q14 19 2 12" fill="#91bf53" />
      <path d="M20 31 8 18M13 24l-5-1" stroke="#d7ed9f" strokeWidth="1.5" />
      <path d="M23 26Q11 17 21 1Q35 12 23 26" fill="#a5cb5b" />
      <path d="M23 26Q24 12 21 1Q35 12 23 26" fill="#568d3f" />
      <path d="M21 43Q9 45 4 33Q17 30 21 43" fill="#80aa3e" />
      <path d="M21 43Q10 46 4 33L21 43" fill="#538345" />
      {crop === 'strawberry' ? (
        <g transform="translate(39 21)">
          {[0, 72, 144, 216, 288].map((angle) => (
            <path
              key={angle}
              transform={`rotate(${angle})`}
              d="M0 0C-17-10-5-21 0-17C8-22 14-9 0 0Z"
              fill="#fffdf3"
              stroke="#d6b580"
              strokeWidth="1.1"
            />
          ))}
          <circle r="7" fill="#dc9323" />
          <circle cy="-1" r="5.6" fill="#ffce39" />
          <path d="M-3-3h.1M2-4h.1M-1 0h.1M3 2h.1M-3 3h.1" stroke="#ffed89" strokeWidth="2" />
        </g>
      ) : (
        <>
          <path d="M25 35Q23 3 59 6Q56 38 25 35" fill="#2f7546" />
          <path d="M25 35Q23 3 59 6Q38 17 25 35" fill="#7fae35" />
          <path
            d="M21 39Q38 16 53 10M32 26l1-9m-2 11 12-1m-2-10 1-5m-2 7 10-1"
            stroke="#deed96"
            strokeWidth="1.8"
          />
          <g className="inspection-dew">
            <circle cx="43" cy="21" r="4.5" fill="#165549" />
            <circle cx="43" cy="20" r="4" fill="#95decd" />
            <circle cx="42" cy="19" r="1.7" fill="#fff" />
          </g>
        </>
      )}
    </>
  )
}

// Coordinates in the sprig drawing. The advice for strawberries concerns
// the blossom. The other five illustrations point to foliage.
const focalPoint: Record<string, [number, number]> = {
  potato: [45, 12],
  apple: [47, 11],
  tomato: [49, 11],
  cucumber: [22, 21],
  onion: [42, 16],
  strawberry: [39, 21],
}

export function InspectionPlant({ crop }: { crop: string }) {
  const sprig = useId()
  const glass = useId()
  const [x, y] = focalPoint[crop] ?? [43, 21]
  return (
    <svg
      className="inspection-plant"
      data-crop={crop}
      viewBox="0 0 64 54"
      aria-hidden
      focusable="false"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7 39Q-2 17 17 9T54 16T50 42Q17 56 7 39" fill="currentColor" opacity=".1" />
      <g className="inspection-shoot">
        <g id={sprig}>
          <InspectionSprig crop={crop} />
        </g>
        <g transform={`translate(${x} ${y})`}>
          <clipPath id={glass}>
            <circle r="11.5" />
          </clipPath>
          <g className="inspection-lens">
            <g transform={crop === 'cucumber' ? 'scale(-1 1)' : undefined}>
              <path d="M7 9 17 21" stroke="#173c36" strokeWidth="7" />
              <path d="M7 9 17 21" stroke="#ffcb66" strokeWidth="4" />
              <path d="M11 13 17 21" stroke="#a95c32" strokeWidth="4" />
              <path d="M12 13 17 19" stroke="#ffc47d" strokeWidth="1.5" />
            </g>
            <circle r="13" fill="#204839" stroke="#123b32" strokeWidth="2" />
            <circle r="12" stroke="#ffe0a2" strokeWidth="2.4" />
            <g clipPath={`url(#${glass})`}>
              <circle r="11.5" fill="#73b890" />
              <g transform={crop === 'strawberry' ? 'scale(1.32)' : 'scale(1.65)'}>
                <g className="lens-sample">
                  <use href={'#' + sprig} x={-x} y={-y} />
                </g>
              </g>
              <path d="M-11 0Q-9-10 4-10L-7 9Z" fill="#fff" opacity=".17" />
              <path d="M-8-3Q-7-7-3-8" stroke="#fff" strokeWidth="2" />
              <path d="M6 6 8 3" stroke="#fff" strokeWidth="1.3" opacity=".74" />
            </g>
          </g>
        </g>
      </g>
    </svg>
  )
}
