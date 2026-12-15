-- ============================================================
-- EVENT SCOUT -- review queue, vendor leads, source health.
--
-- New tables only; nothing existing is altered. All four are admin-only:
-- RLS on, no anon/PUBLIC grants at all, and signed-in vendor staff
-- (is_vendor_user) see nothing. No delete grant -- rows are reviewed, not
-- removed. The weekly job writes with the service role, which bypasses RLS.
-- ============================================================

create table public.event_candidates (
  id                  uuid primary key default gen_random_uuid(),
  source_key          text not null,
  source_url          text not null,
  external_id         text not null,
  title               text not null,
  venue_text          text,
  city                text,
  county              text,
  starts_at           timestamptz,
  ends_at             timestamptz,
  time_tbd            boolean not null default false,  -- source gave a date, no time
  expected_attendance integer check (expected_attendance >= 0),
  event_type          text not null default 'other'
                        check (event_type in ('sports','concert','festival','nightlife','professional','other')),
  score               integer not null default 0,
  status              text not null default 'pending'
                        check (status in ('pending','approved','rejected','duplicate')),
  matched_venue_id    uuid references public.venues(id) on delete set null,
  matched_event_id    uuid references public.events(id) on delete set null,
  reject_reason       text,
  found_at            timestamptz not null default now(),
  reviewed_at         timestamptz,
  unique (source_key, external_id)
);
create index idx_event_candidates_queue on public.event_candidates (status, score desc);

create table public.vendor_leads (
  id            uuid primary key default gen_random_uuid(),
  business_name text not null,
  source_key    text not null,
  source_url    text not null,
  note          text,
  status        text not null default 'new' check (status in ('new','contacted','won','dead')),
  found_at      timestamptz not null default now(),
  -- for after-party leads: which venue, which night, which approved event
  venue_name    text,
  lead_date     date,
  event_id      uuid references public.events(id) on delete set null
);
create unique index uq_vendor_leads_source on public.vendor_leads (source_key, source_url, (coalesce(lead_date, date '1970-01-01')));

create table public.source_runs (
  id          uuid primary key default gen_random_uuid(),
  source_key  text not null,
  ran_at      timestamptz not null default now(),
  ok          boolean not null,
  items_found integer not null default 0,
  error       text
);
create index idx_source_runs_latest on public.source_runs (source_key, ran_at desc);

-- Other spellings of a venue ("Selland" -> Selland Arena). A separate table
-- so the existing venues table is left alone.
create table public.venue_aliases (
  id       uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  alias    text not null,
  unique (venue_id, alias)
);

-- ------------------------------------------------------------
-- Lock-down. Supabase's default privileges hand ALL to anon and
-- authenticated on every new object, so revoke first, then grant.
-- ------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['event_candidates','vendor_leads','source_runs','venue_aliases'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy admin_read on public.%I for select to authenticated using (not public.is_vendor_user())', t);
    execute format('create policy admin_insert on public.%I for insert to authenticated with check (not public.is_vendor_user())', t);
    execute format('create policy admin_update on public.%I for update to authenticated using (not public.is_vendor_user()) with check (not public.is_vendor_user())', t);
  end loop;
end $$;

-- ------------------------------------------------------------
-- Venue matching. scout_norm mirrors normalizeName() in
-- agents/event-scout/lib/places.js.
-- ------------------------------------------------------------
create function public.scout_norm(p text)
returns text language sql immutable set search_path = public as $$
  select regexp_replace(
           regexp_replace(
             btrim(regexp_replace(regexp_replace(replace(lower(coalesce(p, '')), '&', ' and '), '[’'']', '', 'g'), '[^a-z0-9]+', ' ', 'g')),
             '\mtheatre\M', 'theater', 'g'),
           '^the ', '')
$$;

create function public.scout_distance_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable as $$
  select 2 * 6371008.8 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))
$$;

-- "New venue" from the queue. Never duplicates: a name or alias match returns
-- the existing row. A different name within 200 m is reported back instead of
-- being merged or duplicated silently (Selland Arena and Saroyan Theatre are
-- next door) -- the admin picks "use it" or "different place". New venues are
-- created inactive.
create function public.scout_create_venue(
  p_name text,
  p_address text,
  p_lat double precision,
  p_lng double precision,
  p_radius integer default 300,
  p_mode text default 'event',
  p_city text default null,
  p_allow_nearby boolean default false
)
returns table (venue_id uuid, venue_name text, outcome text, distance_m integer)
language plpgsql security invoker set search_path = public as $$
declare
  v_norm text := scout_norm(p_name);
  v_row record;
begin
  if is_vendor_user() then raise exception 'not authorized'; end if;
  if v_norm = '' then raise exception 'Venue name is required'; end if;
  if p_lat is null or p_lng is null or abs(p_lat) > 90 or abs(p_lng) > 180 then
    raise exception 'Latitude and longitude are required and must be in range';
  end if;

  select v.id, v.name, scout_distance_m(v.latitude, v.longitude, p_lat, p_lng) as d into v_row
  from venues v
  where scout_norm(v.name) = v_norm
     or exists (select 1 from venue_aliases a where a.venue_id = v.id and scout_norm(a.alias) = v_norm)
  order by d limit 1;
  if found then
    return query select v_row.id, v_row.name, 'existing_name'::text, v_row.d::integer;
    return;
  end if;

  if not p_allow_nearby then
    select v.id, v.name, scout_distance_m(v.latitude, v.longitude, p_lat, p_lng) as d into v_row
    from venues v
    where scout_distance_m(v.latitude, v.longitude, p_lat, p_lng) <= 200
    order by d limit 1;
    if found then
      return query select v_row.id, v_row.name, 'nearby'::text, v_row.d::integer;
      return;
    end if;
  end if;

  return query
    insert into venues (name, description, city, latitude, longitude, radius_meters, mode, venue_type, active)
    values (btrim(p_name), nullif(btrim(coalesce(p_address, '')), ''), p_city, p_lat, p_lng,
            coalesce(p_radius, 300), coalesce(p_mode, 'event'), 'venue', false)
    returning venues.id, venues.name, 'created'::text, 0;
