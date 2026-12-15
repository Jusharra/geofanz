// Subscribe-able calendar feeds:
//   /calendar/<CALENDAR_FEED_TOKEN>/candidates.ics  pending, top-scored
//   /calendar/<CALENDAR_FEED_TOKEN>/approved.ics    events with active = true
// The token in the URL is the only protection (calendar apps can't log in),
// so keep it long and random; change the env var to revoke old links.
import { createClient } from '@supabase/supabase-js'
import { timingSafeEqual, createHash } from 'node:crypto'
import { buildCalendar } from './lib/ics.js'

const digest = (s) => createHash('sha256').update(String(s)).digest()

export function readRequest(event) {
  const fromPath = String(event.rawUrl || event.path || '').match(/\/calendar\/([^/?]+)\/(candidates|approved)\.ics/)
  const q = event.queryStringParameters ?? {}
  return fromPath
    ? { token: decodeURIComponent(fromPath[1]), feed: fromPath[2] }
    : { token: q.token, feed: String(q.feed ?? '').replace(/\.ics$/, '') }
}

async function candidateEntries(db) {
  const { data, error } = await db
    .from('event_candidates')
    .select('id, title, venue_text, starts_at, ends_at, time_tbd, source_url, found_at, venues:matched_venue_id(name)')
    .eq('status', 'pending')
    .gte('starts_at', new Date(Date.now() - 24 * 3600e3).toISOString())
    .order('score', { ascending: false })
    .limit(100)
  if (error) throw new Error(error.message)
  return data.map((c) => ({
    uid: `candidate-${c.id}@hothandbuys.us`,
    stamp: c.found_at,
    title: c.title,
    start: c.starts_at,
    end: c.ends_at,
    allDay: c.time_tbd,
    venue: c.venues?.name ?? c.venue_text,
    url: c.source_url,
  }))
}

async function approvedEntries(db) {
  const { data, error } = await db
    .from('events')
    .select('id, name, starts_at, ends_at, created_at, venues(name)')
    .eq('active', true)
    .gte('ends_at', new Date(Date.now() - 30 * 86400e3).toISOString())
    .order('starts_at')
    .limit(500)
  if (error) throw new Error(error.message)

  // Source links exist for events that came through the scout.
  const links = new Map()
  if (data.length) {
    const { data: from, error: linkError } = await db.from('event_candidates').select('matched_event_id, source_url').eq('status', 'approved').in('matched_event_id', data.map((e) => e.id))
    if (linkError) throw new Error(linkError.message)
    for (const c of from) links.set(c.matched_event_id, c.source_url)
  }
  return data.map((e) => ({
    uid: `event-${e.id}@hothandbuys.us`,
    stamp: e.created_at,
    title: e.name,
    start: e.starts_at,
    end: e.ends_at,
    venue: e.venues?.name,
    url: links.get(e.id),
  }))
}

export const handler = async (event) => {
  const expected = process.env.CALENDAR_FEED_TOKEN
  const { token, feed } = readRequest(event)
  // Same 404 for "no token configured", "wrong token" and "no such feed".
  if (!expected || expected.length < 24 || !token || !timingSafeEqual(digest(token), digest(expected)) || !['candidates', 'approved'].includes(feed)) {
    return { statusCode: 404, body: 'Not found' }
  }

  try {
    const db = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const entries = await (feed === 'approved' ? approvedEntries(db) : candidateEntries(db))
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=3600', 'X-Robots-Tag': 'noindex' },
      body: buildCalendar(feed === 'approved' ? 'HHB — Approved events' : 'HHB — To review', entries),
    }
  } catch (err) {
    console.error('calendar feed failed:', err.message)
    return { statusCode: 500, body: 'Feed unavailable' }
  }
}
