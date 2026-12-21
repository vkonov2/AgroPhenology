'use strict'

// Таблица остаётся доступной без JS и служит единственным источником данных для графика.
const panels = Array.from(document.querySelectorAll('.panels a'))
function selectPanel(id) {
  for (const tab of panels) {
    const active = tab.hash === '#' + id
    const panel = document.querySelector(tab.hash)
    tab.setAttribute('aria-current', String(active))
    panel.hidden = !active
    panel.querySelector('.panel-label').hidden = true
  }
  // Идентификатор вкладки не должен прокручивать страницу мимо фильтров при обновлении.
  document.querySelector('.filter form').action = location.pathname + '#view-' + id
  for (const a of document.querySelectorAll('.periods a, header [aria-label="Обновить отчёт"]'))
    a.hash = 'view-' + id
}
function syncPanel() {
  const id = location.hash.slice(1).replace(/^view-/, '')
  const panel = id && document.getElementById(id)?.closest('.panel')
  if (panel) selectPanel(panel.id)
  else if (!panels.some((t) => t.getAttribute('aria-current') === 'true')) {
    const first = panels.find((t) => Number(t.querySelector('b').textContent)) || panels[0]
    selectPanel(first.hash.slice(1))
  }
}
for (const tab of panels)
  tab.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    history.replaceState(null, '', '#view-' + tab.hash.slice(1))
    syncPanel()
  })
window.addEventListener('hashchange', syncPanel)
syncPanel()

const form = document.querySelector('.filter form')
const start = form.elements.from_at
const end = form.elements.to_at
function validateRange() {
  end.setCustomValidity(
    start.valueAsNumber >= end.valueAsNumber ? 'Выберите окончание позже начала периода.' : '',
  )
}
form.addEventListener('input', validateRange)

