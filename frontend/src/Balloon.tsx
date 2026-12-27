/** A small canvas balloon in the garden colours, lit from inside at dusk. */
export function Balloon() {
  return (
    <svg className="balloon" viewBox="0 0 100 134" focusable="false">
      <defs>
        <radialGradient id="silk" cx=".75" cy=".29" r=".77">
          <stop stopColor="#fffcbd" stopOpacity=".72" />
          <stop offset=".48" stopColor="#ffaf4b" stopOpacity="0" />
          <stop offset=".84" stopColor="#893629" stopOpacity=".17" />
          <stop offset="1" stopColor="#422933" stopOpacity=".38" />
        </radialGradient>
        <radialGradient id="lantern" cx=".5" cy=".86" r=".69">
          <stop stopColor="#fffcc2" />
          <stop offset=".5" stopColor="#ffa02d" stopOpacity=".62" />
          <stop offset="1" stopColor="#c85434" stopOpacity="0" />
        </radialGradient>
        <path id="envelope" d="M50 4C24 4 5 21 5 45c0 25 27 44 34 58h22c7-14 34-33 34-58C95 21 76 4 50 4Z" />
      </defs>
      <path d="M38 99l5 22m19-22-5 22m-10-21 1 21m5-21-1 21" fill="none" stroke="#674229" strokeWidth="1.7" />
      <path d="M50 112q-5-3 0-13 5 10 0 13" fill="#ffbc41" />
      <use href="#envelope" fill="#e46d40" />
      <path fill="#fff5ce" d="M50 4C6 6 1 56 41 103h18C99 56 94 6 50 4Z" />
      <path fill="#ef8241" d="M50 4C22 5 18 55 44 103h12C82 55 78 5 50 4Z" />
      <path fill="#ffe5a0" d="M50 4C36 7 37 60 48 103h4C63 60 64 7 50 4Z" />
      <path fill="#397364" d="M11 68q34 12 78 0l-7 10q-32 10-64 0Z" />
      <path fill="none" stroke="#fff1b6" strokeWidth="2" d="M10 65q40 12 80 0M19 79q31 10 62 0" />
      <path
        fill="none"
        stroke="#fdd280"
        strokeWidth="3"
        strokeDasharray="1 9"
        strokeLinecap="round"
        d="M16 73q34 9 68 0"
      />
      <use href="#envelope" fill="url(#silk)" stroke="#af613b" strokeOpacity=".44" />
      <use className="burner" href="#envelope" fill="url(#lantern)" />
      <path fill="#326153" d="M37 99q13 2 26 0l-2 6H39Z" />
      <path fill="#bd7839" stroke="#794824" strokeWidth="2" d="M40 118h20l-2 11q-8 3-16 0Z" />
      <path fill="none" stroke="#ffcc72" strokeWidth="2" d="M41 121h17m-11 0 1 7m5-7-1 7" />
    </svg>
  )
}
