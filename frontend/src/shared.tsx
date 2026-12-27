import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  ChevronDown,
  Check,
  Leaf,
  Info,
  LoaderCircle,
  MapPin,
  X,
  ShieldCheck,
  RotateCw,
} from 'lucide-react'
import { track, impression, newRequestId, type Method } from './analytics'
import { api, reason, errorCode, type Crop, type Place, type Pair, type Calendar, type Mode, type Week } from './api'
import { GuideArt } from './GuideArt'
import { Botanical } from './Botanical'
import { center, cities, siteKey, siteOf, siteTitle } from './geo'
import { MapPicker } from './MapPicker'
import './picker.css'

export function SeasonLeaves({ week, historical }: { week: Week; historical: boolean }) {
  return [2022, 2023, 2024, 2025, 2026]
    .filter((y) => !historical || !week.missing_years.includes(y))
    .map((y) => (
      <i key={y} className={week.hit_years.includes(y) ? 'yes' : week.missing_years.includes(y) ? 'absent' : ''} />
    ))
}

export const canAnimate = () =>
  !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.querySelector('.app.paused')

export function useExpandedPanel(open: boolean, selection = '') {
  const section = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = section.current
    if (!open || !panel) return
    const container = panel.closest('dialog, aside')
    const bounds = container?.getBoundingClientRect()
    const bottom = Math.min(innerHeight, bounds?.bottom ?? innerHeight)
    // A week title only overlaps material in its own card. The day plan
    // below it, and disclosures in other cards, keep their full height.
    const header =
      container?.querySelector<HTMLElement>('.modal-head') ??
      panel.closest('.details')?.querySelector<HTMLElement>('.week-heading')
    const inset = header && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0
    const top = Math.max(0, bounds?.top ?? 0) + inset
    // Keep the observation name above its note if the disclosure and at
    // least two lines of text can still fit. Retrying an error stays local.
    const parent = panel.parentElement
    const entry = parent?.hasAttribute('data-panel-entry') ? parent : null
    const button = panel.querySelector<HTMLElement>(':scope > button.disclosure[aria-expanded=true]')
    const together =
      entry &&
      button &&
      button.getBoundingClientRect().bottom - entry.getBoundingClientRect().top +
        2 * parseFloat(getComputedStyle(panel).lineHeight) + 12 <= bottom - top
    const target = together ? entry : panel
    const rect = target.getBoundingClientRect()
    if (rect.bottom <= bottom && (!button || rect.top >= top)) return
    target.style.scrollMarginTop = inset ? inset + 'px' : ''
    target.scrollIntoView({
      block: button && rect.height > bottom - top ? 'start' : 'nearest',
      inline: 'nearest',
      behavior: canAnimate() ? 'smooth' : 'instant',
    })
  }, [open, selection])
  return section
}

// WebKit on macOS doesn't focus a button on pointer clicks. Give the
// native dialog an explicit return target, also when opened by touch.
export function openDialogFrom(setOpen: (open: boolean) => void) {
  return (event: React.MouseEvent<HTMLButtonElement>) => {
    event.currentTarget.focus({ preventScroll: true })
    setOpen(true)
  }
}

