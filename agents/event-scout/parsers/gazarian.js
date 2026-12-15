// Table of Event | Date (12-Nov-20) | Speakers.
import { stripTags, slug } from '../lib/text.js'
import { dateOnly, monthNumber } from '../lib/time.js'

export function parse(body, { url }) {
  const items = []
  let rows = 0
  for (const row of String(body).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => stripTags(m[1]))
    const date = cells[1]?.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})$/)
    if (!cells[0] || !date) continue
    rows++
    const y = date[3].length === 2 ? 2000 + Number(date[3]) : Number(date[3])
    const starts_at = dateOnly(y, monthNumber(date[2]), Number(date[1]))
    items.push({
      external_id: `${slug(cells[0])}#${starts_at.slice(0, 10)}`,
      title: cells[0],
      venue_text: null,
      city: 'Fresno',
      starts_at,
      ends_at: null,
      time_tbd: true,
      url,
      event_type: 'professional',
    })
  }
  return { items, warnings: rows ? [] : ['No event table found.'] }
}
