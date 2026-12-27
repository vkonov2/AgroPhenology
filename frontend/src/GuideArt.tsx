import './guide.css'

function Drawing({ step }: { step: number }) {
  switch (step) {
    case 0:
      return (
        <>
          <path
            d="M7 30l15-6 18 7 15-6 5 24-19 7-19-7-19 7Z"
            fill="#fffae5"
            stroke="#847455"
            strokeWidth="1.5"
          />
          <path d="M9 32l12-5-1 20-14 5Z" fill="#95bd58" />
          <path d="M23 27l16 6 1 19-17-5Z" fill="#c6d983" />
          <path d="M42 33l11-5 4 19-14 5Z" fill="#6ba461" />
          <path d="M8 40Q19 37 26 44T42 44T55 38" stroke="#fff9ce" strokeWidth="4" fill="none" />
          <path d="M11 45l3-7 3 7Zm36-5 4-9 4 9Z" fill="#215f46" />
          <ellipse cx="32" cy="42" rx="7" ry="2.5" fill="#505d36" opacity=".4" />
          <g className="guide-pin">
            <path d="M32 42C28 36 17 26 17 18a15 15 0 0 1 30 0c0 8-11 18-15 24Z" fill="#d64c32" />
            <path d="M18 18C18 4 34-1 42 8Q28 9 23 30Q18 23 18 18" fill="#ff8760" />
            <circle cx="32" cy="18" r="10" fill="#fff5ce" />
            <path d="M32 26Q33 15 24 15Q24 21 31 21Q30 13 40 11Q40 18 33 19Z" fill="#267447" />
          </g>
        </>
      )
    case 1:
      return (
        <g transform="rotate(-6 32 32)">
          <rect
            x="7"
            y="12"
            width="48"
            height="44"
            rx="7"
            fill="#e2bb79"
            stroke="#987348"
            strokeWidth="1.4"
          />
          <rect
            x="7"
            y="10"
            width="48"
            height="43"
            rx="6"
            fill="#fffae9"
            stroke="#ba9051"
            strokeWidth="1.4"
          />
          <path d="M7 22v-6a6 6 0 0 1 6-6h36a6 6 0 0 1 6 6v6Z" fill="#277355" />
          <path d="M20 6v9M42 6v9" stroke="#f6b439" strokeWidth="5" />
          <path d="M17 29h29M17 37h15M17 45h7" stroke="#90b08e" strokeWidth="4" strokeDasharray=".6 9" />
          <path d="M16 37h1" stroke="#e78340" strokeWidth="6" />
          <g className="guide-sprout">
            <path d="M37 58Q31 34 61 29Q62 56 37 58" fill="#448051" />
            <path d="M37 58Q31 34 61 29Q44 47 37 58" fill="#93b843" />
            <path d="M32 61l22-24M43 49l1-8M46 46l7-1" fill="none" stroke="#fcf1ba" strokeWidth="2" />
          </g>
        </g>
      )
    case 2:
      return (
        <>
          <path d="M3 43Q16 66 44 43Q22 27 3 43" fill="#7bad42" />
          <path d="M31 57Q45 57 53 19Q30 24 31 57" fill="#3e8052" />
          <g className="guide-lens">
            <path d="M40 40l16 16" stroke="#864f32" strokeWidth="10" />
            <path d="M42 40l15 15" stroke="#e69f4b" strokeWidth="4" />
            <circle cx="26" cy="25" r="21" fill="#fbe39a" stroke="#256359" strokeWidth="4" />
            <circle cx="26" cy="25" r="18" fill="#cef0df" />
            <path d="M11 34q12-19 31-17C50 37 22 55 11 34" fill="#90be5d" />
            <g transform="rotate(-35 27 27)">
              <circle cx="27" cy="18" r="6" fill="#263e3a" />
              <ellipse cx="27" cy="28" rx="10" ry="11" fill="#d4432f" />
              <path d="M27 18v20m-5-14h.1m.9 7h.1m7.9-7h.1m-.9 7h.1" stroke="#27362c" strokeWidth="3" />
              <path d="M20 24q2-4 4-4" stroke="#ffaf85" strokeWidth="2" />
            </g>
            <path d="M14 19q3-6 9-7" fill="none" stroke="#fff" strokeWidth="3" />
          </g>
        </>
      )
    default:
      return (
        <>
          <path d="M32 20Q20 11 4 18v34q16-6 28 1 14-7 28-1V18Q46 12 32 20" fill="#237055" />
          <path
            d="M32 17Q21 9 8 13v34q13-4 24 5 11-9 24-5V13Q43 9 32 17"
            fill="#fff6d8"
            stroke="#b48b51"
            strokeWidth="1.5"
          />
          <path
            d="M32 18v32M14 34l11 1M14 40l11 1M39 24l11-2M39 31l11-2M39 38l7-2"
            stroke="#c59357"
            strokeWidth="2"
          />
          <path d="M15 19Q28 19 25 30Q16 30 15 19M43 13l6-1v11l-3-3-3 3Z" fill="#559449" />
        </>
      )
  }
}

