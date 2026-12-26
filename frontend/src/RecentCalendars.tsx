import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight, History } from 'lucide-react'
import { reason, type Pair } from './api'
import { siteTitle } from './geo'
import { recentCalendars, reopen, type Catalog, type Saved, type View } from './session'
import { pretty } from './dates'
import { Botanical } from './Botanical'
import { Busy, Dialog, Failure, LiveMessage, openDialogFrom } from './shared'

type Props = { catalog: Catalog; pair: Pair; resume: (view: View) => void }

export function RecentCalendars({ catalog, pair, resume }: Props) {
  const [others] = useState(() => recentCalendars(catalog, pair))
  const [open, show] = useState(false)
  const [loading, pending] = useState<Saved>()
  const [error, fail] = useState<{ item: Saved; message: string }>()
  const request = useRef<AbortController | null>(null)
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => () => request.current?.abort(), [])
  useLayoutEffect(() => {
    if (!error) return
    const box = list.current?.querySelector<HTMLElement>('.failure')
    box?.querySelector('button')?.focus({ preventScroll: true })
    box?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [error])
  useLayoutEffect(() => {
    const menu = list.current
    const header = menu?.previousElementSibling
    if (!menu || !header) return
    const observer = new ResizeObserver(() =>
      menu.style.setProperty('--recent-clearance', header.clientHeight + 6 + 'px'),
    )
    observer.observe(header)
    return () => observer.disconnect()
  }, [open])
  if (!others.length) return null

  function close() {
    request.current?.abort()
    request.current = null
    pending(undefined)
    fail(undefined)
    show(false)
  }
  async function restore(item: Saved) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    pending(item)
    fail(undefined)
    try {
      const view = await reopen(catalog, item, {
        abort: controller.signal,
        compare: item.crop_id === pair.crop_id && item.cell_id !== pair.cell_id,
      })
      if (!controller.signal.aborted) resume(view)
    } catch (e) {
      if (!controller.signal.aborted) fail({ item, message: reason(e) })
    } finally {
      if (request.current === controller) {
        request.current = null
        pending(undefined)
      }
    }
  }

  return (
    <>
      <button
        className="flat recent-trigger"
        aria-haspopup="dialog"
        aria-label="Недавние календари"
        onClick={openDialogFrom(show)}
      >
        <History size={17} />
        Недавние
      </button>
      {open && (
        <Dialog title="Недавние календари" onClose={close}>
          <div className="recent-crops" ref={list}>
            <p>Вернитесь к выбранной дате. Здесь только календари из этой вкладки.</p>
            <LiveMessage message={loading ? 'Открываем календарь…' : ''} />
            {others.map((item) => {
              const crop = catalog.crops.find((c) => c.crop_id === item.crop_id)!
              const place = siteTitle(item) || catalog.places.find((p) => p.cell_id === item.cell_id)?.title
              return (
                <div key={item.entry}>
                  <button
                    type="button"
                    className="recent-choice"
                    aria-disabled={!!loading}
                    onClick={() => restore(item)}
                  >
                    <Botanical cropId={item.crop_id} />
                    <span>
                      <strong>
                        {crop.title}
                        {item.forecast_id && <span className="recent-forecast">С расчётом</span>}
                      </strong>
                      <small className="ym-hide-content">
                        {place} <span className="recent-date">· {pretty(item.date)}</span>
                      </small>
                    </span>
                    {loading === item ? <Busy /> : <ChevronRight size={19} />}
                  </button>
                  {error?.item === item && <Failure message={error.message} retry={() => restore(item)} />}
                </div>
              )
            })}
          </div>
        </Dialog>
      )}
    </>
  )
}
