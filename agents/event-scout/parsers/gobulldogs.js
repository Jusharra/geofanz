// Sidearm (Nuxt) schedule page. The games are in the __NUXT_DATA__ payload:
// one flat array where object values are indexes into the same array.
// Away games aren't our crowd, so only home games are returned.
import { squish, decodeEntities } from '../lib/text.js'
import { laToUtcIso, dateOnly } from '../lib/time.js'
import { cityInText } from '../lib/places.js'

function revive(data, index, depth = 0) {
  const value = data[index]
  if (depth > 4 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    if (typeof value[0] === 'string' && /Reactive|Ref|^Set$/.test(value[0])) return revive(data, value[1], depth)
    return value.map((i) => revive(data, i, depth + 1))
  }
  return Object.fromEntries(Object.entries(value).map(([k, i]) => [k, revive(data, i, depth + 1)]))
}

export function parse(body, { url }) {
  const payload = String(body).match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)?.[1]
  if (!payload) throw new Error('Schedule data not found on the page (site layout changed?)')
  const data = JSON.parse(payload)

  // "2026-27 Men's Basketball Schedule - Fresno State" -> "Men's Basketball"
  const pageTitle = decodeEntities(String(body).match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '')
  const sport = squish(pageTitle.replace(/^\d{4}(-\d{2})?\s*/, '').replace(/\s*Schedule.*$/i, '')) || 'Athletics'

  const items = []
  const seen = new Set()
  data.forEach((node, index) => {
    if (!node || typeof node !== 'object' || Array.isArray(node) || !('location_indicator' in node)) return
    const game = revive(data, index)
    if (game.location_indicator !== 'H' || game.noplay_text || seen.has(game.id)) return
    const when = String(game.date ?? '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
    const opponent = squish(game.opponent?.title)
    if (!when || !opponent) return
    seen.add(game.id)

    const tbd = Boolean(game.tbd) || !/\d/.test(String(game.time ?? ''))
    const [, y, m, d, h, min] = when.map(Number)
    items.push({
      external_id: String(game.id),
      title: `Fresno State ${sport} vs ${opponent}`,
      venue_text: squish(game.facility?.title) || null,
      city: cityInText(String(game.location ?? '').split(',')[0].replace(/^/, '- ')) ?? 'Fresno',
      starts_at: tbd ? dateOnly(y, m, d) : laToUtcIso(y, m, d, h, min),
      ends_at: null,
      time_tbd: tbd,
      url,
      event_type: 'sports',
    })
  })
  return { items, warnings: items.length ? [] : ['No home games on this schedule.'] }
}
