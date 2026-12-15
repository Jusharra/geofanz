# Event Scout

A weekly job that reads a fixed list of event sources and puts candidates in a
review queue (admin → **Event Scout**). Nothing becomes an event without a
person approving it. Plain parsers, no paid services, no LLM calls.

## Run it

```bash
npm run scout -- --dry-run                      # all enabled sources, writes nothing
npm run scout -- --source gobulldogs --dry-run  # one source (works even if disabled)
npm run test:scout                              # parsers, fetch rules, SQL, calendar
```

Without database credentials a dry run still fetches and parses, but skips
venue matching and dedupe against existing rows. `--context file.json` supplies
them offline: `{ venues, vendorVenueIds, events, candidates, leads }`.

A real run needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the
environment. In GitHub: **Actions → Event Scout → Run workflow** (dry run is
ticked by default).

## Secrets

| Where | Name | What |
|---|---|---|
| GitHub → Settings → Secrets → Actions | `SUPABASE_URL` | project URL |
| same | `SUPABASE_SERVICE_ROLE_KEY` | server-only key; never in the frontend |
| GitHub → Variables (optional) | `REGION_COUNTIES` | comma list, default `Fresno` |
| Netlify → Environment variables | `CALENDAR_FEED_TOKEN` | random, 24+ characters |

## Calendar feeds

In Google Calendar: **Other calendars → + → From URL**.

```
https://hothandbuys.us/calendar/<CALENDAR_FEED_TOKEN>/candidates.ics
https://hothandbuys.us/calendar/<CALENDAR_FEED_TOKEN>/approved.ics
```

Title, time, venue and source link only. Anyone with the URL can read them;
change the token to revoke. Google refreshes subscribed calendars on its own
schedule, often many hours apart.

## Fetch rules (enforced in `lib/fetcher.js`)

User-Agent `HotHandBuysEventScout/1.0 (contact via site)`, at most 1
request/second, `robots.txt` honored, ETag revalidation, 20s timeout, page cap
per source, and only the hosts listed for that source (redirects included).
A 403 is a "no": don't disguise the User-Agent to get round it.

## Source status (checked December 2026)

| Key | State |
|---|---|
| `gobulldogs` | works: home games with venue and time (no calendar export link exists) |
| `visitfresnocounty` | works: dates only, no times or venue field |
| `cdfa` | works: Central Valley fair dates |
| `clovischamber-events` | works: Big Hat Days, ClovisFest (`/events/big_hat_days` is 404; uses `/main-events`) |
| `convention-center` | page renders an empty list |
| `fresnofair` | event pages carry no dates |
| `gazarian` | only past events listed |
| `fresnochamber`, `clovischamber-modules` | off: HTTP 403 |
| `areaa` | off: HTTP 404 |
| `559afterdark` | off: JavaScript-only, `/api/` disallowed by robots.txt, no terms page |
| `ticketmaster` | off: do not enable without written permission |

Until a nightlife source works, after-party matching has nothing to match
against unless nightlife candidates arrive from another source with a known
start time.

## Add a source

Only add sources the owner has approved.

1. Read its terms and `robots.txt`.
2. Add an entry to `sources.js` (key, urls, hosts, maxPages).
3. Save a real page to `fixtures/<key>/`, trimmed to facts (no descriptions or
   images).
4. Write `parsers/<name>.js` exporting `parse(body, { url, source })` returning
   `{ items, warnings }`, and register it in `parsers/index.js`.
   Item: `external_id, title, venue_text, city, starts_at, ends_at, time_tbd,
   url, event_type`. Never invent a time: use `dateOnly()` and `time_tbd`.
5. Add a test in `test/parsers.test.js`, then dry-run it.

## How things are decided

- **Duplicates:** same source id updates a pending row. Across sources and
  against events: same Pacific date, compatible venue, similar title.
- **Score** (`lib/rules.js`): crowd event +50, attendance up to +30, venue has
  active campaigns +20, Thu–Sun evening +10, in region +15, under 50 expected −20.
- **Venues:** matched by name or alias. Creating one refuses to duplicate a
  name/alias and asks before adding within 200 m of another. New venues are
  inactive. Approving a listing remembers its venue spelling as an alias.
- **After-party leads:** approving a sports/concert/festival event at an
  arena, stadium or theatre adds a vendor lead for each nightlife listing in the
  same city starting after it, within 6 hours and by 3am. Listings with no
  known start time are not matched.
