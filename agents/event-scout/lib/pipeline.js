// fetch -> parse -> match/score/dedupe -> a plan of what to write.
// Nothing here touches the database; db.js loads the context and applies the
// plan, so --dry-run is just "don't apply".
import { countyForCity, matchVenue } from './places.js'
import { classifyType, scoreEvent, isSameEvent, REGION_COUNTIES } from './rules.js'
import { laDate } from './time.js'

const RIBBON = /ribbon[\s-]*cutting/i

// One source (or one page of it) failing never stops the others.
export async function runSources({ sources, parsers, fetcher, only = [] }) {
  const results = []
  for (const source of sources) {
    const selected = only.length ? only.includes(source.key) : source.enabled
    if (!selected) continue
    const result = { key: source.key, source, ok: true, errors: [], warnings: [], items: [] }
    results.push(result)

    if (source.neverFetch) {
      result.warnings.push(source.note)
      continue
    }
    const parse = parsers[source.key]
    for (const url of source.urls.slice(0, source.maxPages)) {
      try {
        if (!parse) throw new Error(`no parser registered for ${source.key}`)
        const res = await fetcher.get(url, { allowedHosts: source.hosts })
        const { items, warnings } = parse(res.body, { url, source })
        result.items.push(...items)
        result.warnings.push(...warnings)
      } catch (err) {
        result.ok = false
        result.errors.push(err.message)
      }
    }
  }
  return results
}

const sameInstant = (a, b) => (a && b ? new Date(a).getTime() === new Date(b).getTime() : !a && !b)

const COMPARED = ['title', 'venue_text', 'city', 'county', 'source_url', 'score', 'matched_venue_id', 'expected_attendance', 'time_tbd']
const unchanged = (row, old) =>
  COMPARED.every((k) => (row[k] ?? null) === (old[k] ?? null)) && sameInstant(row.starts_at, old.starts_at) && sameInstant(row.ends_at, old.ends_at)

export function buildPlan(results, context = {}, { now = Date.now(), regionCounties = REGION_COUNTIES } = {}) {
  const { venues = [], vendorVenueIds = [], events = [], candidates = [], leads = [] } = context
  const venueById = new Map(venues.map((v) => [v.id, v]))
  const vendorVenues = new Set(vendorVenueIds)
  const existing = new Map(candidates.map((c) => [`${c.source_key}\n${c.external_id}`, c]))
  const leadKeys = new Set(leads.map((l) => `${l.source_key}\n${l.source_url}\n${l.lead_date ?? ''}`))

  // Everything a new listing could be a duplicate of.
  const known = [
    ...events.map((e) => ({ title: e.name, venue_id: e.venue_id, venue_text: venueById.get(e.venue_id)?.name, starts_at: e.starts_at, source_key: null })),
    ...candidates.map((c) => ({ title: c.title, venue_id: c.matched_venue_id, venue_text: c.venue_text, starts_at: c.starts_at, source_key: c.source_key })),
  ]

  const plan = { inserts: [], updates: [], unchanged: [], reviewed: [], leads: [], runs: [], skippedPast: 0 }
  const seenKeys = new Set()

  const flat = results.flatMap((r) => r.items.map((item) => ({ item, source: r.source })))
  // Listings with a real time and a named venue go first, so they win dedupe.
  flat.sort((a, b) => Number(a.item.time_tbd) - Number(b.item.time_tbd) || Number(!a.item.venue_text) - Number(!b.item.venue_text))

  for (const { item, source } of flat) {
    if (!item.title || !item.starts_at || !item.external_id) continue
    if (new Date(item.ends_at ?? item.starts_at).getTime() < now - 24 * 3600 * 1000) {
      plan.skippedPast++
      continue
    }
    const key = `${source.key}\n${item.external_id}`
    if (seenKeys.has(key)) continue
    seenKeys.add(key)

    if (RIBBON.test(item.title)) {
      const lead = {
        business_name: item.title.replace(RIBBON, '').replace(/^[\s:\-–|]+|[\s:\-–|]+$/g, '') || item.title,
        source_key: source.key,
        source_url: item.url ?? source.urls[0],
        note: `Ribbon cutting on ${laDate(item.starts_at)}`,
        lead_date: laDate(item.starts_at),
      }
      const leadKey = `${lead.source_key}\n${lead.source_url}\n${lead.lead_date}`
      if (!leadKeys.has(leadKey)) {
        leadKeys.add(leadKey)
        plan.leads.push(lead)
      }
      continue
    }

    const matched = matchVenue(item.venue_text, venues)
    // A listing with no city takes the matched venue's, then the source's.
    const city = item.city ?? matched?.venue.city ?? source.defaultCity ?? null
    const county = city ? countyForCity(city) : source.defaultCounty ?? null
    const row = {
      source_key: source.key,
      source_url: item.url ?? source.urls[0],
      external_id: item.external_id,
      title: item.title.slice(0, 300),
      venue_text: item.venue_text ?? null,
      city,
      county,
      starts_at: item.starts_at,
      ends_at: item.ends_at ?? null,
      time_tbd: Boolean(item.time_tbd),
      expected_attendance: item.expected_attendance ?? null,
      event_type: item.event_type ?? classifyType(item.title),
      matched_venue_id: matched?.venue.id ?? null,
    }

    const old = existing.get(key)
    // Don't lose a venue or headcount a person (or earlier run) supplied.
    if (old) {
      row.matched_venue_id = old.matched_venue_id ?? row.matched_venue_id
      row.expected_attendance = row.expected_attendance ?? old.expected_attendance ?? null
    }
    row.score = scoreEvent(row, { venueHasVendors: vendorVenues.has(row.matched_venue_id), regionCounties })

    if (old) {
      if (old.status !== 'pending') plan.reviewed.push({ ...row, status: old.status })
      else if (unchanged(row, old)) plan.unchanged.push({ ...row, status: old.status })
      else plan.updates.push({ ...row, id: old.id, status: old.status })
      continue
    }

    const probe = { title: row.title, venue_id: row.matched_venue_id, venue_text: row.venue_text, starts_at: row.starts_at }
    // Two ids from one source are two events by that source's own account;
    // fuzzy matching is only across sources and against real events.
    const duplicate = known.some((k) => k.source_key !== source.key && isSameEvent(probe, k))
    row.status = duplicate ? 'duplicate' : 'pending'
    plan.inserts.push(row)
    known.push({ ...probe, source_key: source.key })
  }

  plan.runs = results.map((r) => ({
    source_key: r.key,
    ok: r.ok,
    items_found: r.items.length,
    error: [...r.errors, ...(r.ok ? r.warnings : [])].join(' | ').slice(0, 1000) || null,
  }))
  return plan
}