export function Dialog({
  title,
  actions,
  children,
  onClose,
  sheet = false,
  markDemo = false,
  announcement,
}: {
  title: string
  actions?: ReactNode
  children: ReactNode
  onClose: () => void
  sheet?: boolean
  markDemo?: boolean
  announcement?: string
}) {
  const description = useId()
  const ref = useRef<HTMLDialogElement>(null)
  const drag = useRef<{ id: number; y: number } | null>(null)
  const closing = useRef(false)
  function dismiss() {
    if (closing.current) return
    const el = ref.current
    if (!sheet || !el || !canAnimate()) {
      onClose()
      return
    }
    closing.current = true
    const closingMotion = el.animate(
      [{ transform: getComputedStyle(el).transform }, { transform: 'translateY(103%)' }],
      { duration: 190, easing: 'cubic-bezier(.4,0,.8,.5)', fill: 'forwards' },
    )
    closingMotion.finished.then(onClose, onClose)
  }
  // Native close restores the triggering control only while the dialog is in the document.
  useLayoutEffect(() => {
    const el = ref.current!
    const trigger = document.activeElement
    el.showModal()
    return () => {
      el.close()
      // При быстром Escape во время загрузки стилей карты WebKit теряет
      // фокус. Дожидаемся следующего кадра, не прерывая переход к другому
      // элементу. После закрытия карточки календарь сам выбирает дату.
      if (sheet || document.activeElement !== document.body || !(trigger instanceof HTMLButtonElement)) return
      requestAnimationFrame(() => {
        if (trigger.isConnected && document.activeElement === document.body)
          trigger.focus({ preventScroll: true })
      })
    }
  }, [sheet])
  // Keep nested help boxes out of the sheet's scroll and gesture styles.
  return createPortal(
    <dialog
      ref={ref}
      className={sheet ? 'sheet' : ''}
      aria-label={title}
      aria-describedby={announcement ? description : undefined}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        dismiss()
      }}
      onClick={(e) => {
        if (e.target === ref.current) dismiss()
      }}
    >
      <div className="modal-inner">
        <div
          className="modal-head"
          onPointerDown={(e) => {
            if (
              !sheet ||
              !e.isPrimary ||
              e.pointerType === 'mouse' ||
              (e.target as HTMLElement).closest('button')
            )
              return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { id: e.pointerId, y: e.clientY }
          }}
          onPointerMove={(e) => {
            if (drag.current?.id !== e.pointerId || !canAnimate()) return
            const dy = Math.max(0, e.clientY - drag.current.y)
            if (ref.current) ref.current.style.transform = 'translateY(' + dy + 'px)'
          }}
          onPointerUp={(e) => {
            if (drag.current?.id !== e.pointerId) return
            const dy = e.clientY - drag.current.y
            drag.current = null
            if (dy > 72) dismiss()
            else if (ref.current) {
              ref.current.style.removeProperty('transform')
              if (canAnimate() && dy > 0)
                ref.current.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], {
                  duration: 170,
                  easing: 'ease-out',
                })
            }
          }}
          onPointerCancel={() => {
            drag.current = null
            ref.current?.style.removeProperty('transform')
          }}
        >
          <h2>
            {sheet && actions ? <span className="journal-date" key={title}>{title}</span> : title}
          </h2>
          <button className="icon" aria-label="Закрыть" onClick={dismiss}>
            <X />
          </button>
          {actions}
          {markDemo && <DemoBadge />}
        </div>
        {sheet && <LiveMessage id={description} message={announcement ?? ''} />}
        {children}
      </div>
    </dialog>,
    document.querySelector('.app') ?? document.body,
  )
}
// Register an empty region before announcing a new result. Outside a modal the
// rest of the page is inert, so the active region belongs to the sheet itself.
export function LiveMessage({ message, id }: { message: string; id?: string }) {
  const [content, setContent] = useState('')
  useEffect(() => {
    if (!message) {
      setContent('')
      return
    }
    const frame = requestAnimationFrame(() => setContent(message))
    return () => cancelAnimationFrame(frame)
  }, [message])
  return (
    <div className="sr" id={id} role="status" aria-live="polite" aria-atomic="true">
      {content}
    </div>
  )
}
export function DemoBadge() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="badge" aria-haspopup="dialog" onClick={openDialogFrom(setOpen)}>
        <span className="dot" />
        Демо · условные данные
        <Info size={15} />
      </button>
      {open && (
        <Dialog title="Демонстрационный календарь" onClose={() => setOpen(false)}>
          <p>
            Даты работ и сигналы придуманы для показа интерфейса. Цифры помогают понять, как читать календарь.
            По ним нельзя судить о состоянии растений на вашем участке.
          </p>
          <button className="primary" onClick={() => setOpen(false)}>
            Понятно
          </button>
        </Dialog>
      )}
    </>
  )
}
export function Help({ close, historical = false }: { close: () => void; historical?: boolean }) {
  return (
    <Dialog title="Как это работает" onClose={close}>
      <ol className="steps garden-guide" role="list">
        {(historical
          ? [
              ['Выберите культуру и место', 'Начните вводить название города или отметьте участок на карте.'],
              [
                'Откройте календарь',
                'Нажмите на месяц, чтобы увидеть весь год. Выберите день, чтобы посмотреть работы и стадии роста, например цветение.',
              ],
              [
                'Запланируйте осмотр',
                <>
                  Если есть кнопка «Рассчитать риск», нажмите её. <span>«3 из 5»</span> означает, что условия
                  для болезни повторялись в трёх из пяти сезонов. Это повод осмотреть растения.
                </>,
              ],
            ]
          : [
              [
                'Выберите культуру и место',
                'Начните вводить город или выберите участок на карте средней полосы России. Для календаря достаточно района размером около 10 км.',
              ],
              [
                'Посмотрите сроки работ',
                'В календаре можно перейти к посадке или сбору урожая одним нажатием.',
              ],
              [
                'Рассчитайте риск',
                'Недельные полосы покажут, как часто условия повторялись за пять сезонов. Это ориентир для наблюдения.',
              ],
              [
                'Откройте неделю',
                'Выберите дату, чтобы посмотреть признаки болезни. Для недель с сигналом можно добавить осмотр в календарь.',
              ],
            ]
        ).map(([title, copy], i) => (
          <li key={i}>
            <GuideArt step={i} />
            <div>
              <strong>{title}</strong>
              <p>{copy}</p>
            </div>
          </li>
        ))}
      </ol>
      <button className="primary" onClick={close}>
        Понятно
      </button>
    </Dialog>
  )
}
export const Busy = () => <LoaderCircle size={19} className="spin" aria-hidden />
export function Failure({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="failure" role="alert">
      {message}{' '}
      <button type="button" onClick={retry}>
        <RotateCw size={16} />
        Повторить
      </button>
    </div>
  )
}

