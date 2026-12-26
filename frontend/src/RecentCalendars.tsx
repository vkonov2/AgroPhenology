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
  useLayoutEffect(() => () => request.current?.abort(), [])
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
      const view = await reopen(catalog, item, { abort: controller.signal })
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
          <div className="recent-crops">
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
                      <strong>{crop.title}</strong>
                      <small className="ym-hide-content">
                        {place} · {pretty(item.date)}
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