const day = 86400000
const stamp = (date) => Date.parse(date + 'T00:00:00Z')
const iso = (ms) => new Date(ms).toISOString().slice(0, 10)
const titleDate = (ms) =>
  new Date(ms).toLocaleDateString('ru-RU', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
function shortDate(ms) {
  const [, m, d] = iso(ms).split('-')
  return d + '.' + m
}
const compact = new Intl.NumberFormat('ru', { notation: 'compact', maximumFractionDigits: 1 })
function element(tag, cls, text) {
  const node = document.createElement(tag)
  node.className = cls
  if (text !== undefined) node.textContent = text
  return node
}

function chart(trend) {
  const select = trend.querySelector('select')
  const plot = trend.querySelector('.plot')
  const rows = [...trend.querySelectorAll('tbody tr')].map((tr) => ({
    date: stamp(tr.cells[0].textContent),
    values: [...tr.cells].slice(1).map((cell) => Number(cell.textContent)),
  }))
  const cards = [...trend.previousElementSibling.querySelectorAll('.stat')].map((card) => {
    const button = element('button', 'stat')
    button.type = 'button'
    button.dataset.key = card.dataset.key
    button.append(...card.childNodes)
    button.addEventListener('click', () => {
      select.value = card.dataset.key
      render()
    })
    card.replaceWith(button)
    return button
  })
  select.hidden = false
  plot.hidden = false
  const from = stamp(trend.dataset.start),
    to = stamp(trend.dataset.end)
  const span = 1 + (to - from) / day
  let lastWidth = 0,
    selectedDate = to,
    pinned = false
  function render() {
    if (!trend.clientWidth) return
    lastWidth = trend.clientWidth
    for (const card of cards) card.setAttribute('aria-pressed', String(card.dataset.key === select.value))
    const metric = select.selectedIndex
    const title = select.selectedOptions[0].textContent
    const maxBars = Math.max(6, Math.floor((plot.clientWidth - 38) / 24))
    const daysPerBar = Math.ceil(span / maxBars)
    const groups = Array.from({ length: Math.ceil(span / daysPerBar) }, (_, i) => ({
      start: from + i * day * daysPerBar,
      end: Math.min(to, from + ((i + 1) * daysPerBar - 1) * day),
      total: 0,
    }))
    for (const row of rows)
      groups[Math.floor((row.date - from) / day / daysPerBar)].total += row.values[metric]
    const max = Math.max(...groups.map((g) => g.total), 1)
    const tick = Math.max(1, Math.ceil(max / 4))
    const ceiling = tick * Math.ceil(max / tick)
    const bars = element('div', 'bars')
    bars.setAttribute('role', 'group')
    bars.setAttribute('aria-label', title + ' по датам. Для выбора используйте стрелки.')
    const readout = element('div', 'readout')
    const info = element('span', 'current')
    const open = element('a', 'detail', 'Открыть период →')
    readout.append(info, open)
    for (let i = 0; i <= ceiling; i += tick) {
      const step = element('div', 'tick')
      step.setAttribute('aria-hidden', 'true')
      step.style.bottom = (i / ceiling) * 100 + '%'
      step.append(element('span', '', compact.format(i)))
      bars.append(step)
    }
    const controls = []
    function show(i) {
      const current = groups[i]
      selectedDate = current.end
      info.textContent = controls[i].getAttribute('aria-label')
      for (const [j, control] of controls.entries()) {
        control.setAttribute('aria-pressed', String(i === j))
        control.tabIndex = i === j ? 0 : -1
      }
      const url = new URL(location.href)
      // Не расширять крайние дни при исходных границах внутри суток.
      if (current.start !== from || !url.searchParams.get('from_at'))
        url.searchParams.set('from_at', iso(current.start))
      if (current.end !== stamp(trend.dataset.cutoffDay) || !url.searchParams.get('to_at'))
        url.searchParams.set('to_at', iso(current.end + day))
      url.hash = 'view-' + trend.closest('.panel').id
      open.href = url.toString()
    }
    const space = Math.max(1, Math.ceil((groups.length * 73) / (plot.clientWidth - 38)))
    groups.forEach((g, i) => {
      const button = element('button', 'bar')
      controls.push(button)
      const range = titleDate(g.start) + (g.end > g.start ? ' – ' + titleDate(g.end) : '')
      button.type = 'button'
      button.setAttribute('aria-label', range + ' · ' + title + ' — ' + g.total.toLocaleString('ru'))
      button.append(element('i', ''))
      const value = element('span', 'value')
      value.textContent = compact.format(g.total)
      const column = element('div', 'column')
      column.style.setProperty('--value', (100 * g.total) / ceiling + '%')
      column.append(button, value)
      const last = groups.length - 1
      if (i === 0 || i === last || (i % space === 0 && last - i >= space)) {
        const label = element('span', 'label')
        label.textContent = shortDate(g.start)
        column.append(label)
      }
      // При движении от выбранного столбца к ссылке курсор пересекает соседние даты.
      const choose = () => {
        pinned = true
        show(i)
      }
      button.addEventListener('click', choose)
      button.addEventListener('pointerenter', (e) => {
        if (!pinned && e.pointerType === 'mouse') show(i)
      })
      button.addEventListener('focus', choose)
      button.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') pinned = false
        const target = {
          ArrowLeft: Math.max(i - 1, 0),
          ArrowRight: Math.min(i + 1, last),
          Home: 0,
          End: last,
        }[e.key]
        if (target !== undefined) {
          e.preventDefault()
          controls[target].focus()
        }
      })
      bars.append(column)
    })
    plot.replaceChildren(bars, readout)
    show(groups.findIndex((g) => g.start <= selectedDate && g.end >= selectedDate))
  }
  select.addEventListener('change', render)
  new ResizeObserver(() => {
    if (trend.clientWidth && trend.clientWidth !== lastWidth) {
      requestAnimationFrame(() => {
        if (trend.clientWidth !== lastWidth) render()
      })
    }
  }).observe(trend)
  render()
}
for (const trend of document.querySelectorAll('.trend')) chart(trend)

// Строки диаграммы уже прочитаны в исходном календарном порядке.
const collator = new Intl.Collator('ru', { numeric: true })
for (const table of document.querySelectorAll('.wide table')) {
  const body = table.tBodies[0]
  if (body.rows.length < 2) continue
  const headers = [...table.tHead.rows[0].cells]
  headers.forEach((th, i) => {
    const sort = element('button', 'sort', th.textContent)
    sort.type = 'button'
    th.replaceChildren(sort)
    sort.addEventListener('click', () => {
      const next =
        th.getAttribute('aria-sort') === 'ascending'
          ? 'descending'
          : th.hasAttribute('aria-sort') || i === 0
            ? 'ascending'
            : 'descending'
      for (const col of headers) col.removeAttribute('aria-sort')
      th.setAttribute('aria-sort', next)
      const value = (cell) => (cell.classList.contains('metric') ? cell.dataset.number : cell.textContent)
      const rows = [...body.rows].sort((a, b) => {
        const x = value(a.cells[i]),
          y = value(b.cells[i])
        if (x == null || y == null) return Number(x == null) - Number(y == null)
        const diff =
          Number.isFinite(Number(x)) && Number.isFinite(Number(y))
            ? Number(x) - Number(y)
            : collator.compare(x, y)
        return next === 'ascending' ? diff : -diff
      })
      body.append(...rows)
    })
  })
}
