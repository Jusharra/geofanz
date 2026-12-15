import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildCalendar } from '../../../netlify/functions/lib/ics.js'
import { handler, readRequest } from '../../../netlify/functions/calendar.js'

test('UTC times, stable UID, DTSTAMP, escaping and 75-octet folding', () => {
  const entry = { uid: 'event-1@hothandbuys.us', stamp: '2027-01-01T00:00:00Z', title: 'Bulldogs; Boise, State — ' + 'long '.repeat(30), start: '2027-01-21T02:00:00Z', end: '2027-01-21T05:00:00Z', venue: 'Save Mart Center', url: 'https://example.test/e' }
  const ics = buildCalendar('X', [entry])
  assert.equal(ics, buildCalendar('X', [entry]))
  assert.match(ics, /UID:event-1@hothandbuys\.us\r\nDTSTAMP:20270101T000000Z\r\nDTSTART:20270121T020000Z\r\nDTEND:20270121T050000Z\r\n/)
  assert.match(ics, /SUMMARY:Bulldogs\\; Boise\\, State/)
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75))
})

test('a listing with no time is an all-day entry on the Pacific date', () => {
  const ics = buildCalendar('X', [{ uid: 'u', title: 't', start: '2027-02-05T20:00:00Z', allDay: true }])
  assert.match(ics, /DTSTART;VALUE=DATE:20270205\r\nDTEND;VALUE=DATE:20270206/)
})

test('a non-http link is dropped', () => {
  assert.ok(!buildCalendar('X', [{ uid: 'u', title: 't', start: '2027-02-05T20:00:00Z', url: 'javascript:alert(1)' }]).includes('javascript'))
})

test('no token configured, or a wrong one, is a plain 404', async () => {
  const token = 'a'.repeat(32)
  delete process.env.CALENDAR_FEED_TOKEN
  assert.equal((await handler({ path: `/calendar/${token}/approved.ics` })).statusCode, 404)
  process.env.CALENDAR_FEED_TOKEN = token
  assert.equal((await handler({ path: `/calendar/${'b'.repeat(32)}/approved.ics` })).statusCode, 404)
  assert.equal((await handler({ queryStringParameters: {} })).statusCode, 404)
  delete process.env.CALENDAR_FEED_TOKEN
  assert.deepEqual(readRequest({ queryStringParameters: { token: 't', feed: 'candidates.ics' } }), { token: 't', feed: 'candidates' })
})
