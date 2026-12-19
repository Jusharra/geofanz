// Event Scout: review what the weekly job found. Nothing becomes an event
// without a tap here.
import {
  listScoutQueue,
  setCandidateStatus,
  approveCandidate,
  createVenueFromScout,
  listSourceRuns,
  listVendorLeads,
  updateVendorLeadStatus,
  listVenues,
} from '../lib/data.js'
import { escapeHtml, escapeAttr, toLocalInputValue } from '../lib/dom.js'
import { toastSuccess, toastError } from '../lib/toast.js'
import { parseCoord, parseCoordPair } from './venues.js'
import { SOURCES, MANUAL_LINKS } from '../../../agents/event-scout/sources.js'

const STALE_DAYS = 10
const LEAD_STATUSES = ['new', 'contacted', 'won', 'dead']
let venues = []

const safeHref = (url) => (/^https?:\/\//i.test(url ?? '') ? url : '#')
const dayLabel = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
const venueOptions = (selected) =>
  `<option value="">— pick a venue —</option>` +
  venues.map((v) => `<option value="${v.id}" ${v.id === selected ? 'selected' : ''}>${escapeHtml(v.name)}${v.active ? '' : ' (inactive)'}</option>`).join('')

export async function renderScoutSection(container) {
  let queue, runs, leads
  try {
    ;[queue, runs, leads, venues] = await Promise.all([listScoutQueue(), listSourceRuns(), listVendorLeads(), listVenues()])
  } catch (err) {
    if (!['PGRST205', '42P01'].includes(err.code)) throw err
    container.innerHTML = `
      <h2 class="font-condensed font-bold uppercase tracking-wide text-lg mb-3">Event Scout</h2>
      <div class="card p-4 text-sm text-white/70">The Event Scout tables aren't in the database yet. Apply <code>supabase/migrations/019_event_scout.sql</code>, then reload.</div>`
    return
  }

  container.innerHTML = `
    <h2 class="font-condensed font-bold uppercase tracking-wide text-lg mb-3">Event Scout</h2>
    <div class="grid lg:grid-cols-3 gap-6">
      <div class="lg:col-span-2 min-w-0 space-y-3">
        ${filtersHtml(queue)}
        <div class="flex flex-wrap items-center gap-2">
          <p class="text-sm text-white/70 mr-auto" aria-live="polite"><span id="queue-count"></span> waiting for review</p>
          <label class="flex items-center gap-1.5 text-xs text-white/70"><input type="checkbox" id="select-all" class="accent-hot" /> Select visible</label>
          <input id="bulk-reason" placeholder="Reason" class="field-input !w-36 text-xs py-1" />
          <button id="bulk-reject" class="btn-secondary text-xs py-1.5 px-3">Reject selected</button>
        </div>
        <div id="queue" class="space-y-3">
          ${queue.map(candidateHtml).join('')}
          <p id="queue-empty" class="text-sm text-white/70" hidden></p>
        </div>
      </div>
      <div class="space-y-4">
        ${healthHtml(runs)}
        ${manualHtml()}
        ${leadsHtml(leads)}
      </div>
    </div>`

  wireQueue(container, queue)
  container.querySelectorAll('[data-lead-set]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        await updateVendorLeadStatus(btn.dataset.lead, btn.dataset.leadSet)
        toastSuccess(`Lead marked ${btn.dataset.leadSet}.`)
        renderScoutSection(container)
      } catch (err) {
        toastError(err.message)
      }
    })
  )
}

