// Fetch rules, failure isolation, dedupe, scoring and idempotency.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFetcher, USER_AGENT } from '../lib/fetcher.js'
import { runSources, buildPlan } from '../lib/pipeline.js'
import { matchVenue } from '../lib/places.js'
import { isSameEvent, scoreEvent } from '../lib/rules.js'
import { laToUtcIso } from '../lib/time.js'

// A fake web: { url: {status, body, headers} }, recording every request.
function web(pages) {
  const calls = []
  const fetchImpl = async (url, opts) => {
    calls.push({ url, headers: opts.headers })
    const page = pages[url] ?? { status: 404 }
    if (page.etag && opts.headers['If-None-Match'] === page.etag) return new Response(null, { status: 304 })
    return new Response(page.status === 304 ? null : page.body ?? '', {
      status: page.status ?? 200,
      headers: { ...page.headers, ...(page.etag ? { etag: page.etag } : {}) },
    })
  }
  return { calls, fetchImpl }
}
const quick = (fetchImpl) => createFetcher({ fetchImpl, minIntervalMs: 0 })
const HOSTS = { allowedHosts: ['a.test'] }

test('identifies itself and revalidates with ETag', async () => {
  const w = web({ 'https://a.test/x': { body: 'hello', etag: '"1"' } })
  const f = quick(w.fetchImpl)
  assert.equal((await f.get('https://a.test/x', HOSTS)).body, 'hello')
  const again = await f.get('https://a.test/x', HOSTS)
  assert.deepEqual([again.status, again.body, again.notModified], [304, 'hello', true])
  assert.ok(w.calls.every((c) => c.headers['User-Agent'] === USER_AGENT))
})

test('honors robots.txt', async () => {
  const w = web({ 'https://a.test/robots.txt': { body: 'User-agent: *\nDisallow: /api/' }, 'https://a.test/api/e': { body: 'x' } })
  await assert.rejects(quick(w.fetchImpl).get('https://a.test/api/e', HOSTS), /robots\.txt disallows/)
  assert.ok(!w.calls.some((c) => c.url.includes('/api/')), 'the disallowed URL was never requested')
})

test('will not follow a redirect off the allowlist', async () => {
  const w = web({ 'https://a.test/x': { status: 302, headers: { location: 'https://evil.test/y' } } })
  await assert.rejects(quick(w.fetchImpl).get('https://a.test/x', HOSTS), /not on the allowlist/)
  assert.ok(!w.calls.some((c) => c.url.includes('evil.test')))
})

test('at most one request per second', async () => {
  let clock = 0
  const starts = []
  const w = web({ 'https://a.test/1': {}, 'https://a.test/2': {} })
  const f = createFetcher({
    fetchImpl: (u, o) => (starts.push(clock), w.fetchImpl(u, o)),
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
  })
  await Promise.all([f.get('https://a.test/1', HOSTS), f.get('https://a.test/2', HOSTS)])
  const gaps = starts.slice(1).map((t, i) => t - starts[i])
  assert.ok(gaps.every((g) => g >= 1000), `gaps were ${gaps}`)
})

const source = (key, extra = {}) => ({ key, enabled: true, urls: [`https://a.test/${key}`], hosts: ['a.test'], maxPages: 3, ...extra })
const event = (extra = {}) => ({
  external_id: '1',
  title: 'Fresno State Football vs Boise State',
  venue_text: "Valley Children's Stadium",
  starts_at: laToUtcIso(2027, 10, 9, 19, 30),
  time_tbd: false,
  url: 'https://a.test/e',
  event_type: 'sports',
  ...extra,
})
const VENUES = [{ id: 'v1', name: "Valley Children's Stadium", city: 'Fresno', aliases: ['Bulldog Stadium'] }]
const NOW = Date.parse('2026-12-14T12:00:00Z')

test('one failing source never stops the others', async () => {
  const w = web({ 'https://a.test/good': { body: 'ok' } })
  const results = await runSources({
    sources: [source('bad'), source('good'), source('off', { enabled: false })],
    parsers: { bad: () => [], good: () => ({ items: [event()], warnings: [] }) },
    fetcher: quick(w.fetchImpl),
  })
  assert.deepEqual(results.map((r) => [r.key, r.ok, r.items.length]), [['bad', false, 0], ['good', true, 1]])
  const plan = buildPlan(results, { venues: VENUES }, { now: NOW })
  assert.equal(plan.inserts.length, 1)
  assert.deepEqual(plan.runs.map((r) => [r.source_key, r.ok]), [['bad', false], ['good', true]])
})