export function GuideArt({ step }: { step: number }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden focusable="false" strokeLinecap="round" strokeLinejoin="round">
      <Drawing step={step} />
    </svg>
  )
}

// Scenery, not a progress meter. The app doesn't know how much time is left.
export function WaitingFields() {
  return (
    <>
      <svg
        className="waiting-field west"
        viewBox="0 0 84 48"
        preserveAspectRatio="xMinYMax meet"
        aria-hidden
        focusable="false"
      >
        <circle className="waiting-sun" cx="25" cy="21" r="10" fill="#ffce69" />
        <path className="waiting-moon" d="M29 11a11 11 0 1 0 6 16A12 12 0 0 1 29 11" fill="#fff3c9" />
        <path
          className="waiting-cloud"
          d="M8 28Q10 25 20 25Q25 19 32 23Q38 13 48 22Q57 21 59 25L75 27Z"
          fill="#fff"
        />
        <path fill="var(--ridge)" d="M0 26Q22 26 61 48H0Z" />
        <path fill="var(--meadow)" d="M0 38Q38 15 84 48H0Z" />
        <path fill="var(--grove)" d="M0 31Q32 37 53 48H0Z" />
        <path fill="var(--straw)" d="M19 48Q26 38 51 35Q32 38 28 48M34 48Q42 39 59 37Q48 39 43 48" />
      </svg>
      <svg
        className="waiting-field east"
        viewBox="0 0 84 48"
        preserveAspectRatio="xMaxYMax meet"
        aria-hidden
        focusable="false"
      >
        <path fill="var(--ridge)" d="M0 48Q21 27 52 33Q70 19 84 24V48Z" />
        <path fill="var(--grove)" d="M17 43L24 25L31 43M67 39L73 18L81 39M74 39L81 13L88 39" />
        <path fill="#f3deab" d="M39 44L43 22H56L60 44Z" />
        <path fill="#c28251" d="M52 24L54 44H60L56 23Z" />
        <path fill="#753826" d="M45 42V35a3 3 0 0 1 6 0V42Z" />
        <path fill="#e67649" d="M39 25L49 15L60 25Z" />
        <g className="mill-sails">
          {[0, 90, 180, 270].map((angle) => (
            <path
              key={angle}
              transform={`rotate(${angle} 49 21)`}
              d="M49 21V4H54L52 16H49"
              fill="#fff1d2"
              stroke="#87523a"
              strokeWidth="1.25"
              strokeLinejoin="round"
            />
          ))}
        </g>
        <circle cx="49" cy="21" r="2.5" fill="#ffbc54" stroke="#743c27" />
        <path fill="var(--meadow)" d="M0 48Q38 34 84 43V48Z" />
        <path fill="var(--grove)" d="M34 48Q73 35 84 34V48Z" />
      </svg>
    </>
  )
}
