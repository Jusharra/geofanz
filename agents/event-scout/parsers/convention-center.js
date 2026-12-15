// The page embeds a schema.org ItemList. It is frequently empty; that is a
// warning, not a failure.
import { squish } from '../lib/text.js'
import { classifyType } from '../lib/rules.js'
import { dateOnly, laToUtcIso } from '../lib/time.js'

function toIso(value) {
  const m = String(value ?? '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::\d{2})?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?/)
  if (!m) return null
  if (m[4] === undefined) return { iso: dateOnly(+m[1], +m[2], +m[3]), tbd: true }
  if (m[6]) return { iso: new Date(value).toISOString(), tbd: false }
  return { iso: laToUtcIso(+m[1], +m[2], +m[3], +m[4], +m[5]), tbd: false }
}

export function parse(body) {
  const events = []
  let sawList = false
  for (const match of String(body).matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data
    try {
      data = JSON.parse(match[1])
    } catch {
      continue
    }
    for (const node of [data].flat().flatMap((d) => d?.['@graph'] ?? [d])) {
      if (node?.['@type'] === 'ItemList') {
        sawList = true
        events.push(...(node.itemListElement ?? []).map((e) => e.item ?? e))
      }
      if (/Event$/.test(node?.['@type'] ?? '')) events.push(node)
    }
  }

  const items = []
  for (const e of events) {
    const start = toIso(e.startDate)
    const title = squish(e.name)
    if (!start || !title) continue
    const url = String(e.url ?? e['@id'] ?? '')
    items.push({
      external_id: url || `${title}|${e.startDate}`,
      title,
      venue_text: squish(e.location?.name) || null,
      city: squish(e.location?.address?.addressLocality) || null,
      starts_at: start.iso,
      ends_at: toIso(e.endDate)?.iso ?? null,
      time_tbd: start.tbd,
      url: /^https:\/\//.test(url) ? url : null,
      event_type: classifyType(`${title} ${e['@type'] ?? ''}`),
    })
  }

  const warnings = []
  if (!items.length) warnings.push(sawList ? 'Event list rendered empty.' : 'No event data found on the page.')
  return { items, warnings }
}
