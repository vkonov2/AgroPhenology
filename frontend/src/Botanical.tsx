import { useLayoutEffect, useRef } from 'react'

const cells = ['potato', 'apple', 'cucumber', 'onion', 'strawberry', 'tomato']

/** A single locally served plate. The adjacent text names the crop. */
export function Botanical({ cropId }: { cropId: string }) {
  const cell = cells.indexOf(cropId)
  if (cell < 0) return null
  return (
    <span
      aria-hidden="true"
      className="botanical"
      data-crop={cropId}
      style={{
        backgroundPosition: (cell % 3) * 50 + '% ' + Math.floor(cell / 3) * 100 + '%',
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
