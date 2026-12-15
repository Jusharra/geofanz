// Each parser against a trimmed capture of the real page (Dec 2026).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SOURCES } from '../sources.js'
import { PARSERS } from '../parsers/index.js'
import { laParts, laDate } from '../lib/time.js'

const fixture = (path) => readFileSync(new URL(`../fixtures/${path}`, import.meta.url), 'utf8')
const run = (key, path) => PARSERS[key](fixture(path), { url: `https://example.test/${key}`, source: SOURCES.find((s) => s.key === key) })
const clock = (iso) => `${laDate(iso)} ${String(laParts(iso).h).padStart(2, '0')}:${String(laParts(iso).min).padStart(2, '0')}`

test('every source has a parser and every parser a source', () => {
  assert.deepEqual(Object.keys(PARSERS).sort(), SOURCES.map((s) => s.key).sort())
})

test('visitfresnocounty RSS: dates from the feed, no invented times', () => {
  const { items } = run('visitfresnocounty', 'visitfresnocounty/feed.rss')
  assert.equal(items.length, 30)
  assert.ok(items.every((i) => i.time_tbd && i.title && i.url.startsWith('https://www.visitfresnocounty.org/event/')))
  assert.ok(items.every((i) => !('description' in i)))
  const cirque = items.find((i) => i.title.startsWith('A Magical Cirque Christmas'))
  assert.equal(laDate(cirque.starts_at), '2026-12-15')
  assert.equal(cirque.city, 'Fresno')
  const trivia = items.find((i) => i.title === 'Bar Trivia @ Vibez Lounge')
  assert.equal(trivia.venue_text, 'Vibez Lounge')
  assert.equal(trivia.event_type, 'nightlife')
  assert.ok(!trivia.external_id.includes('#'), 'a recurring night keeps one id')
  const santa = items.find((i) => i.title.includes('Fashion Fair Mall'))
  assert.notEqual(santa.event_type, 'festival', 'the venue name must not type the event')
})

test('convention center: an empty list is a warning, not an error', () => {
  const { items, warnings } = run('convention-center', 'convention-center/page.html')
  assert.equal(items.length, 0)
  assert.match(warnings[0], /empty/i)
})

test('gobulldogs: home games only, with venue and Pacific time', () => {
  const { items } = run('gobulldogs', 'gobulldogs/football.html')
  assert.ok(items.length >= 5 && items.length < 13, `home games only, got ${items.length}`)
  const opener = items.find((i) => i.title === 'Fresno State Football vs Sacramento State')
  assert.equal(opener.venue_text, "Valley Children's Stadium")
  assert.equal(clock(opener.starts_at), '2026-09-12 19:30')
  assert.equal(opener.event_type, 'sports')
  assert.ok(!items.some((i) => i.title.includes('USC')), 'away game excluded')
})

test('fresnofair: linked pages but no dates, so nothing is invented', () => {
  const { items, warnings } = run('fresnofair', 'fresnofair/events.html')
  assert.equal(items.length, 0)
  assert.match(warnings[0], /^7 event pages/)
})

test('cdfa: Central Valley fairs only, with the Big Fresno Fair dates', () => {
  const { items } = run('cdfa', 'cdfa/fairs.html')
  const fair = items.find((i) => i.title === 'Big Fresno Fair')
  assert.equal(laDate(fair.starts_at), '2027-10-06')
  assert.equal(laDate(fair.ends_at), '2027-10-17')
  assert.equal(fair.venue_text, 'Fresno Fairgrounds')
  assert.ok(items.every((i) => !['Los Angeles', 'San Diego', 'Lancaster'].includes(i.city)))
})

test('clovis chamber: Big Hat Days with both days and hours', () => {
  const { items } = run('clovischamber-events', 'clovischamber-events/main-events.html')
  const hats = items.find((i) => i.title === 'Big Hat Days')
  assert.equal(clock(hats.starts_at), '2027-04-03 09:00')
  assert.equal(clock(hats.ends_at), '2027-04-04 17:00')
  assert.equal(hats.city, 'Clovis')
  assert.ok(items.some((i) => i.title.startsWith('ClovisFest')))
})

test('gazarian: reads the table (all past today, filtered later)', () => {
  const { items } = run('gazarian', 'gazarian/events.html')
  assert.ok(items.length >= 10)
  assert.ok(items.some((i) => laDate(i.starts_at) === '2020-11-12'))
})

test('559afterdark: fails loudly because the page has no events without JavaScript', () => {
  assert.throws(() => run('559afterdark', '559afterdark/events.html'), /rendered by JavaScript.*\/api\//)
})

test('sources with no reachable page refuse to guess at markup', () => {
  for (const key of ['fresnochamber', 'clovischamber-modules', 'areaa']) {
    assert.throws(() => PARSERS[key]('<html></html>', {}), /no parser yet/)
    assert.equal(SOURCES.find((s) => s.key === key).enabled, false)
  }
})

test('ticketing stays off', () => {
  const t = SOURCES.find((s) => s.key === 'ticketmaster')
  assert.equal(t.enabled, false)
  assert.equal(t.neverFetch, true)
  assert.match(t.note, /written permission/)
  assert.equal(PARSERS.ticketmaster('').items.length, 0)
})
