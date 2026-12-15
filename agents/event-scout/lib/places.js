// Venue-name matching and the city -> county map used for region scoping.

// Same rules as scout_norm() in migration 019 -- keep the two in step.
export function normalizeName(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\btheatre\b/g, 'theater')
    .replace(/^the /, '')
    .trim()
}

// venues: [{ id, name, aliases: [] }]. Exact name/alias first, then the venue
// name appearing as whole words inside the listing's venue text ("Selland
// Arena at the Convention Center"). Longest match wins.
export function matchVenue(venueText, venues) {
  const text = normalizeName(venueText)
  if (!text) return null
  let best = null
  for (const venue of venues) {
    for (const [i, label] of [venue.name, ...(venue.aliases ?? [])].entries()) {
      const name = normalizeName(label)
      if (!name) continue
      const exact = text === name
      const contained = !exact && name.length >= 8 && ` ${text} `.includes(` ${name} `)
      if (!exact && !contained) continue
      const score = (exact ? 1000 : 0) + name.length
      if (!best || score > best.score) best = { venue, score, match: i === 0 ? 'name' : 'alias' }
    }
  }
  return best ? { venue: best.venue, match: best.match } : null
}

const COUNTY_CITIES = {
  Fresno: ['fresno', 'clovis', 'sanger', 'selma', 'reedley', 'kerman', 'coalinga', 'kingsburg', 'fowler', 'firebaugh', 'mendota', 'orange cove', 'parlier', 'huron', 'friant', 'shaver lake', 'caruthers', 'laton', 'auberry', 'biola', 'del rey', 'squaw valley', 'prather'],
  Madera: ['madera', 'oakhurst', 'chowchilla', 'coarsegold', 'bass lake', 'north fork'],
  Tulare: ['visalia', 'tulare', 'porterville', 'dinuba', 'exeter', 'lindsay', 'three rivers', 'woodlake', 'farmersville'],
  Kings: ['hanford', 'lemoore', 'corcoran', 'avenal', 'stratford', 'kettleman city'],
  Merced: ['merced', 'los banos', 'atwater', 'livingston'],
  Mariposa: ['mariposa', 'yosemite'],
  Kern: ['bakersfield', 'delano', 'tehachapi', 'ridgecrest', 'wasco', 'shafter'],
  Stanislaus: ['modesto', 'turlock', 'ceres', 'oakdale', 'patterson'],
  'San Joaquin': ['stockton', 'lodi', 'tracy', 'manteca', 'lathrop'],
}

const CITY_COUNTY = new Map(Object.entries(COUNTY_CITIES).flatMap(([county, cities]) => cities.map((c) => [c, county])))

export const countyForCity = (city) => CITY_COUNTY.get(String(city ?? '').trim().toLowerCase()) ?? null

const CITY_TITLES = [...CITY_COUNTY.keys()].sort((a, b) => b.length - a.length)

// A city mentioned at the tail of a title: "... - Fresno", "(Old Town Clovis".
export function cityInText(text) {
  const tail = String(text ?? '').match(/(?:[-–|(,]|\bin\b)\s*([^-–|(,]+)\)?\s*$/i)?.[1]?.toLowerCase()
  if (!tail) return null
  const found = CITY_TITLES.find((c) => new RegExp(`\\b${c}\\b`).test(tail))
  return found ? found.replace(/\b\w/g, (ch) => ch.toUpperCase()) : null
}