function candidateHtml(c) {
  const start = c.starts_at ? toLocalInputValue(c.starts_at).split('T') : ['', '']
  const known = c.starts_at && !c.time_tbd
  // Never guess a time the source didn't give: leave it for the reviewer.
  const endIso = c.ends_at && !c.time_tbd ? c.ends_at : known ? new Date(new Date(c.starts_at).getTime() + 3 * 3600e3).toISOString() : null
  const endDate = c.ends_at ? toLocalInputValue(c.ends_at).split('T')[0] : start[0]
  const [endDay, endTime] = endIso ? toLocalInputValue(endIso).split('T') : [endDate, '']
  const doors = known ? toLocalInputValue(new Date(new Date(c.starts_at).getTime() - 3600e3).toISOString()).split('T')[1] : ''
  const field = (name, label, type, value, extra = '') =>
    `<div><label class="field-label">${label}</label><input name="${name}" type="${type}" value="${value ?? ''}" ${extra} class="field-input text-sm py-1" /></div>`

  return `
    <article class="card p-3.5" data-candidate="${c.id}">
      <div class="flex items-start gap-2.5">
        <input type="checkbox" data-pick class="accent-hot mt-1" aria-label="Select" />
        <div class="min-w-0 flex-1">
          <p class="font-semibold text-sm">${escapeHtml(c.title)}</p>
          <p class="text-xs text-white/40">
            ${c.starts_at ? dayLabel(c.starts_at) : 'no date'}${c.time_tbd ? ' · <span class="text-amber-400">time not given</span>' : ''}
            · ${escapeHtml(c.event_type)} · ${escapeHtml(c.city ?? 'city ?')} · score ${c.score}
            · <a class="underline" href="${escapeAttr(safeHref(c.source_url))}" target="_blank" rel="noopener">${escapeHtml(c.source_key)}</a>
          </p>
          ${c.matched_venue_id ? '' : `<p class="text-xs text-amber-400 mt-0.5" data-needs-venue>needs venue${c.venue_text ? ` — listed as “${escapeHtml(c.venue_text)}”` : ''}</p>`}
        </div>
      </div>

      <form data-approve-form class="mt-2.5 space-y-2" novalidate>
        <div class="flex gap-2">
          <select name="venue_id" class="field-select text-sm py-1 flex-1">${venueOptions(c.matched_venue_id)}</select>
          <button type="button" data-new-venue class="btn-secondary text-xs px-2.5 shrink-0">New venue</button>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          ${field('start_date', 'Start date', 'date', start[0])}
          ${field('start_time', 'Start time', 'time', known ? start[1] : '')}
          ${field('end_date', 'End date', 'date', endDay)}
          ${field('end_time', 'End time', 'time', endTime)}
        </div>
        <div class="grid grid-cols-2 gap-2">
          ${field('doors_time', 'Doors open', 'time', doors)}
          ${field('attendance', 'Expected attendance', 'number', c.expected_attendance, 'min="0" step="1" inputmode="numeric"')}
        </div>
        <div class="flex flex-wrap gap-2 items-center">
          <button type="submit" class="btn-primary text-sm py-1.5 px-4">Approve</button>
          <button type="button" data-duplicate class="btn-secondary text-xs py-1.5 px-3">Duplicate</button>
          <input name="reason" placeholder="Reject reason" class="field-input text-xs py-1 flex-1 min-w-32" />
          <button type="button" data-reject class="btn-secondary text-xs py-1.5 px-3">Reject</button>
        </div>
        <p data-error class="text-sm text-red-400"></p>
      </form>

      <form data-venue-form class="hidden mt-3 border-t border-white/10 pt-3 space-y-2" novalidate>
        <p class="text-xs font-bold uppercase tracking-wide text-hot">Create venue (starts inactive)</p>
        <div class="grid grid-cols-2 gap-2">
          <input name="name" placeholder="Name" value="${escapeAttr(c.venue_text ?? '')}" class="field-input text-sm py-1" />
          <input name="address" placeholder="Address" class="field-input text-sm py-1" />
          <input name="latitude" placeholder="Latitude" inputmode="decimal" autocomplete="off" class="field-input text-sm py-1" />
          <input name="longitude" placeholder="Longitude" inputmode="decimal" autocomplete="off" class="field-input text-sm py-1" />
          <input name="radius" type="number" value="300" min="25" max="3219" aria-label="Radius in meters" class="field-input text-sm py-1" />
          <select name="mode" class="field-select text-sm py-1"><option value="event">event</option><option value="always_on">always_on</option></select>
        </div>
        <button type="submit" class="btn-secondary text-sm py-1.5 px-3">Create venue</button>
        <div data-nearby class="hidden text-xs text-amber-400 space-y-1.5"></div>
        <p data-venue-error class="text-sm text-red-400"></p>
      </form>
    </article>`
}