end $$;

-- Approve: one transaction creates the event (attached to an existing venue),
-- marks the candidate, remembers the listing's venue spelling, and adds
-- after-party leads. Creates no campaigns.
create function public.scout_approve_candidate(
  p_candidate_id uuid,
  p_venue_id uuid,
  p_name text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_doors_open_at timestamptz default null,
  p_attendance integer default null
)
returns table (event_id uuid, reused_event boolean, leads_added integer)
language plpgsql security invoker set search_path = public as $$
declare
  c event_candidates%rowtype;
  v venues%rowtype;
  v_event uuid;
  v_reused boolean := false;
  v_leads integer := 0;
  v_tz text;
  v_city text;
  v_day date;
  v_until timestamptz;
  n record;
begin
  if is_vendor_user() then raise exception 'not authorized'; end if;

  select * into c from event_candidates where id = p_candidate_id for update;
  if not found then raise exception 'Candidate not found'; end if;
  if c.status <> 'pending' then raise exception 'Candidate is already %', c.status; end if;
  select * into v from venues where id = p_venue_id;
  if not found then raise exception 'Pick an existing venue first'; end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception 'The event needs a start and an end after it';
  end if;

  -- an identical event already there? link to it rather than adding a twin
  select e.id into v_event from events e
  where e.venue_id = v.id and e.starts_at = p_starts_at and scout_norm(e.name) = scout_norm(p_name)
  limit 1;
  if found then
    v_reused := true;
  else
    insert into events (venue_id, name, starts_at, ends_at, doors_open_at, expected_attendance, source, source_ref, active)
    values (v.id, btrim(p_name), p_starts_at, p_ends_at,
            coalesce(p_doors_open_at, p_starts_at - interval '60 minutes'),
            p_attendance, c.source_key, c.external_id, true)
    returning id into v_event;
  end if;

  update event_candidates
  set status = 'approved', matched_venue_id = v.id, matched_event_id = v_event,
      expected_attendance = p_attendance, reviewed_at = now()
  where id = c.id;

  if scout_norm(c.venue_text) <> '' and scout_norm(c.venue_text) <> scout_norm(v.name) then
    insert into venue_aliases (venue_id, alias) values (v.id, btrim(c.venue_text))
    on conflict do nothing;
  end if;

  -- After-party leads: nightlife in the same city that starts after the main
  -- event does, within 6 hours, and no later than 3am.
  if c.event_type in ('sports','concert','festival')
     and (v.venue_type in ('arena','stadium') or scout_norm(v.name) ~ '(arena|stadium|theater|saroyan)') then
    v_tz := coalesce(v.timezone, 'America/Los_Angeles');
    v_city := lower(btrim(coalesce(nullif(c.city, ''), v.city, '')));
    v_day := (p_starts_at at time zone v_tz)::date;
    v_until := least(p_starts_at + interval '6 hours', ((v_day + 1) + time '03:00') at time zone v_tz);

    for n in
      select ec.*, coalesce(nv.name, nullif(btrim(ec.venue_text), ''), ec.title) as place
      from event_candidates ec
      left join venues nv on nv.id = ec.matched_venue_id
      where ec.event_type = 'nightlife' and ec.status <> 'rejected' and ec.id <> c.id
        and not ec.time_tbd
        and v_city <> '' and lower(btrim(ec.city)) = v_city
        and ec.starts_at > p_starts_at and ec.starts_at <= v_until
      order by ec.starts_at
    loop
      -- one open lead per venue per night
      continue when exists (
        select 1 from vendor_leads l
        where l.status in ('new','contacted') and l.lead_date = v_day
          and scout_norm(l.venue_name) = scout_norm(n.place));
      insert into vendor_leads (business_name, source_key, source_url, note, venue_name, lead_date, event_id)
      values (n.place, n.source_key, n.source_url, 'After-party for ' || btrim(p_name), n.place, v_day, v_event)
      on conflict do nothing;
      if found then v_leads := v_leads + 1; end if;
    end loop;
  end if;

  return query select v_event, v_reused, v_leads;
end $$;

-- Functions are EXECUTE-able by everyone unless revoked.
revoke all on function public.scout_norm(text) from public, anon;
revoke all on function public.scout_distance_m(double precision, double precision, double precision, double precision) from public, anon;
revoke all on function public.scout_create_venue(text, text, double precision, double precision, integer, text, text, boolean) from public, anon;
revoke all on function public.scout_approve_candidate(uuid, uuid, text, timestamptz, timestamptz, timestamptz, integer) from public, anon;
grant execute on function public.scout_norm(text) to authenticated, service_role;
grant execute on function public.scout_distance_m(double precision, double precision, double precision, double precision) to authenticated, service_role;
grant execute on function public.scout_create_venue(text, text, double precision, double precision, integer, text, text, boolean) to authenticated, service_role;
grant execute on function public.scout_approve_candidate(uuid, uuid, text, timestamptz, timestamptz, timestamptz, integer) to authenticated, service_role;
