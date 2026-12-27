import { useId } from 'react'
import './month-stamps.css'

// Small seasonal vignettes are independent of crop, work and risk markers.
function Flower({ month }: { month: number }) {
  const count = month === 5 ? 5 : month === 6 ? 10 : 14
  const sunflower = month === 8
  return (
    <>
      <path fill="#539964" d="M25 35Q3 40 1 19Q20 21 25 35M32 17Q35 1 51 3Q48 20 32 17" />
      {Array.from({ length: count }, (_, n) => (
        <path
          key={n}
          transform={`rotate(${(360 * n) / count} 26 21)`}
          d={month === 5 ? 'M26 23Q8 7 26 2Q44 7 26 23' : 'M26 24Q15 6 26 1Q37 6 26 24'}
          fill={sunflower ? '#ffc232' : month === 5 ? '#ffbcc2' : '#fffdf4'}
          stroke={sunflower ? '#dd8212' : month === 5 ? '#d47575' : '#7e9788'}
          strokeWidth=".8"
        />
      ))}
      <circle cx="26" cy="21" r={sunflower ? 11 : 7} fill={sunflower ? '#8f4724' : '#f1a423'} />
      <path fill="none" stroke="#ffe597" strokeWidth="2" d="M23 18h1m4 0h1m-4 4h1m1 3h1m-7-3h1" />
    </>
  )
}

function Illustration({ month }: { month: number }) {
  switch (month) {
    case 1:
      return (
        <g stroke="#4993b1" strokeWidth="2.8" fill="none">
          {[0, 60, 120].map((a) => (
            <path key={a} transform={`rotate(${a} 26 21)`} d="M26 2v38M19 7l7 6 7-6M19 35l7-6 7 6" />
          ))}
          <circle cx="26" cy="21" r="5" fill="#d9faff" />
        </g>
      )
    case 2:
      return (
        <>
          <path d="M7 37Q22 26 25 6M22 18l11-3M17 25l11 6" fill="none" stroke="#774431" strokeWidth="3" />
          <path d="M23 20Q8 19 6 7Q20 7 23 20M24 13Q23 0 42 3Q35 13 24 13" fill="#517e70" />
          {[
            [34, 17],
            [42, 26],
            [28, 30],
          ].map(([x, y]) => (
            <g key={x}>
              <circle cx={x} cy={y} r="7.5" fill="#d64938" />
              <circle cx={x - 2} cy={y - 3} r="2" fill="#ffd5ab" />
            </g>
          ))}
        </>
      )
    case 3:
      return (
        <>
          <path d="M13 40Q26 26 34 6M19 32l-3-15M24 25l14-4" fill="none" stroke="#97603a" strokeWidth="3" />
          <g fill="#fff4d8" stroke="#bb996b" strokeWidth="1.4">
            <ellipse cx="35" cy="8" rx="4" ry="7" transform="rotate(32 35 8)" />
            <ellipse cx="14" cy="15" rx="4" ry="7" transform="rotate(-21 14 15)" />
            <ellipse cx="38" cy="21" rx="7" ry="4" transform="rotate(-23 38 21)" />
          </g>
          <path fill="#58904b" d="M16 36Q21 27 36 29Q27 40 16 36" />
        </>
      )
    case 4:
      return (
        <>
          <path d="M24 24h3v16H24M25 40Q8 36 7 19Q21 25 25 40M26 40Q31 22 46 20Q42 36 26 40" fill="#539856" />
          <path d="M25 26Q8 22 12 4L20 9L26 1L32 10L40 4Q43 24 25 26" fill="#ef6a62" />
          <path d="M17 7Q26 10 29 24Q14 20 17 7" fill="#ffb697" />
        </>
      )
    case 5:
    case 6:
    case 8:
      return <Flower month={month} />
    case 7:
      return (
        <>
          <path d="M13 26Q17 15 28 4Q31 18 37 31" fill="none" stroke="#758536" strokeWidth="2.5" />
          <path d="M27 5Q41-2 49 15Q34 16 27 5" fill="#488141" />
          {[13, 36].map((x, i) => (
            <g key={x} transform={`translate(${x} ${26 + i * 4})`}>
              <circle r="10.5" fill="#cb3344" />
              <path d="M-7 0Q-6-5-3-5" fill="none" stroke="#ffbca8" strokeWidth="3" />
            </g>
          ))}
        </>
      )
    case 9:
      return (
        <>
          <path d="M26 16L22 4" stroke="#80512f" strokeWidth="3" />
          <path d="M25 11Q28-2 44 3Q39 13 25 11" fill="#628c32" />
          <path d="M26 14C4 3 5 48 26 38C47 48 49 4 26 14" fill="#ea5730" />
          <path d="M15 25Q15 18 20 18" stroke="#ffce79" strokeWidth="4" fill="none" />
        </>
      )
    case 10:
      return (
        <>
          <path
            d="M27 35L8 30L12 26L2 15L14 17L15 10L21 15L26 1L32 15L38 10L39 17L51 15L41 26L45 30Z"
            fill="#e28525"
          />
          <path d="M26 40V10M15 21l11 9 10-9" fill="none" stroke="#a94925" strokeWidth="2" />
        </>
      )
    case 11:
      return (
        <g transform="rotate(26 26 21)">
          <path d="M26 10L23 3" stroke="#77462e" strokeWidth="3" />
          <path d="M12 17Q12 36 26 40Q40 35 40 17" fill="#bf773c" />
          <path d="M17 19Q16 29 23 33" stroke="#ffcf7e" strokeWidth="3" fill="none" />
          <path d="M10 19C9 2 43 2 42 19Q27 24 10 19" fill="#814126" />
          <path d="M16 16l2-2m4 0 2-2m4 2 2-2m4 4 2-2" stroke="#dc9857" strokeWidth="2" />
        </g>
      )
    default:
      return (
        <>
          <path d="M26 1L14 17L19 16L9 27L16 26L6 38Q25 42 46 38L36 26L43 27L33 16L38 17Z" fill="#307963" />
          <path
            d="M13 17L26 1L39 17L29 14L25 17L22 14Z M10 26L20 17L16 24L24 25L16 27"
            fill="#edfcff"
            stroke="#719f99"
          />
        </>
      )
  }
}