function healthHtml(runs) {
  const now = Date.now()
  const rows = SOURCES.map((s) => {
    const mine = runs.filter((r) => r.source_key === s.key)
    const last = mine[0]
    const lastOk = mine.find((r) => r.ok)
    const stale = s.enabled && (!lastOk || now - new Date(lastOk.ran_at).getTime() > STALE_DAYS * 86400e3)
    const state = !s.enabled
      ? '<span class="text-white/30">off</span>'
      : !last
        ? '<span class="text-white/40">never run</span>'
        : last.ok
          ? `<span class="text-live">ok</span> · ${last.items_found}`
          : '<span class="text-red-400">error</span>'
    const detail = !s.enabled ? s.note : last && !last.ok ? last.error : ''
    return `
      <li class="py-1.5 border-t border-white/5 first:border-0">
        <div class="flex justify-between gap-2 text-xs"><span class="text-white/70">${escapeHtml(s.label)}</span><span class="shrink-0">${state}</span></div>
        <div class="text-[11px] text-white/30">${last ? `last run ${new Date(last.ran_at).toLocaleDateString()}` : ''}</div>
        ${detail ? `<div class="text-[11px] text-white/40">${escapeHtml(detail)}</div>` : ''}
        ${stale ? `<div class="text-[11px] text-amber-400">No successful run in ${STALE_DAYS} days.</div>` : ''}
      </li>`
  }).join('')
  return `<section class="card p-3.5"><h3 class="font-condensed font-bold uppercase tracking-wide text-sm mb-1">Source health</h3><ul>${rows}</ul></section>`
}

function manualHtml() {
  return `
    <section class="card p-3.5">
      <h3 class="font-condensed font-bold uppercase tracking-wide text-sm mb-1">Check manually</h3>
      <p class="text-[11px] text-white/40 mb-1.5">Not automated — glance at these yourself.</p>
      <ul class="space-y-1">${MANUAL_LINKS.map((l) => `<li><a class="text-xs underline text-white/70" href="${l.url}" target="_blank" rel="noopener">${escapeHtml(l.label)}</a></li>`).join('')}</ul>
    </section>`
}

function leadsHtml(leads) {
  const rows = leads
    .map(
      (l) => `
      <li class="py-2 border-t border-white/5 first:border-0 ${l.status === 'dead' ? 'opacity-50' : ''}">
        <p class="text-sm">${escapeHtml(l.business_name)}</p>
        <p class="text-[11px] text-white/40">${escapeHtml(l.note ?? '')}${l.lead_date ? ` · ${escapeHtml(l.lead_date)}` : ''} · <a class="underline" href="${escapeAttr(safeHref(l.source_url))}" target="_blank" rel="noopener">source</a></p>
        <div class="flex gap-1 mt-1">
          ${LEAD_STATUSES.map((s) => `<button data-lead="${l.id}" data-lead-set="${s}" class="text-[11px] px-2 py-0.5 rounded-full border ${l.status === s ? 'bg-hot border-hot text-white' : 'border-white/15 text-white/50'}">${s}</button>`).join('')}
        </div>
      </li>`
    )
    .join('')
  return `<section class="card p-3.5"><h3 class="font-condensed font-bold uppercase tracking-wide text-sm mb-1">Vendor leads (${leads.length})</h3><ul>${rows || '<li class="text-xs text-white/40">None yet.</li>'}</ul></section>`
}

