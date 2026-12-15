// Free-form page: an "89th Annual Big Hat Days" heading followed by date lines
// ("Saturday, April 3rd, 2027") and hour lines ("9am - 6pm").
import { htmlToLines, slug } from '../lib/text.js'
import { laToUtcIso, dateOnly, monthNumber } from '../lib/time.js'

const HEADING = /^(\d+)(?:st|nd|rd|th) Annual (.{3,80})$/i
const DATE = /^(?:(?:Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day,? )?(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2})(?:st|nd|rd|th)?,? (20\d{2})$/i
const HOURS = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*[-–]\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i

const to24 = (h, ap) => (Number(h) % 12) + (ap.toLowerCase() === 'pm' ? 12 : 0)

export function parse(body, { url }) {
  const lines = htmlToLines(body)
  const byId = new Map()
  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i].match(HEADING)
    if (!heading) continue
    const days = []
    for (let j = i + 1; j < Math.min(i + 8, lines.length); j++) {
      const date = lines[j].match(DATE)
      if (date) {
        days.push({ y: +date[3], m: monthNumber(date[1]), d: +date[2] })
        continue
      }
      const hours = lines[j].match(HOURS)
      if (hours && days.length) {
        const day = days[days.length - 1]
        day.open = [to24(hours[1], hours[3]), Number(hours[2] ?? 0)]
        day.close = [to24(hours[4], hours[6]), Number(hours[5] ?? 0)]
        continue
      }
      if (days.length) break
    }
    if (!days.length) continue

    const title = heading[2].replace(/\s+/g, ' ').trim()
    const first = days[0]
    const last = days[days.length - 1]
    const starts_at = first.open ? laToUtcIso(first.y, first.m, first.d, ...first.open) : dateOnly(first.y, first.m, first.d)
    const ends_at = last.close ? laToUtcIso(last.y, last.m, last.d, ...last.close) : dateOnly(last.y, last.m, last.d)
    const external_id = `${slug(title)}#${first.y}`
    byId.set(external_id, {
      external_id,
      title,
      venue_text: 'Old Town Clovis',
      city: 'Clovis',
      starts_at,
      ends_at,
      time_tbd: !first.open,
      url,
      event_type: 'festival',
    })
  }
  const items = [...byId.values()]
  return { items, warnings: items.length ? [] : ['No dated "Nth Annual ..." events found (page layout changed?).'] }
}