test('a neverFetch source makes no request even when named', async () => {
  const w = web({})
  await runSources({ sources: [source('t', { enabled: false, neverFetch: true, note: 'off' })], parsers: {}, fetcher: quick(w.fetchImpl), only: ['t'] })
  assert.equal(w.calls.length, 0)
})

const results = (items, key = 'good') => [{ key, source: source(key, { defaultCounty: 'Fresno' }), ok: true, errors: [], warnings: [], items }]

test('venue match by name or alias; unmatched stays pending with no venue', () => {
  assert.equal(matchVenue('Bulldog Stadium', VENUES).match, 'alias')
  assert.equal(matchVenue("The Valley Children’s Stadium", VENUES).venue.id, 'v1')
  assert.equal(matchVenue('Valley Mall', VENUES), null)
  const [row] = buildPlan(results([event({ venue_text: 'Somewhere New' })]), { venues: VENUES }, { now: NOW }).inserts
  assert.deepEqual([row.matched_venue_id, row.status], [null, 'pending'])
})

test('running twice writes nothing new and never touches reviewed rows', () => {
  const first = buildPlan(results([event()]), { venues: VENUES }, { now: NOW })
  const stored = first.inserts.map((r, i) => ({ ...r, id: `c${i}` }))
  const second = buildPlan(results([event()]), { venues: VENUES, candidates: stored }, { now: NOW })
  assert.deepEqual([second.inserts.length, second.updates.length, second.unchanged.length], [0, 0, 1])

  const moved = event({ starts_at: laToUtcIso(2027, 10, 9, 16, 0) })
  const rejected = buildPlan(results([moved]), { venues: VENUES, candidates: [{ ...stored[0], status: 'rejected' }] }, { now: NOW })
  assert.deepEqual([rejected.inserts.length, rejected.updates.length, rejected.reviewed.length], [0, 0, 1])
})

test('a pending row updates, keeping a venue already assigned', () => {
  const [row] = buildPlan(results([event({ venue_text: 'Unknown Lot' })]), { venues: VENUES }, { now: NOW }).inserts
  const plan = buildPlan(results([event({ venue_text: 'Unknown Lot', starts_at: laToUtcIso(2027, 10, 9, 16, 0) })]), {
    venues: VENUES,
    candidates: [{ ...row, id: 'c1', matched_venue_id: 'v1' }],
  }, { now: NOW })
  assert.equal(plan.updates[0].matched_venue_id, 'v1')
})

test('duplicates: against real events and other sources, not within one source', () => {
  const events = [{ venue_id: 'v1', name: 'Boise State at Fresno State Football', starts_at: event().starts_at }]
  assert.equal(buildPlan(results([event()]), { venues: VENUES, events }, { now: NOW }).inserts[0].status, 'duplicate')

  const cross = [{ source_key: 'other', external_id: 'z', title: event().title, matched_venue_id: 'v1', starts_at: event().starts_at, status: 'pending' }]
  assert.equal(buildPlan(results([event()]), { venues: VENUES, candidates: cross }, { now: NOW }).inserts[0].status, 'duplicate')

  const two = buildPlan(results([event(), event({ external_id: '2' })]), { venues: VENUES }, { now: NOW })
  assert.deepEqual(two.inserts.map((r) => r.status), ['pending', 'pending'])
})

test("men's and women's games are not duplicates of each other", () => {
  const a = { title: "Fresno State Men's Basketball vs UNLV", venue_id: 'v1', starts_at: event().starts_at }
  assert.equal(isSameEvent(a, { ...a, title: "Fresno State Women's Basketball vs UNLV" }), false)
})

test('past listings are skipped; ribbon cuttings become vendor leads', () => {
  const plan = buildPlan(
    results([
      event({ external_id: 'old', starts_at: laToUtcIso(2020, 1, 1, 18, 0) }),
      event({ external_id: 'rc', title: 'Ribbon Cutting - Blue Door Bakery', event_type: 'professional' }),
    ]),
    { venues: VENUES },
    { now: NOW }
  )
  assert.equal(plan.skippedPast, 1)
  assert.equal(plan.inserts.length, 0)
  assert.equal(plan.leads[0].business_name, 'Blue Door Bakery')
})

test('score: crowd type, vendors at venue, weekend evening, in region, tiny', () => {
  const base = { event_type: 'sports', county: 'Fresno', starts_at: laToUtcIso(2027, 10, 9, 19, 30), time_tbd: false }
  assert.equal(scoreEvent(base, { venueHasVendors: true }), 50 + 20 + 10 + 15)
  assert.equal(scoreEvent({ ...base, county: 'Merced' }), 60)
  assert.equal(scoreEvent({ ...base, time_tbd: true }), 65)
  assert.equal(scoreEvent({ ...base, event_type: 'other', expected_attendance: 30 }), 10 + 15 - 20)
})