type Option = { value: string; label: string; aliases?: string[]; region?: string }

const normalize = (text: string) =>
  text
    .normalize('NFC')
    .trim()
    .toLocaleLowerCase('ru')
    .replaceAll('ё', 'е')
    .replace(/[\s‐‑‒–—-]+/g, '')

// Подсвечиваем только буквальное совпадение. У синонима вроде «клубника»
// нет соответствующего фрагмента в названии «Земляника садовая».
function matchedTitle(title: string, query: string) {
  if (!query) return title
  const start = title.toLocaleLowerCase('ru').indexOf(query.toLocaleLowerCase('ru'))
  if (start < 0) return title
  const end = start + query.length
  return (
    <>
      {title.slice(0, start)}
      <mark>{title.slice(start, end)}</mark>
      {title.slice(end)}
    </>
  )
}

const cropTitle = 'Что выращиваете?'
const submitTitle = 'Показать календарь'

// The same text must wrap into the same number of lines before and after the
// catalogue arrives, including when a browser enforces a larger minimum font.
function PickerCaption({ id, place, count }: { id?: string; place?: boolean; count?: number }) {
  return (
    <label htmlFor={id} className={place ? undefined : 'crop-label'}>
      {place ? (
        <>
          Где <span className="long-label">находится </span>участок?
        </>
      ) : (
        <>
          {cropTitle}
          <small aria-hidden="true">{count ?? <i className="counter-space" />} культур</small>
        </>
      )}
    </label>
  )
}

