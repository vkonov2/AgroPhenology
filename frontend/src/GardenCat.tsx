import type { ReactNode } from 'react'

// Move complete layers: animating geometry within a single SVG makes the browser
// recalculate the drawing's bounding box on every frame.
function Layer({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 186 144"
      strokeLinejoin="round"
      strokeLinecap="round"
      focusable="false"
    >
      {children}
    </svg>
  )
}

function Eyes() {
  const centers = [94, 124]
  return (
    <>
      <div className="kitten-awake">
        <Layer>
          {centers.map((x) => (
            <g key={x} transform={`translate(${x} 56)`}>
              <ellipse rx="8" ry="9" fill="#693720" />
              <ellipse cy="1" rx="7.2" ry="8" fill="url(#tabby-eye)" />
            </g>
          ))}
        </Layer>
        <Layer className="kitten-gaze">
          {centers.map((x) => (
            <g key={x} transform={`translate(${x} 56)`}>
              <ellipse rx="4.8" ry="6.6" fill="#202729" />
              <circle cx="1" cy="-3" r="2.3" fill="#fffef7" />
              <circle cx="-2" cy="2" r=".85" fill="#b0ebd3" />
            </g>
          ))}
        </Layer>
      </div>
      <Layer className="kitten-asleep">
        <path d="M87 57Q94 64 101 57M117 57Q124 64 131 57" fill="none" stroke="#532d22" strokeWidth="2.6" />
      </Layer>
    </>
  )
}

function Face() {
  return (
    <div className="kitten-face">
      <Layer className="kitten-ear">
        <path d="M71 51Q60 22 67 10Q78 7 96 30" fill="url(#tabby-coat)" stroke="#9b4e29" strokeWidth="1.5" />
        <path d="M72 42Q65 24 69 16Q79 17 87 30" fill="#a4503c" />
        <path d="M73 37L71 20Q77 25 82 35L76 32L79 38" fill="#ffb7a0" />
      </Layer>
      <Layer>
        <path
          d="M117 30Q133 8 141 11Q148 22 138 49"
          fill="url(#tabby-coat)"
          stroke="#9b4e29"
          strokeWidth="1.5"
        />
        <path d="M124 30Q132 17 139 16Q143 23 136 42" fill="#a8503c" />
        <path d="M129 32L138 20L136 37L133 32L131 36" fill="#ffb7a0" />
        <path
          d="M72 47C74 16 133 12 139 46L144 49L141 51L146 58L142 59L144 65Q138 85 107 86Q79 86 65 67L69 66L64 60L69 59L66 53L70 54Z"
          fill="url(#tabby-coat)"
          stroke="#b8622a"
          strokeWidth="1.3"
        />
        <path
          d="M91 25Q93 32 101 36L99 23M105 22L108 37L113 22M119 23L116 35Q124 31 126 26M70 50L84 55L70 54M68 59L85 61L72 65M140 48L134 53L141 52M141 56L134 59L142 60"
          fill="#ae4c25"
        />
        <path
          d="M77 69Q96 66 102 53L109 39Q111 56 124 63Q131 66 139 65Q131 84 106 85Q84 83 77 69"
          fill="url(#tabby-milk)"
        />
        <path d="M86 44Q91 39 96 42M119 41Q126 39 131 44" fill="none" stroke="#ffe4a3" strokeWidth="2.6" />

        <path d="M105 65Q109 63 114 65Q112 70 109 70Q106 69 105 65" fill="#b95a50" />
        <path
          d="M109 69V72Q106 76 102 73M109 72Q113 76 117 72"
          stroke="#6a3d30"
          strokeWidth="1.45"
          fill="none"
        />
        <path d="M93 67h.1m4 2h.1m-6 2h.1M120 67h.1m4 2h.1" stroke="#bc7d55" strokeWidth="1.7" />
        <path
          d="M90 65Q72 60 56 67M89 69Q74 68 59 76M126 64Q144 57 157 61M126 68Q142 65 154 71"
          fill="none"
          stroke="#fff5d5"
          strokeWidth="1.45"
        />
      </Layer>
      <Eyes />
    </div>
  )
}

