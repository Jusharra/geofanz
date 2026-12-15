// Every source publishes Pacific wall-clock time; the database stores UTC.
export const TZ = 'America/Los_Angeles'

const PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  weekday: 'short',
  hourCycle: 'h23',
})

export function laParts(value) {
  const p = Object.fromEntries(PARTS.formatToParts(new Date(value)).map((x) => [x.type, x.value]))
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, weekday: p.weekday }
}

export function laDate(value) {
  const { y, m, d } = laParts(value)
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function offsetMs(utcMs) {
  const p = laParts(utcMs)
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - Math.floor(utcMs / 60000) * 60000
}

// Pacific wall clock -> UTC ISO string, correct on both sides of DST.
export function laToUtcIso(y, m, d, h = 0, min = 0) {
  const wall = Date.UTC(y, m - 1, d, h, min)
  let utc = wall - offsetMs(wall)
  utc = wall - offsetMs(utc)
  return new Date(utc).toISOString()
}

// For sources that give a day but no time: noon Pacific keeps the calendar
// date right wherever it's displayed, and time_tbd says don't trust the hour.
export const dateOnly = (y, m, d) => laToUtcIso(y, m, d, 12, 0)

export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
export const monthNumber = (name) => MONTHS.indexOf(String(name).slice(0, 3).toLowerCase()) + 1
