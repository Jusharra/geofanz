// Runs migration 019 in an in-process Postgres with stand-ins for the parts of
// Supabase it relies on -- including Supabase's habit of granting everything
// to anon by default, which is what caused the earlier leak.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const ADMIN = '00000000-0000-0000-0000-000000000001'
const VENDOR_STAFF = '00000000-0000-0000-0000-000000000002'
const TABLES = ['event_candidates', 'vendor_leads', 'source_runs', 'venue_aliases']
const db = new PGlite()

async function as(role, uid, fn) {
  await db.exec(`set role ${role}; select set_config('app.uid', '${uid ?? ''}', false);`)
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
  }
}
const q = async (sql, params) => (await db.query(sql, params)).rows
const one = async (sql, params) => (await q(sql, params))[0]

before(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    create table vendor_users (user_id uuid primary key);
    create function is_vendor_user(p uuid default nullif(current_setting('app.uid', true), '')::uuid)
      returns boolean language sql stable security definer set search_path = public
      as $$ select exists (select 1 from vendor_users where user_id = p) $$;
    create table venues (id uuid primary key default gen_random_uuid(), name text not null, description text, city text,
      latitude float8 not null, longitude float8 not null, radius_meters int default 800, venue_type text default 'stadium',
      active boolean not null default true, mode text default 'event', timezone text default 'America/Los_Angeles');
    create table events (id uuid primary key default gen_random_uuid(), venue_id uuid not null references venues on delete cascade,
      name text not null, starts_at timestamptz not null, ends_at timestamptz not null, doors_open_at timestamptz,
      expected_attendance int, source text default 'manual', source_ref text, active boolean not null default true, check (ends_at > starts_at));
    create table campaigns (id uuid primary key default gen_random_uuid());
    alter table venues enable row level security; alter table events enable row level security;
    create policy a on venues for all to authenticated using (true) with check (true);
    create policy a on events for all to authenticated using (true) with check (true);
  `)
  await db.exec(readFileSync(new URL('../../../supabase/migrations/019_event_scout.sql', import.meta.url), 'utf8'))
  await db.exec(`insert into vendor_users values ('${VENDOR_STAFF}')`)
})

test('anon has no privilege of any kind on the new tables', async () => {
  for (const table of TABLES) {
    for (const priv of ['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) {
      const { has } = await one(`select has_table_privilege('anon', 'public.${table}', '${priv}') as has`)
      assert.equal(has, false, `anon has ${priv} on ${table}`)
    }
  }
  await as('anon', null, async () => {
    await assert.rejects(q('select * from event_candidates'), /permission denied/)
  })
})

test('authenticated gets select, insert and update only, with RLS on', async () => {
  for (const table of TABLES) {
    for (const [priv, want] of [['select', true], ['insert', true], ['update', true], ['delete', false], ['truncate', false]]) {
      const { has } = await one(`select has_table_privilege('authenticated', 'public.${table}', '${priv}') as has`)
      assert.equal(has, want, `authenticated ${priv} on ${table}`)
    }
    assert.equal((await one(`select relrowsecurity from pg_class where relname = '${table}'`)).relrowsecurity, true)
  }
})

test('anon and PUBLIC cannot execute the scout functions', async () => {
  const rows = await q(`select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
      exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0) as public
    from pg_proc p where p.proname like 'scout\\_%'`)
  assert.equal(rows.length, 4)
  for (const r of rows) assert.deepEqual([r.proname, r.anon, r.public], [r.proname, false, false])
})

const venue = async (name, extra = {}) => {
  const v = { lat: 36.7321, lng: -119.7899, type: 'arena', ...extra }
  return (await one(`insert into venues (name, city, latitude, longitude, venue_type) values ($1, 'Fresno', $2, $3, $4) returning id`, [name, v.lat, v.lng, v.type])).id
}
let n = 0
const candidate = async (c) => {
  const row = { title: 'Candidate', type: 'sports', venue: null, starts: '2027-02-05 19:00', tbd: false, city: 'Fresno', status: 'pending', ...c }
  return (await one(
    `insert into event_candidates (source_key, source_url, external_id, title, venue_text, city, starts_at, event_type, time_tbd, status)
     values ('t', $1, $2, $3, $4, $5, ($6::timestamp at time zone 'America/Los_Angeles'), $7, $8, $9) returning id`,
    [`https://x.test/${++n}`, `e${n}`, row.title, row.venue, row.city, row.starts, row.type, row.tbd, row.status]
  )).id
}
const approve = (id, venueId, name, start = '2027-02-05 19:00', end = '2027-02-05 22:00') =>
  one(
    `select * from scout_approve_candidate($1, $2, $3, ($4::timestamp at time zone 'America/Los_Angeles'), ($5::timestamp at time zone 'America/Los_Angeles'), null, 9000)`,
    [id, venueId, name, start, end]
  )

test('vendor staff see nothing and cannot approve or create venues', async () => {
  await candidate({})
  await as('authenticated', VENDOR_STAFF, async () => {
    assert.equal((await q('select * from event_candidates')).length, 0)
    await assert.rejects(q(`select * from scout_create_venue('X', null, 36, -119)`), /not authorized/)
  })
  await as('authenticated', ADMIN, async () => assert.ok((await q('select * from event_candidates')).length >= 1))
})

