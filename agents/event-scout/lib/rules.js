// Event typing, scoring and fuzzy dedupe -- all the tweakable judgement calls.
import { laDate, laParts } from './time.js'
import { normalizeName } from './places.js'

export const REGION_COUNTIES = ['Fresno']

export const SCORE = {
  crowdType: 50, // sports, concert, festival
  attendancePerThousand: 1,
  attendanceCap: 30,
  venueHasVendors: 20,
  weekendEvening: 10, // Thu-Sun, 5pm or later
  inRegion: 15,
  tiny: -20, // fewer than 50 expected
}

const RULES = [
  ['nightlife', /\b(trivia|karaoke|dj|night ?club|nightclub|happy hour|bar crawl|open mic|drag)\b/i],
  ['sports', /\b(vs\.?|football|basketball|baseball|softball|soccer|volleyball|hockey|rodeo|wrestling|boxing|monster (?:jam|truck)|grizzlies|bulldogs)\b/i],
  ['concert', /\b(concert|tour|in concert|live music|candlelight|symphony|orchestra|philharmonic)\b/i],
  ['festival', /\b(festival|fest|fair|carnival|big hat days|parade|expo)\b/i],
  ['professional', /\b(luncheon|summit|mixer|seminar|workshop|conference|networking|chamber|forum|breakfast|ribbon)\b/i],
]

export function classifyType(text) {
  return RULES.find(([, re]) => re.test(text))?.[0] ?? 'other'
}

export function scoreEvent(event, { venueHasVendors = false, regionCounties = REGION_COUNTIES } = {}) {
  let score = 0
  if (['sports', 'concert', 'festival'].includes(event.event_type)) score += SCORE.crowdType
  const attendance = event.expected_attendance
  if (attendance != null) {
    score += Math.min(SCORE.attendanceCap, Math.round((attendance / 1000) * SCORE.attendancePerThousand))
    if (attendance < 50) score += SCORE.tiny
  }
  if (venueHasVendors) score += SCORE.venueHasVendors
  if (!event.time_tbd && event.starts_at) {
    const { weekday, h } = laParts(event.starts_at)
    if (['Thu', 'Fri', 'Sat', 'Sun'].includes(weekday) && h >= 17) score += SCORE.weekendEvening
  }
  if (event.county && regionCounties.includes(event.county)) score += SCORE.inRegion
  return score
}

const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'at', 'in', 'on', 'vs', 'annual', 'presents', 'live', 'fresno', 'clovis', '2025', '2026', '2027', '2028'])

const tokens = (title) =>
  new Set(
    normalizeName(title)
      .split(' ')
      .filter((t) => t && !STOP.has(t) && !/^\d+(st|nd|rd|th)$/.test(t))
  )

// Share of the shorter title's words found in the other one. "Big Fresno Fair"
// and "The 2027 Big Fresno Fair!" score 1.
export function titleSimilarity(a, b) {
  const x = tokens(a)
  const y = tokens(b)
  if (!x.size || !y.size) return normalizeName(a) === normalizeName(b) ? 1 : 0
  const shared = [...x].filter((t) => y.has(t)).length
  const [small, big] = x.size <= y.size ? [x.size, y.size] : [y.size, x.size]
  // A one-word title has to match nearly the whole other title, or "Trivia"
  // would swallow every trivia night.
  return small === 1 && big > 2 ? 0 : shared / small
}

// Same day + same place + similar title. Different known venues never match.
export function isSameEvent(a, b) {
  if (!a.starts_at || !b.starts_at || laDate(a.starts_at) !== laDate(b.starts_at)) return false
  if (a.venue_id && b.venue_id) {
    if (a.venue_id !== b.venue_id) return false
  } else {
    const va = normalizeName(a.venue_text)
    const vb = normalizeName(b.venue_text)
    if (va && vb && va !== vb) return false
  }
  // A men's and a women's game share nearly every word but aren't the same.
  const side = (t) => normalizeName(t).match(/\b(mens|womens)\b/)?.[1]
  if (side(a.title) && side(b.title) && side(a.title) !== side(b.title)) return false
  return titleSimilarity(a.title, b.title) >= 0.75
}