export function GardenCat() {
  return (
    <div className="garden-cat" aria-hidden>
      <Layer>
        <defs>
          <radialGradient id="tabby-coat" cx=".57" cy=".31" r=".69">
            <stop stopColor="#ffce77" />
            <stop offset=".48" stopColor="#f19c47" />
            <stop offset=".86" stopColor="#dc6f2e" />
            <stop offset="1" stopColor="#a34421" />
          </radialGradient>
          <linearGradient id="tabby-milk" x2="0" y2="1">
            <stop stopColor="#fffdf0" />
            <stop offset=".62" stopColor="#fff3d8" />
            <stop offset="1" stopColor="#eeb980" />
          </linearGradient>
          <linearGradient id="tabby-eye" x2=".2" y2="1">
            <stop stopColor="#162d28" />
            <stop offset=".6" stopColor="#499786" />
            <stop offset="1" stopColor="#cbdd78" />
          </linearGradient>
        </defs>
        <ellipse cx="91" cy="124" rx="82" ry="11" fill="#263c20" opacity=".38" />
      </Layer>
      <Layer className="kitten-tail">
        <path d="M56 112Q17 109 29 78C36 55 17 48 15 67" fill="none" stroke="#963918" strokeWidth="19" />
        <path d="M56 112Q17 109 29 78C36 55 17 48 15 67" fill="none" stroke="#ed8e37" strokeWidth="16" />
        <path d="M20 78L36 82M21 91L36 90M28 105L41 97" stroke="#b94e1f" strokeWidth="5" />
        <path d="M28 64Q22 50 15 67" fill="none" stroke="url(#tabby-milk)" strokeWidth="16" />
      </Layer>
      <Layer className="kitten-flank">
        <path
          d="M40 112C35 81 63 68 90 75Q131 63 135 109Q119 127 57 121Z"
          fill="url(#tabby-coat)"
          stroke="#914323"
          strokeWidth="2"
        />
        <path d="M54 82Q61 84 67 96L63 78M71 75L77 90L80 74" fill="#aa4421" />
        <path
          d="M79 83L81 97L86 94L90 108L101 106L120 113L117 98L124 99L129 77L99 69Z"
          fill="url(#tabby-milk)"
        />
      </Layer>
      <Face />
      <Layer>
        <g className="kitten-rail">
          <path d="M23 115L40 106L156 104L171 111L174 138L15 142Z" fill="#82432a" />
          <path d="M23 114L40 106L156 104L171 111L92 115" fill="#f9d797" />
          <path d="M23 116L170 113L173 137L17 141Z" fill="#ce8747" />
          <path
            d="M40 120L96 118M34 127Q72 122 118 124M117 130L158 124M78 134L122 131"
            fill="none"
            stroke="#975232"
            strokeWidth="2"
          />
          <path d="M27 115L161 112M56 128L89 126M129 122L150 119" stroke="#ffcb7a" strokeWidth="2" />
        </g>
        {[76, 119].map((x) => (
          <g key={x} transform={`translate(${x} 110)`}>
            <ellipse cy="7" rx="16" ry="7" fill="#492417" opacity=".38" />
            <path d="M-10-5Q-11-22 1-24Q12-24 10-6" fill="url(#tabby-coat)" />
            <path
              d="M-14 1Q-10-11-1-11Q10-12 14 0Q17 9 7 10Q1 14-5 11Q-18 13-14 1"
              fill="url(#tabby-milk)"
              stroke="#9a512f"
              strokeWidth="1.3"
            />
            <path d="M-5 10L-4 5M6 10L5 5" stroke="#bc8351" fill="none" strokeWidth="2" />
          </g>
        ))}
        {[false, true].map((right) => (
          <g key={String(right)} transform={right ? 'translate(186 0) scale(-1 1)' : undefined}>
            <path
              d="M2 144L25 132Q5 122 3 108Q21 110 30 128Q20 103 32 95Q43 109 37 130Q45 111 63 116Q52 136 39 137Q68 128 85 144"
              fill="#416c35"
            />
            <path d="M3 109Q24 115 30 130M33 96Q41 112 36 131M44 128Q50 118 62 116" fill="#a7c34b" />
            <path d="M0 138Q16 130 37 141Q49 133 76 141L94 144H0Z" fill="#769738" />
            <g transform={right ? 'translate(28 121)' : 'translate(44 130) scale(.76)'}>
              {[0, 60, 120, 180, 240, 300].map((angle) => (
                <ellipse key={angle} transform={`rotate(${angle})`} cy="-7" rx="3.5" ry="6" fill="#fffbe9" />
              ))}
              <circle r="5" fill="#efa72c" />
            </g>
          </g>
        ))}
      </Layer>
    </div>
  )
}