function filtersHtml(queue) {
  const cities = new Map()
  for (const { city } of queue) {
    const label = city?.trim()
    if (label) cities.set(label.toLowerCase(), label)
  }
  const select = (name, label, options) => `
    <label class="min-w-0"><span class="field-label">${label}</span>
      <select name="${name}" class="field-select w-full text-sm">
        ${options.map(([value, text]) => `<option value="${escapeAttr(value)}">${escapeHtml(text)}</option>`).join('')}
      </select>
    </label>`
  return `<div id="scout-filters" role="group" aria-label="Filter candidates" class="card p-3 grid grid-cols-2 sm:grid-cols-3 gap-3 items-end">
    <label class="col-span-2 min-w-0"><span class="field-label">Search</span>
      <input name="search" type="search" placeholder="Event name or venue" class="field-input w-full min-w-0 text-sm" />
    </label>
    ${select('time', 'Start time', [['', 'All times'], ['missing', 'Missing start time'], ['known', 'Time provided']])}
    ${select('type', 'Event type', [['', 'All types'], ...['sports','concert','festival','nightlife','professional','other'].map(t => [t, t[0].toUpperCase() + t.slice(1)])])}
    ${select('city', 'City', [['', 'All cities'], ...Array.from(cities).sort(([a],[b]) => a.localeCompare(b)), ['?', 'City unknown']])}
    ${select('venue', 'Venue status', [['', 'All venues'], ['missing', 'Needs venue'], ['matched', 'Venue matched']])}
    ${['from','through'].map(name => `<label class="min-w-0"><span class="field-label">Starts ${name}</span>
      <input type="date" name="${name}" class="field-input w-full min-w-0 text-sm" /></label>`).join('')}
    ${select('sort', 'Sort by', [['score', 'Highest score'], ['date', 'Earliest first']])}
    <button type="button" class="btn-secondary text-xs" data-clear>Clear filters</button>
  </div>`
}