// A flexible background lets the landscape fill wide tiles without stretching
// the botanical illustration in front of it. The day plan only uses the latter.
function Horizon({ month }: { month: number }) {
  const winter = month === 12 || month < 3
  const autumn = month >= 9 && month < 12
  return (
    <svg
      className="stamp-horizon"
      viewBox="0 0 120 52"
      preserveAspectRatio="none"
      focusable="false"
      aria-hidden
    >
      <g transform={month % 2 ? undefined : 'translate(120 0) scale(-1 1)'}>
        <path
          className="stamp-cloud"
          d="M-5 17q11-3 15-1 6-9 13-1 5-1 10 3H-5M91 23q4-3 10-2 5-7 11 0 8-1 13 3Z"
          fill="#fff"
        />
        <path d="M0 27Q21 23 67 42Q106 24 120 28V52H0Z" fill="var(--ridge)" />
        <g fill="var(--grove)">
          {winter ? (
            <path d="M1 43l6-9H4l4-7H6l5-8 5 8h-2l5 8h-3l6 8Zm88 3 6-8h-3l5-7h-3l5-8 5 8h-3l5 7h-3l6 8Z" />
          ) : (
            <path d="M-3 42V31q7-6 10 1 4-6 8 1 9-5 12 9ZM89 45q0-9 7-8 3-10 10-4 5-8 10-3 3-3 7-1v16Z" />
          )}
        </g>
        <path d="M0 36Q16 32 49 44Q93 30 120 39V52H0Z" fill="var(--meadow)" />
        <path d="M0 42Q34 34 85 43Q101 44 120 38V52H0Z" fill="var(--stamp-paper)" />
        <path d="M0 47Q55 56 120 44V52H0Z" fill="var(--stamp-paper)" />
        <g className="stamp-specks">
          {winter ? (
            <path
              d="M6 9h.1M16 23h.1M30 7h.1M89 14h.1M104 8h.1M113 28h.1"
              stroke="#fff"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
          ) : autumn ? (
            <path fill="#d56d23" d="M15 22q6 0 8 6-6 0-8-6M89 16q0-6 7-7-2 6-7 7M102 32q2-6 8-5-2 6-8 5" />
          ) : (
            <path
              d="M11 36h.1M20 33h.1M27 37h.1M99 35h.1M111 32h.1M116 36h.1"
              stroke="#fff7c0"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          )}
        </g>
      </g>
    </svg>
  )
}

export function MonthStamp({ month, inPlan = false }: { month: number; inPlan?: boolean }) {
  const id = useId()
  const stamp = (
    <svg
      className={inPlan ? 'plan-stamp' : 'month-stamp'}
      viewBox="0 0 52 42"
      aria-hidden
      focusable="false"
      strokeLinecap="round"
      style={{ animationDelay: (month - 1) * 23 + 'ms' }}
    >
      <defs>
        <radialGradient id={id} cx=".38" cy=".34" r=".39">
          <stop stopColor="#fffae8" stopOpacity=".4" />
          <stop offset="1" stopColor="#ffda74" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g className="stamp-art">
        <Illustration month={month} />
        <ellipse cx="26" cy="21" rx="19" ry="18" fill={`url(#${id})`} />
      </g>
    </svg>
  )
  return inPlan ? (
    stamp
  ) : (
    <span className="stamp-scene" aria-hidden>
      <Horizon month={month} />
      {stamp}
    </span>
  )
}
