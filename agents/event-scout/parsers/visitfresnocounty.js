// RSS feed. pubDate is the next occurrence's date; the description starts with
// either "MM/DD/YYYY to MM/DD/YYYY" or "Starting MM/DD/YYYY" (recurring).
// No start time, no venue field. Descriptions are read for dates, never stored.
import { stripTags, squish } from '../lib/text.js'
import { dateOnly, monthNumber } from '../lib/time.js'
import { cityInText } from '../lib/places.js'
import { classifyType } from '../lib/rules.js'

const tag = (block, name) => block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'))?.[1] ?? ''

export function parse(body) {
  const items = []
  const blocks = String(body).split(/<item>/i).slice(1)
  for (const block of blocks) {
    const title = stripTags(tag(block, 'title'))
    const url = stripTags(tag(block, 'link'))
    if (!title || !/^https:\/\//.test(url)) continue

    const pub = tag(block, 'pubDate').match(/(\d{1,2}) ([A-Za-z]{3}) (\d{4})/)
    const description = stripTags(tag(block, 'description'))
    const range = description.match(/^(\d{2})\/(\d{2})\/(\d{4}) to (\d{2})\/(\d{2})\/(\d{4})/)
    const recurring = /^Starting \d{2}\/\d{2}\/\d{4}/.test(description)

    const next = pub ? dateOnly(+pub[3], monthNumber(pub[2]), +pub[1]) : null
    const from = range ? dateOnly(+range[3], +range[1], +range[2]) : null
    const to = range ? dateOnly(+range[6], +range[4], +range[5]) : null
    // A range longer than two weeks is a running series, not one event: use
    // the next date it happens, not the day the series began.
    const series = recurring || (from && to && Date.parse(to) - Date.parse(from) > 14 * 24 * 3600 * 1000)

    const starts_at = series ? next : from ?? next
    const ends_at = series ? null : to
    if (!starts_at) continue

    const guid = stripTags(tag(block, 'guid')) || url
    const category = stripTags(tag(block, 'category'))
    const venue = title.match(/(?:\s@\s*|\sat\s)([^()|]+?)(?:\s*[-–(|].*)?$/i)?.[1]

    items.push({
      // A weekly night is one candidate (reject it once, it stays rejected);
      // an annual event gets a new id each year.
      external_id: series ? guid : `${guid}#${starts_at.slice(0, 4)}`,
      title,
      venue_text: venue ? squish(venue) : null,
      city: cityInText(title),
      starts_at,
      ends_at,
      time_tbd: true,
      url,
      // Type from the title without the venue ("Fashion Fair Mall" isn't a fair).
      event_type: classifyType(`${venue ? title.replace(venue, '') : title} ${/bar|distiller|nightlife/i.test(category) ? 'nightclub' : category}`),
    })
  }
  return { items, warnings: items.length ? [] : ['Feed returned no items.'] }
}
