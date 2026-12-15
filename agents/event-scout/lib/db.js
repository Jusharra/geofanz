// Server-side only: uses the service role key. Reads venues / events /
// campaigns for matching; writes ONLY to the scout's own tables.
import { createClient } from '@supabase/supabase-js'

export function createDb({ url, serviceRoleKey }) {
  return createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function all(query) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().range(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

export async function loadContext(db) {
  const since = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString()
  const [venues, aliases, campaignVenues, events, candidates, leads] = await Promise.all([
    all(() => db.from('venues').select('id, name, city, venue_type, timezone').neq('venue_type', 'test').order('id')),
    all(() => db.from('venue_aliases').select('venue_id, alias').order('id')),
    all(() => db.from('campaign_venues').select('venue_id, campaigns!inner(active)').eq('campaigns.active', true).order('id')),
    all(() => db.from('events').select('id, venue_id, name, starts_at').gte('ends_at', since).order('id')),
    all(() =>
      db
        .from('event_candidates')
        .select('id, source_key, external_id, status, title, venue_text, city, county, source_url, starts_at, ends_at, time_tbd, score, matched_venue_id, expected_attendance')
        .order('id')
    ),
    all(() => db.from('vendor_leads').select('source_key, source_url, lead_date').order('id')),
  ])
  for (const venue of venues) venue.aliases = aliases.filter((a) => a.venue_id === venue.id).map((a) => a.alias)
  return { venues, vendorVenueIds: [...new Set(campaignVenues.map((c) => c.venue_id))], events, candidates, leads }
}

// Each write is independent: one bad row is reported, the rest still go in.
export async function applyPlan(db, plan) {
  const errors = []
  const note = (label, error) => error && error.code !== '23505' && errors.push(`${label}: ${error.message}`)

  for (const row of plan.inserts) {
    const { error } = await db.from('event_candidates').upsert(row, { onConflict: 'source_key,external_id', ignoreDuplicates: true })
    note(`candidate ${row.title}`, error)
  }
  for (const { id, status, ...changes } of plan.updates) {
    // Only while still pending -- never overwrite something reviewed meanwhile.
    const { error } = await db.from('event_candidates').update(changes).eq('id', id).eq('status', 'pending')
    note(`update ${changes.title}`, error)
  }
  for (const lead of plan.leads) {
    const { error } = await db.from('vendor_leads').insert(lead)
    note(`lead ${lead.business_name}`, error)
  }
  for (const run of plan.runs) {
    const { error } = await db.from('source_runs').insert(run)
    note(`source_runs ${run.source_key}`, error)
  }
  return errors
}
