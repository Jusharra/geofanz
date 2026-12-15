// Statewide fair-dates table: name | city, ST | hidden ISO sort date, start,
// end. Only fairs in Central Valley counties are kept.
import { stripTags, squish, slug } from '../lib/text.js'
import { dateOnly } from '../lib/time.js'
import { countyForCity } from '../lib/places.js'

const parseDate = (s) => {
  const m = String(s).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  return m ? { y: +m[3], m: +m[1], d: +m[2] } : null
}

export function parse(body, { url }) {
  const rows = [...String(body).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1])
  const items = []
  let parsed = 0
  for (const row of rows) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1])
    if (cells.length < 3) continue
    const name = stripTags(cells[0].match(/<div class="bold">([\s\S]*?)<\/div>/i)?.[1] ?? '')
    const city = squish(stripTags(cells[1]).split(',')[0])
    const dates = [...cells[2].matchAll(/<span class="text-nowrap">([^<]+)<\/span>/gi)].map((m) => parseDate(m[1])).filter(Boolean)
    if (!name || !dates.length) continue
    parsed++
    if (!countyForCity(city)) continue
    const [first, last = dates[0]] = dates
    items.push({
      external_id: `${slug(name)}#${first.y}`,
      title: name,
      venue_text: name === 'Big Fresno Fair' ? 'Fresno Fairgrounds' : null,
      city,
      starts_at: dateOnly(first.y, first.m, first.d),
      ends_at: dateOnly(last.y, last.m, last.d),
      time_tbd: true,
      url,
      event_type: 'festival',
    })
  }
  if (!parsed) throw new Error('Fair table not found (page layout changed?)')
  return { items, warnings: [] }
}