test('create venue: reuses by name or alias, flags a neighbour, creates inactive', async () => {
  const selland = await venue('Selland Arena', { lat: 36.7325, lng: -119.7868 })
  await db.query(`insert into venue_aliases (venue_id, alias) values ($1, 'Selland')`, [selland])
  const create = (name, lat, lng, allow = false) =>
    one(`select * from scout_create_venue($1, '700 M St', $2, $3, 300, 'event', 'Fresno', $4)`, [name, lat, lng, allow])
  const count = async () => Number((await one('select count(*) from venues')).count)

  await as('authenticated', ADMIN, async () => {
    const start = await count()
    assert.deepEqual([(await create('The Selland Arena', 36.9, -119.9)).venue_id, (await create('selland', 36.9, -119.9)).outcome], [selland, 'existing_name'])
    const near = await create('Saroyan Theatre', 36.7331, -119.7868)
    assert.deepEqual([near.outcome, near.venue_id], ['nearby', selland])
    assert.equal(await count(), start, 'nothing created yet')

    const made = await create('Saroyan Theatre', 36.7331, -119.7868, true)
    assert.equal(made.outcome, 'created')
    const row = await one('select active, radius_meters, mode, description from venues where id = $1', [made.venue_id])
    assert.deepEqual(row, { active: false, radius_meters: 300, mode: 'event', description: '700 M St' })
    assert.equal((await create('Saroyan Theater', 36.7331, -119.7868, true)).venue_id, made.venue_id, 'theatre/theater match')
  })
})

test('approve: event on the existing venue, doors 60 min before, alias learned, once only', async () => {
  const arena = await venue('Save Mart Center', { lat: 36.813, lng: -119.737 })
  const id = await candidate({ title: 'Men vs Boise', venue: 'SaveMart' })
  await as('authenticated', ADMIN, async () => {
    const r = await approve(id, arena, 'Men vs Boise')
    const e = await one(`select venue_id, active, source, expected_attendance, extract(epoch from starts_at - doors_open_at) / 60 as mins from events where id = $1`, [r.event_id])
    assert.deepEqual([e.venue_id, e.active, e.source, e.expected_attendance, Number(e.mins)], [arena, true, 't', 9000, 60])
    const c = await one('select status, matched_event_id, reviewed_at from event_candidates where id = $1', [id])
    assert.deepEqual([c.status, c.matched_event_id, Boolean(c.reviewed_at)], ['approved', r.event_id, true])
    assert.equal((await q(`select 1 from venue_aliases where venue_id = $1 and alias = 'SaveMart'`, [arena])).length, 1)
    await assert.rejects(approve(id, arena, 'Men vs Boise'), /already approved/)
    assert.equal(Number((await one('select count(*) from campaigns')).count), 0, 'no campaigns created')

    const twin = await approve(await candidate({}), arena, 'men vs boise')
    assert.deepEqual([twin.reused_event, twin.event_id], [true, r.event_id])
  })
})

test('after-party leads: same city, within 6 hours, one per venue per night', async () => {
  const stadium = await venue('Valley Stadium', { lat: 36.81, lng: -119.75, type: 'stadium' })
  const party = (title, venueText, starts, extra = {}) => candidate({ title, venue: venueText, starts, type: 'nightlife', ...extra })
  await party('DJ night', 'The Tower', '2027-03-06 22:00')
  await party('DJ night 2', 'The Tower', '2027-03-06 23:00') // same venue, same night
  await party('Late set', 'Club 1821', '2027-03-07 01:00') // exactly 6h after a 7pm start
  await party('Too late', 'Afterhours', '2027-03-07 01:30') // past 6 hours
  await party('Before', 'Early Bar', '2027-03-06 17:00') // before kickoff
  await party('Elsewhere', 'Visalia Spot', '2027-03-06 22:00', { city: 'Visalia' })
  await party('Rejected', 'No Thanks', '2027-03-06 22:00', { status: 'rejected' })
  await party('No time', 'Trivia Pub', '2027-03-06 12:00', { tbd: true })

  await as('authenticated', ADMIN, async () => {
    const r = await approve(await candidate({ title: 'Big Game', starts: '2027-03-06 19:00' }), stadium, 'Big Game', '2027-03-06 19:00', '2027-03-06 22:00')
    assert.equal(r.leads_added, 2)
    const leads = await q('select business_name, note, lead_date::text, status, source_url from vendor_leads where event_id = $1 order by business_name', [r.event_id])
    assert.deepEqual(leads.map((l) => l.business_name), ['Club 1821', 'The Tower'])
    assert.equal(leads[0].note, 'After-party for Big Game')
    assert.equal(leads[0].lead_date, '2027-03-06')
    assert.ok(leads.every((l) => l.source_url.startsWith('https://x.test/')))
  })
})

test('a late start caps the after-party window at 3am', async () => {
  const theater = await venue('Warnors Theatre', { lat: 36.7371, lng: -119.7938, type: 'venue' })
  await candidate({ title: 'In time', venue: 'Night Owl', starts: '2027-04-11 02:30', type: 'nightlife' })
  await candidate({ title: 'Too late', venue: 'Dawn Club', starts: '2027-04-11 03:30', type: 'nightlife' })
  await as('authenticated', ADMIN, async () => {
    const r = await approve(await candidate({ type: 'concert', starts: '2027-04-10 23:00' }), theater, 'Late Show', '2027-04-10 23:00', '2027-04-11 01:00')
    assert.equal(r.leads_added, 1)
  })
})

test('no after-party leads for a plain venue or a non-crowd event', async () => {
  const hall = await venue('Community Hall', { lat: 36.75, lng: -119.8, type: 'venue' })
  await candidate({ title: 'DJ', venue: 'Somewhere', starts: '2027-05-01 22:00', type: 'nightlife' })
  await as('authenticated', ADMIN, async () => {
    const r = await approve(await candidate({ type: 'concert' }), hall, 'Hall Show', '2027-05-01 19:00', '2027-05-01 21:00')
    assert.equal(r.leads_added, 0)
  })
})