function wireQueue(container, queue) {
  const count = container.querySelector('#queue-count')
  const filters = container.querySelector('#scout-filters')
  const all = container.querySelector('#select-all')
  const empty = container.querySelector('#queue-empty')
  const byId = new Map(queue.map(c => [c.id, c]))
  const venueNames = new Map(venues.map(v => [v.id, v.name]))
  const visible = () => [...container.querySelectorAll('[data-candidate]:not([hidden])')]
  const syncSelection = () => {
    const cards = visible()
    const picked = cards.filter(card => card.querySelector('[data-pick]').checked).length
    all.disabled = !cards.length
    all.checked = picked > 0 && picked === cards.length
    all.indeterminate = picked > 0 && picked < cards.length
  }
  const applyFilters = () => {
    const read = name => filters.querySelector(`[name="${name}"]`).value
    const type = read('type'), city = read('city'), venue = read('venue')
    const from = read('from'), through = read('through')
    const search = read('search').trim().toLowerCase()
    const time = read('time')
    const invalid = from && through && from > through
    const cards = container.querySelectorAll('[data-candidate]')
    let shown = 0
    for (const card of cards) {
      const c = byId.get(card.dataset.candidate)
      const date = toLocalInputValue(c.starts_at).slice(0, 10)
      const matches = (!type || type === c.event_type)
        && (!time || time === (c.time_tbd || !c.starts_at ? 'missing' : 'known'))
        && (!search || [c.title, c.venue_text, venueNames.get(c.matched_venue_id)]
          .some(name => name?.toLowerCase().includes(search)))
        && (!city || city === (c.city?.trim().toLowerCase() || '?'))
        && (!venue || venue === (c.matched_venue_id ? 'matched' : 'missing'))
        && (!from || date >= from) && (!through || (date && date <= through))
      card.hidden = !matches
      if (matches) shown++
      else card.querySelector('[data-pick]').checked = false
    }
    count.textContent = `${shown} of ${cards.length}`
    empty.hidden = shown > 0
    empty.textContent = invalid ? 'Choose an end date on or after the start date.'
      : cards.length ? 'No matches. Try clearing the filters.' : 'Nothing waiting. The scout runs Mondays.'
    syncSelection()
  }
  const sort = filters.querySelector('[name=sort]')
  // Restore the server's score order without replacing partially edited forms.
  const rank = new Map(queue.map((c, i) => [c.id, i]))
  const startKey = c => {
    if (!c.starts_at) return Infinity
    const start = new Date(c.starts_at)
    // Place date-only listings after timed events on the same displayed day.
    return c.time_tbd ? start.setHours(23, 59, 59, 999) : start.getTime()
  }
  sort.addEventListener('change', () => {
    const list = container.querySelector('#queue')
    const cards = [...list.querySelectorAll('[data-candidate]')]
    cards.sort((a, b) => {
      const left = a.dataset.candidate, right = b.dataset.candidate
      const diff = sort.value === 'date' ? startKey(byId.get(left)) - startKey(byId.get(right)) : 0
      return diff || rank.get(left) - rank.get(right)
    })
    list.append(...cards)
  })
  filters.addEventListener('change', applyFilters)
  filters.querySelector('[name=search]').addEventListener('input', applyFilters)
  filters.querySelector('[data-clear]').addEventListener('click', () => {
    filters.querySelectorAll('input, select').forEach(field => { if (field !== sort) field.value = '' })
    applyFilters()
  })
  container.querySelector('#queue').addEventListener('change', e => {
    if (e.target.matches('[data-pick]')) syncSelection()
  })
  applyFilters()
  const remove = (card) => {
    card.remove()
    applyFilters()
  }

  container.querySelector('#select-all').addEventListener('change', (e) =>
    visible().forEach(card => { card.querySelector('[data-pick]').checked = e.target.checked })
  )

  container.querySelector('#bulk-reject').addEventListener('click', async () => {
    const cards = visible().filter((c) => c.querySelector('[data-pick]').checked)
    const reason = container.querySelector('#bulk-reason').value.trim()
    if (!cards.length) return toastError('Select at least one listing.')
    if (!reason) return toastError('Give a reason for rejecting.')
    try {
      await setCandidateStatus(cards.map((c) => c.dataset.candidate), 'rejected', reason)
      cards.forEach(card => card.remove())
      applyFilters()
      toastSuccess(`Rejected ${cards.length}.`)
    } catch (err) {
      toastError(err.message)
    }
  })

  container.querySelectorAll('[data-candidate]').forEach((card) => {
    const c = queue.find((x) => x.id === card.dataset.candidate)
    const form = card.querySelector('[data-approve-form]')
    const venueForm = card.querySelector('[data-venue-form]')
    const error = card.querySelector('[data-error]')
    const value = (name) => form.querySelector(`[name=${name}]`).value.trim()

    const review = async (status, reason) => {
      try {
        await setCandidateStatus([c.id], status, reason)
        remove(card)
        toastSuccess(status === 'duplicate' ? 'Marked duplicate.' : 'Rejected.')
      } catch (err) {
        toastError(err.message)
      }
    }
    card.querySelector('[data-duplicate]').addEventListener('click', () => review('duplicate', null))
    card.querySelector('[data-reject]').addEventListener('click', () => {
      const reason = value('reason')
      if (!reason) return (error.textContent = 'Give a reason for rejecting.')
      review('rejected', reason)
    })

    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      error.textContent = ''
      const at = (date, time) => (date && time ? new Date(`${date}T${time}`) : null)
      const starts = at(value('start_date'), value('start_time'))
      const ends = at(value('end_date'), value('end_time'))
      const attendance = value('attendance') === '' ? null : Number(value('attendance'))
      if (!value('venue_id')) return (error.textContent = 'Pick a venue, or create one.')
      if (!starts || !ends) return (error.textContent = 'Set the start and end date and time.')
      if (ends <= starts) return (error.textContent = 'The event has to end after it starts.')
      if (attendance !== null && (!Number.isInteger(attendance) || attendance < 0)) return (error.textContent = 'Attendance has to be a whole number.')
      const doors = at(value('start_date'), value('doors_time'))

      const button = form.querySelector('[type=submit]')
      button.disabled = true
      try {
        const result = await approveCandidate({
          p_candidate_id: c.id,
          p_venue_id: value('venue_id'),
          p_name: c.title,
          p_starts_at: starts.toISOString(),
          p_ends_at: ends.toISOString(),
          p_doors_open_at: doors ? doors.toISOString() : null,
          p_attendance: attendance,
        })
        remove(card)
        const leads = result?.leads_added ?? 0
        toastSuccess(`${result?.reused_event ? 'Linked to the existing event.' : 'Event created.'}${leads ? ` ${leads} after-party lead${leads > 1 ? 's' : ''}.` : ''}`)
      } catch (err) {
        button.disabled = false
        error.textContent = err.message
      }
    })

    card.querySelector('[data-new-venue]').addEventListener('click', () => venueForm.classList.toggle('hidden'))
    const lat = venueForm.querySelector('[name=latitude]')
    const lng = venueForm.querySelector('[name=longitude]')
    ;[lat, lng].forEach((input) =>
      input.addEventListener('paste', (e) => {
        const pair = parseCoordPair(e.clipboardData?.getData('text'))
        if (!pair) return
        e.preventDefault()
        lat.value = pair.lat
        lng.value = pair.lng
      })
    )

    const useVenue = (id) => {
      form.querySelector('[name=venue_id]').value = id
      venueForm.classList.add('hidden')
      card.querySelector('[data-needs-venue]')?.remove()
    }

    const create = async (allowNearby) => {
      const venueError = venueForm.querySelector('[data-venue-error]')
      const nearby = venueForm.querySelector('[data-nearby]')
      venueError.textContent = ''
      nearby.classList.add('hidden')
      const get = (n) => venueForm.querySelector(`[name=${n}]`).value.trim()
      const latitude = parseCoord(get('latitude'))
      const longitude = parseCoord(get('longitude'))
      if (!get('name')) return (venueError.textContent = 'Name the venue.')
      if (!(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180)) return (venueError.textContent = 'Enter a valid latitude and longitude.')
      try {
        const result = await createVenueFromScout({
          p_name: get('name'),
          p_address: get('address') || null,
          p_lat: latitude,
          p_lng: longitude,
          p_radius: Number(get('radius')) || 300,
          p_mode: get('mode'),
          p_city: c.city,
          p_allow_nearby: allowNearby,
        })
        if (result.outcome === 'nearby') {
          nearby.innerHTML = `<p>“${escapeHtml(result.venue_name)}” is ${result.distance_m} m away. Is it the same place?</p>
            <button type="button" data-use class="btn-secondary text-xs py-1 px-2">Use ${escapeHtml(result.venue_name)}</button>
            <button type="button" data-force class="btn-secondary text-xs py-1 px-2">Different place — create it</button>`
          nearby.classList.remove('hidden')
          nearby.querySelector('[data-use]').addEventListener('click', () => useVenue(result.venue_id))
          nearby.querySelector('[data-force]').addEventListener('click', () => create(true))
          return
        }
        if (result.outcome === 'created') {
          venues = await listVenues()
          container.querySelectorAll('[data-approve-form] [name=venue_id]').forEach((select) => (select.innerHTML = venueOptions(select.value)))
          toastSuccess(`Created “${result.venue_name}” (inactive).`)
        } else {
          toastSuccess(`“${result.venue_name}” already exists — selected it.`)
        }
        useVenue(result.venue_id)
      } catch (err) {
        venueError.textContent = err.message
      }
    }
    venueForm.addEventListener('submit', (e) => {
      e.preventDefault()
      create(false)
    })
  })
}