function Picker({
  label,
  hint,
  items,
  place = false,
  value,
  onChange,
  disabled,
  mapButton,
  flow_id,
}: {
  label: string
  hint: string
  items: Option[]
  place?: boolean
  value: string
  onChange: (id: string) => void
  disabled: boolean
  mapButton?: ReactNode
  flow_id: string
}) {
  const id = useId()
  const [open, show] = useState(false)
  const [cursor, setCursor] = useState(-1)
  const selected = items.find((i) => i.value === value)
  const [query, write] = useState(selected?.label ?? '')
  const input = useRef<HTMLInputElement>(null)
  const field = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const raw = selected ? '' : query.trim()
  const [name, ...regionParts] = place ? raw.replace(/^(?:г\.\s*|г\s+|город\s+)/iu, '').split(',') : [raw]
  const search = normalize(name)
  const region = normalize(regionParts.join(' ')).replace(/\.$/, '')
  const choices = !raw
    ? items
    : items.filter((item) => {
        if (!search) return false
        const title = normalize(item.label)
        if (place)
          return title.startsWith(search) && (!region || normalize(item.region ?? '').includes(region))
        return title.includes(search) || item.aliases?.some((alias) => normalize(alias).includes(search))
      })
  const active = open && cursor >= 0 ? choices[cursor] : undefined

  const close = useCallback(() => {
    show(false)
    setCursor(-1)
  }, [])

  const trackOpen = useEffectEvent(() => {
    track(place ? 'location_selector_open' : 'crop_selector_open', { flow_id })
  })
  useEffect(() => {
    if (open) trackOpen()
  }, [open])
  const empty = useRef(false)
  useEffect(() => {
    if (!open || place || choices.length || !search) {
      empty.current = false
      return
    }
    const timer = window.setTimeout(() => {
      if (empty.current) return
      empty.current = true
      track('crop_search_empty', { flow_id })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [open, place, search, choices.length, flow_id])
  // Enter or Escape can leave the keyboard in a closed picker. Treat the
  // confirmed label as a single value until the user moves the caret.
  useLayoutEffect(() => {
    const field = input.current
    if (!open && value && field && field === document.activeElement) field.select()
  }, [open, value])

  function navigate(e: React.KeyboardEvent<HTMLElement>) {
    if (
      e.currentTarget === menu.current &&
      choices.length &&
      ['Home', 'End', 'PageDown', 'PageUp'].includes(e.key)
    ) {
      e.preventDefault()
      const last = choices.length - 1
      const step = Math.max(1, Math.floor(e.currentTarget.clientHeight / 46))
      setCursor(
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? last
            : Math.min(last, Math.max(0, cursor + (e.key === 'PageDown' ? step : -step))),
      )
      return
    }
    if (e.nativeEvent.isComposing) return
    if (!open && selected && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      expand()
      return
    }
    if (e.key === 'Escape' && open) {
      e.stopPropagation()
      e.preventDefault()
      if (e.currentTarget === menu.current) input.current?.focus()
      close()
      return
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key) && choices.length) {
      e.preventDefault()
      const index = open ? cursor : choices.findIndex((item) => item.value === value)
      show(true)
      setCursor(
        e.key === 'ArrowDown' ? (index + 1) % choices.length : index <= 0 ? choices.length - 1 : index - 1,
      )
    }
    if (e.key === 'Enter' && open) {
      e.preventDefault()
      if (active) select(active)
      else if (search && choices.length === 1) select(choices[0])
      else if (place && search) {
        // «Бор» — полное название, даже когда в списке есть Боровск.
        // У одноимённых городов оставляем выбор пользователю.
        const exact = choices.filter((item) => normalize(item.label) === search)
        if (exact.length === 1) select(exact[0])
      }
    }
  }
  function select(o: Option) {
    if (document.activeElement === menu.current) input.current?.focus()
    onChange(o.value)
    write(o.label)
    close()
  }
  function expand() {
    if (open || disabled) return
    show(true)
    setCursor(items.findIndex((i) => i.value === value))
    if (value) input.current?.select()
  }
  function edit(text: string) {
    onChange('')
    write(text)
    setCursor(-1)
    show(true)
  }

  // Поповер остаётся потомком поля даже в модальном окне. Он не меняет высоту
  // формы и учитывает видимую область над экранной клавиатурой.
  useLayoutEffect(() => {
    const popup = menu.current
    const anchor = field.current
    if (!open || !popup || !anchor) return
    const mapTrigger = place ? anchor.parentElement?.querySelector('.open-map') : null
    const viewport = window.visualViewport
    const floating = typeof popup.showPopover === 'function'
    if (floating) popup.showPopover()
    let previousHeight = 0
    function position(event?: Event) {
      let rect = anchor!.getBoundingClientRect()
      const height = viewport?.height ?? innerHeight
      const resized = height !== previousHeight || event?.type === 'resize'
      previousHeight = height
      let top = viewport?.offsetTop ?? 0
      let bottom = top + height
      // A shrinking visual viewport can leave the focused input behind
      // the keyboard. Realign on resize, never fight an intentional scroll.
      if (
        resized &&
        input.current === document.activeElement &&
        (rect.bottom > bottom - 8 || rect.top < top + 8)
      ) {
        anchor!.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
        rect = anchor!.getBoundingClientRect()
        top = viewport?.offsetTop ?? 0
        bottom = top + height
      }
      if (rect.bottom <= top || rect.top >= bottom) {
        close()
        return
      }
      // Когда клавиатура заняла нижнюю часть экрана, оставляем «На карте»
      // доступной над полем и при открытом списке, в том числе при пустом поиске.
      const upperEdge = Math.min(rect.top, mapTrigger?.getBoundingClientRect().top ?? rect.top)
      const above = upperEdge - top
      const below = bottom - rect.bottom
      const up = below < (place ? 200 : 330) && above > below
      popup!.dataset.side = up ? 'above' : 'below'
      // Семь строк культур по 46 px, внутренние отступы и рамка.
      popup!.style.maxHeight = Math.min(place ? 340 : 334, Math.max(0, (up ? above : below) - 18)) + 'px'
      if (!floating) {
        popup!.style.bottom = up ? 'calc(100% + ' + (rect.top - upperEdge + 7) + 'px)' : ''
        return
      }
      popup!.style.left = rect.left + 'px'
      popup!.style.width = rect.width + 'px'
      popup!.style.top = up ? 'auto' : rect.bottom + 7 + 'px'
      popup!.style.bottom = up ? innerHeight - upperEdge + 7 + 'px' : 'auto'
    }
    const outside = (e: Event) => {
      if (e.target instanceof Node && !anchor.contains(e.target)) close()
    }
    position()
    const listeners = new AbortController()
    const opts = { signal: listeners.signal, passive: true, capture: true }
    window.addEventListener('pointerdown', outside, opts)
    window.addEventListener('wheel', outside, opts)
    window.addEventListener('scroll', position, opts)
    window.addEventListener('resize', position, opts)
    window.addEventListener('animationend', position, opts)
    viewport?.addEventListener('scroll', position, opts)
    viewport?.addEventListener('resize', position, opts)
    return () => listeners.abort()
  }, [close, open, place])

  useLayoutEffect(() => {
    const popup = menu.current
    if (!popup) return
    const option = document.getElementById(id + cursor)
    if (!option) {
      popup.scrollTop = 0
      return
    }
    // При повороте или появлении экранной клавиатуры меняется высота
    // списка. Прокрутка внутри него сама по себе не возвращает к выбору.
    const reveal = () => {
      const bounds = popup.getBoundingClientRect()
      const row = option.getBoundingClientRect()
      if (row.top < bounds.top) popup.scrollTop -= bounds.top - row.top + 5
      else if (row.bottom > bounds.bottom) popup.scrollTop += row.bottom - bounds.bottom + 5
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(popup)
    return () => observer.disconnect()
  }, [cursor, id, open, query])

  const clear = selected ? open : !!query
  const group = place ? 'населённых пунктов' : 'культур'
  return (
    <div className={'picker ' + (open ? 'expanded' : '')}>
      <PickerCaption id={id} place={place} count={items.length} />
      <div
        className="input-wrap"
        data-picked={selected ? true : undefined}
        ref={field}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) close()
        }}
        onClick={(e) => {
          if (e.target !== input.current && !menu.current?.contains(e.target as Node)) {
            input.current?.focus()
            expand()
          }
        }}
      >
        {place ? <MapPin key={value} /> : selected ? <Botanical key={value} cropId={value} /> : <Leaf />}
        <input
          ref={input}
          id={id}
          placeholder={hint}
          disabled={disabled}
          role="combobox"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className="ym-disable-keys"
          maxLength={64}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? id + 'list' : undefined}
          aria-activedescendant={active ? id + cursor : undefined}
          aria-invalid={!!query && !value && !open}
          aria-describedby={!!query && !value && !open ? id + 'hint' : undefined}
          value={selected?.label ?? query}
          onFocus={expand}
          onMouseDown={(e) => {
            // WebKit can put the caret back inside a confirmed name after
            // click. Start a new search with the whole previous value selected.
            if (selected && !open && e.button === 0) {
              e.preventDefault()
              e.currentTarget.focus()
            }
          }}
          onClick={() => {
            expand()
            if (value) input.current?.select()
          }}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={navigate}
        />
        {selected && (
          <span className="picked-label ym-hide-content" aria-hidden>
            {selected.label}
          </span>
        )}
        <button
          type="button"
          className="picker-action"
          disabled={disabled}
          tabIndex={-1}
          aria-label={
            clear
              ? place
                ? 'Очистить населённый пункт'
                : 'Очистить культуру'
              : (open ? 'Скрыть список ' : 'Открыть список ') + group
          }
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation()
            input.current?.focus()
            if (clear) edit('')
            else if (open) close()
            else expand()
          }}
        >
          {clear ? <X size={18} /> : <ChevronDown className="down" />}
        </button>
        {open && (
          <div
            className="picker-popup"
            ref={menu}
            popover="manual"
            tabIndex={choices.length > 1 ? 0 : undefined}
            role="group"
            aria-label={place ? 'Просмотр городов' : 'Просмотр культур'}
            aria-activedescendant={active ? id + cursor : undefined}
            onKeyDown={navigate}
            onMouseDown={(e) => e.preventDefault()}
          >
            {!choices.length && (
              <div className="notice" role="status">
                {place
                  ? 'Такого пункта нет в списке. Введите ближайший город или выберите район на карте.'
                  : 'Такой культуры пока нет. Измените запрос.'}
              </div>
            )}
            <ul
              id={id + 'list'}
              role="listbox"
              aria-label={label}
              className={place ? 'city-list' : 'crop-list'}
            >
              {choices.map((item, i) => (
                <li
                  key={item.value}
                  id={id + i}
                  role="option"
                  aria-label={place ? undefined : item.label}
                  aria-selected={value === item.value}
                  className={cursor === i ? 'highlight' : ''}
                  onClick={() => select(item)}
                >
                  {place ? <MapPin size={18} aria-hidden /> : <Botanical cropId={item.value} />}
                  <span>
                    {place ? item.label : matchedTitle(item.label, raw)}
                    {place && item.region && <small>{item.region}</small>}
                  </span>
                  {place && item.value === value && <Check size={18} aria-hidden />}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {mapButton}
      {!!query && !value && !open && (
        <span className="choose-hint" id={id + 'hint'}>
          {choices.length
            ? 'Подтвердите вариант из списка.'
            : place
              ? 'Введите ближайший город или выберите район на карте.'
              : 'Выберите культуру из списка.'}
        </span>
      )}
    </div>
  )
}

function TrailBloom({ last = false }: { last?: boolean }) {
  return (
    <svg className={last ? 'trail-bloom last' : 'trail-bloom'} viewBox="0 0 108 30" focusable="false">
      <path
        d="M1 29Q27 29 43 23Q59 19 75 26L107 29M38 25Q55 21 55 11"
        fill="none"
        stroke="#71974a"
        strokeWidth="2"
      />
      <path
        fill="#5c953f"
        d="M35 26Q16 31 12 16Q30 14 35 26M59 22Q64 9 78 7Q76 21 59 22M84 27Q94 17 102 21Q99 28 84 27"
      />
      <path fill="#91b947" d="M46 23Q32 21 29 5Q44 7 46 23M70 25Q77 12 89 14Q86 26 70 25" />
      <path
        stroke="#deeda5"
        strokeWidth="1.3"
        strokeLinecap="round"
        fill="none"
        d="M34 26l-15-6m26 3-10-12m26 10 12-10m-1 13 10-7"
      />
      <g className="trail-flower">
        {[0, 72, 144, 216, 288].map((turn) => (
          <path
            key={turn}
            transform={`rotate(${turn} 55 13)`}
            d="M55 14C42 5 54-3 58 3Q62 8 55 14"
            stroke="#cb8738"
            strokeWidth=".7"
            fill="currentColor"
          />
        ))}
        <circle cx="55" cy="13" r="5" fill="#ef9825" />
        <circle cx="54" cy="12" r="3" fill="#ffd566" />
      </g>
    </svg>
  )
}

// The drawing follows confirmed choices in either order. The form controls remain
// the only source of state, including after clearing a field or navigating back.
function GardenTrail({ steps }: { steps: number }) {
  const shell = useId()
  return (
    <div className="garden-trail" data-steps={steps} aria-hidden>
      <div className="vine" />
      {steps > 0 && <TrailBloom />}
      {steps === 2 && <TrailBloom last />}
      <div className="ladybird">
        <svg viewBox="0 0 46 32" focusable="false">
          <defs>
            <radialGradient id={shell} cx=".38" cy=".2" r=".82">
              <stop stopColor="#ff9b67" />
              <stop offset=".6" stopColor="#f04323" />
              <stop offset="1" stopColor="#a92a16" />
            </radialGradient>
          </defs>
          <g stroke="#313625" strokeWidth="2" fill="none" strokeLinecap="round">
            <path d="M12 22l-5 5m12-5-3 6m10-6 3 6m7-12q0-6 5-7m-3 9q3-5 6-4" />
            <path d="M31 13q6 0 8 7 0 6-13 5H8q-5-2-2-6Z" fill="#262b21" />
          </g>
          <circle cx="35" cy="18" r="1.8" fill="#fffdf3" />
          <path
            fill={`url(#${shell})`}
            stroke="#a82c16"
            strokeWidth="1.1"
            d="M4 20C3 1 32-1 33 18c-6 6-21 7-29 2Z"
          />
          <path d="M5 19q8-11 25-8" fill="none" stroke="#812b16" strokeWidth="1.3" />
          <g fill="#382922">
            <circle cx="11" cy="12" r="2.3" />
            <circle cx="17" cy="18" r="3" />
            <circle cx="26" cy="15" r="2.3" />
          </g>
          <path d="M14 9q4-3 9-1" fill="none" stroke="#fff9d8" strokeLinecap="round" strokeWidth="2.2" />
        </svg>
      </div>
    </div>
  )
}

function LocationHint() {
  return (
    <div className="hint">
      <ShieldCheck size={17} aria-hidden />
      <span>Точный адрес не нужен. Достаточно выбрать ближайший город или район на карте.</span>
    </div>
  )
}

// Keep the heading in place while the catalogue is loading. Do not mount
// controls, read the saved selection or count a form impression until ready.
export function CatalogWait() {
  return (
    <div className="pair-card waiting-catalog">
      <div className="fields" aria-hidden>
        <div className="picker">
          <PickerCaption />
        </div>
        <div className="picker">
          <PickerCaption place />
          <span className="open-map">На карте</span>
        </div>
        <span className="action-space">{submitTitle}</span>
      </div>
      <LocationHint />
      <div role="status">
        <GuideArt step={1} />
        Загружаем календарь…
      </div>
    </div>
  )
}

export function PairForm({
  crops,
  places,
  config,
  initial,
  onReady,
  onRelabel,
  cancel,
}: {
  crops: Crop[]
  places: Place[]
  config: { mode: Mode }
  initial?: Pair
  onReady: (pair: Pair, calendar: Calendar, renewed?: boolean) => void
  onRelabel?: (town: number | undefined) => void
  cancel?: () => void
}) {
  const [flow_id, newAttempt] = useState(newRequestId)
  const form = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => {
    if (initial) return
    const node = form.current!
    function shown() {
      const area = node.getBoundingClientRect()
      if (document.visibilityState === 'visible' && area.top < innerHeight && area.bottom > 0)
        impression('landing_view', { flow_id })
    }
    shown()
    const observer = new IntersectionObserver(shown)
    observer.observe(node)
    document.addEventListener('visibilitychange', shown)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', shown)
    }
  }, [initial, flow_id])
  // Keep only confirmed IDs in this landing page's history entry. Reopening
  // the form must not log a selection, issue a calculation or save free text.
  const [crop, chooseCrop] = useState(() => {
    const id = initial?.crop_id ?? history.state?.selection?.crop
    return crops.find((item) => item.crop_id === id)?.crop_id ?? ''
  })
  const [place, choosePlace] = useState(() => {
    if (initial) return siteKey(initial)
    const key = history.state?.selection?.place
    if (!key || typeof key !== 'string') return ''
    const site = siteOf(key)
    return places.some((item) => item.cell_id === site.cell_id) || center(site.cell_id) ? siteKey(site) : ''
  })
  useLayoutEffect(() => {
    if (initial) return
    const saved = history.state?.selection
    if (saved?.crop === crop && saved?.place === place) return
    if (!saved && !crop && !place) return
    try {
      history.replaceState({ ...history.state, selection: { crop, place } }, '')
    } catch {
      // The form still works if browser history updates are unavailable.
    }
  }, [crop, place, initial])
  const [mapping, showMap] = useState(false)
  const options: Option[] = places.map((p) => ({ value: p.cell_id, label: p.title, region: p.region }))
  for (const city of cities) {
    if (!places.some((p) => p.cell_id === city.value))
      options.push({ value: city.value, label: city.label, region: city.region })
  }
  if (place && !options.some((i) => i.value === place))
    options.unshift({ value: place, label: siteTitle(siteOf(place)) })
  const [error, fail] = useState('')
  const [loading, load] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  useLayoutEffect(() => {
    // WebKit иногда оставляет фокус в отключённом поле. Если за время
    // запроса пользователь перешёл в справку или на «Отмена», не мешаем.
    const active = document.activeElement
    if (error && (active === document.body || form.current?.querySelector('.fields')?.contains(active)))
      form.current?.querySelector<HTMLButtonElement>('.failure button')?.focus()
  }, [error])

  function selectionFlow(previous: string, next: string) {
    // После потери ответа сервер уже мог связать попытку с этой парой.
    // Повтор сохраняет её идентификатор до фактической правки.
    if (!error || previous === next) return flow_id
    const id = newRequestId()
    newAttempt(id)
    fail('')
    return id
  }
  function changePlace(id: string, method: Method = 'list') {
    const flow = selectionFlow(place, id)
    choosePlace(id)
    if (id) track('location_selected', { flow_id: flow, method })
  }

  async function submit() {
    if (!crop || !place || pending.current) return
    const pair = { crop_id: crop, ...siteOf(place) }
    if (initial && initial.cell_id === pair.cell_id && initial.crop_id === crop && onRelabel) {
      onRelabel(pair.town)
      return
    }
    track('calendar_click', { flow_id, crop_id: crop })
    const ctrl = (pending.current = new AbortController())
    fail('')
    load(true)
    try {
      let renewed = false
      const cal = await api.calendar(
        pair,
        config.mode,
        ctrl.signal,
        (r) => {
          renewed = r.headers.get('X-Visit-Renewed') === '1'
        },
        { flow_id },
      )
      if (!ctrl.signal.aborted) onReady(pair, cal, renewed)
    } catch (e) {
      if (!ctrl.signal.aborted) {
        fail(reason(e))
        track('error_view', { flow_id, crop_id: crop, stage: 'calendar', error_code: errorCode(e) })
      }
    } finally {
      pending.current = null
      load(false)
    }
  }
  return (
    <form
      ref={form}
      aria-busy={loading}
      className="pair-card choice ym-hide-content"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      {!initial && <GardenTrail steps={Number(!!crop) + Number(!!place)} />}
      <div className="fields">
        <Picker
          flow_id={flow_id}
          label={cropTitle}
          hint="Выберите культуру"
          items={crops.map((c) => ({
            value: c.crop_id,
            label: c.title,
            aliases: c.aliases,
          }))}
          value={crop}
          disabled={loading}
          onChange={(id) => {
            const flow = selectionFlow(crop, id)
            chooseCrop(id)
            if (id) track('crop_selected', { flow_id: flow, crop_id: id })
          }}
        />
        <Picker
          flow_id={flow_id}
          place
          label="Где находится участок?"
          hint="Населённый пункт"
          items={options}
          mapButton={
            <button
              className="open-map"
              type="button"
              disabled={loading}
              aria-haspopup="dialog"
              onClick={(event) => {
                track('map_open', { flow_id })
                openDialogFrom(showMap)(event)
              }}
            >
              <GuideArt step={0} />
              На карте
            </button>
          }
          value={place}
          disabled={loading}
          onChange={changePlace}
        />
        <button type="submit" className="primary go" disabled={!crop || !place || loading}>
          {loading ? (
            <>
              <Busy />
              Загружаем…
            </>
          ) : (
            <>
              {submitTitle}
              {crop && place ? <GuideArt step={1} /> : <ArrowRight size={20} />}
            </>
          )}
        </button>
      </div>
      <LocationHint />
      {mapping && (
        <Dialog
          title="Место участка"
          onClose={() => {
            track('map_cancel', { flow_id })
            showMap(false)
          }}
        >
          <MapPicker
            flow_id={flow_id}
            initial={siteOf(place)}
            onPick={(site, method) => {
              changePlace(siteKey(site), method)
              showMap(false)
            }}
          />
        </Dialog>
      )}
      {error && <Failure message={error} retry={submit} />}
      {cancel && (
        <button className="flat cancel" type="button" onClick={cancel}>
          Отмена
        </button>
      )}
    </form>
  )
}
