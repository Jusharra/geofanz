// Just enough iCalendar (RFC 5545) for two subscribe-able feeds. Events carry
// only title, time, venue and a source link -- nothing else goes in.
const pad = (n) => String(n).padStart(2, '0')

const utc = (value) => {
  const d = new Date(value)
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
}

// All-day entries (no time known) use the Pacific calendar date.
const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' })
const day = (value, addDays = 0) => {
  const [y, m, d] = localDay.format(new Date(value)).split('-').map(Number)
  const x = new Date(Date.UTC(y, m - 1, d + addDays))
  return `${x.getUTCFullYear()}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}`
}

const text = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n|\r/g, '\\n')

// Lines longer than 75 octets continue on the next line after a space.
function fold(line) {
  const out = []
  let current = ''
  let size = 0
  for (const ch of line) {
    const bytes = Buffer.byteLength(ch)
    if (size + bytes > 75) {
      out.push(current)
      current = ' '
      size = 1
    }
    current += ch
    size += bytes
  }
  out.push(current)
  return out.join('\r\n')
}

export function buildCalendar(name, entries) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hot Hand Buys//Event Scout//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${text(name)}`]
  for (const e of entries) {
    if (!e.start) continue
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${utc(e.stamp ?? e.start)}`)
    if (e.allDay) {
      // DTEND is exclusive for dates.
      lines.push(`DTSTART;VALUE=DATE:${day(e.start)}`, `DTEND;VALUE=DATE:${day(e.end ?? e.start, 1)}`)
    } else {
      lines.push(`DTSTART:${utc(e.start)}`)
      if (e.end) lines.push(`DTEND:${utc(e.end)}`)
    }
    lines.push(`SUMMARY:${text(e.title)}`)
    if (e.venue) lines.push(`LOCATION:${text(e.venue)}`)
    if (/^https?:\/\/\S+$/i.test(e.url ?? '')) lines.push(`URL:${e.url}`, `DESCRIPTION:${text(e.url)}`)
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
