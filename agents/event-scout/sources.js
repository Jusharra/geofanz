// The allowlist. The scout fetches nothing that isn't listed here, and only
// from the hosts listed for that source. Pure data (no imports) so the admin
// can show the same list in its health panel. See README for adding one.
//
// status checked when built (Dec 2026); `note` says why something is off.

export const SOURCES = [
  // ---- Tier 1: crowd events ----
  {
    key: 'visitfresnocounty',
    label: 'Visit Fresno County (RSS)',
    tier: 1,
    enabled: true,
    urls: ['https://www.visitfresnocounty.org/event/rss/'],
    hosts: ['www.visitfresnocounty.org'],
    defaultCounty: 'Fresno',
    maxPages: 1,
    note: 'Feed has dates but no start times or venue field.',
  },
  {
    key: 'convention-center',
    label: 'Convention & Entertainment Center (Selland, Saroyan)',
    tier: 1,
    enabled: true,
    urls: ['https://www.visitfresnocounty.org/convention-entertainment-center-events/'],
    hosts: ['www.visitfresnocounty.org'],
    defaultCity: 'Fresno',
    defaultCounty: 'Fresno',
    maxPages: 1,
    note: 'Page often renders an empty list.',
  },
  {
    key: 'gobulldogs',
    label: 'Fresno State Bulldogs (football, basketball)',
    tier: 1,
    enabled: true,
    urls: [
      'https://gobulldogs.com/sports/football/schedule/1935',
      'https://gobulldogs.com/sports/mens-basketball/schedule',
      'https://gobulldogs.com/sports/womens-basketball/schedule',
    ],
    hosts: ['gobulldogs.com'],
    maxPages: 3,
    note: 'No calendar export link on the pages; reads the schedule data embedded in them. Home games only.',
  },
  {
    key: 'fresnofair',
    label: 'The Big Fresno Fair (event pages)',
    tier: 1,
    enabled: true,
    urls: ['https://www.fresnofair.com/events'],
    hosts: ['www.fresnofair.com', 'fresnofair.com'],
    defaultCity: 'Fresno',
    defaultCounty: 'Fresno',
    maxPages: 1,
    note: 'Event pages carry no dates (loaded by script). Fair dates come from the CDFA source.',
  },
  {
    key: 'cdfa',
    label: 'CDFA fair dates',
    tier: 1,
    enabled: true,
    // The spec's Fair_Details.asp?id=17 link redirects to this statewide list.
    urls: ['https://www.cdfa.ca.gov/Fairs_&_Expositions/Fair_Information/Fair_Details.asp?id=17'],
    hosts: ['www.cdfa.ca.gov'],
    maxPages: 1,
    note: 'Statewide list; only Central Valley fairs are kept.',
  },
  {
    key: 'clovischamber-events',
    label: 'Clovis Chamber main events (Big Hat Days, ClovisFest)',
    tier: 1,
    enabled: true,
    // /events/big_hat_days returns 404; this page on the same site has it.
    urls: ['https://clovischamber.com/main-events'],
    hosts: ['clovischamber.com'],
    defaultCity: 'Clovis',
    defaultCounty: 'Fresno',
    maxPages: 1,
  },
  {
    key: 'clovischamber-modules',
    label: 'Clovis Chamber event listing',
    tier: 1,
    enabled: false,
    urls: ['https://modules.clovischamber.com/events'],
    hosts: ['modules.clovischamber.com'],
    defaultCity: 'Clovis',
    defaultCounty: 'Fresno',
    maxPages: 1,
    note: 'Returns HTTP 403 to identified bots. Ask the Chamber for a feed or an allowlist entry.',
  },

  // ---- Tier 2: small / professional ----
  {
    key: 'fresnochamber',
    label: 'Fresno Chamber calendar',
    tier: 2,
    enabled: false,
    urls: ['https://business.fresnochamber.com/events/calendar'],
    hosts: ['business.fresnochamber.com'],
    defaultCity: 'Fresno',
    defaultCounty: 'Fresno',
    maxPages: 8,
    note: 'Returns HTTP 403 to identified bots. Ask the Chamber for a feed or an allowlist entry.',
  },
  {
    key: 'areaa',
    label: 'AREAA Central Valley',
    tier: 2,
    enabled: false,
    urls: ['https://areaa.org/centralvalley/events'],
    hosts: ['areaa.org', 'www.areaa.org'],
    maxPages: 2,
    note: 'The URL returns HTTP 404. Needs the current chapter events link.',
  },
  {
    key: 'gazarian',
    label: 'Gazarian Real Estate Center (Fresno State)',
    tier: 2,
    enabled: true,
    urls: ['https://craig.fresnostate.edu/gazarian/events.html'],
    hosts: ['craig.fresnostate.edu'],
    defaultCity: 'Fresno',
    defaultCounty: 'Fresno',
    maxPages: 1,
    note: 'Page currently lists only past events (newest is 2020).',
  },
  {
    key: '559afterdark',
    label: '559 After Dark (nightlife)',
    tier: 2,
    enabled: false,
    urls: ['https://559afterdark.com/events'],
    hosts: ['559afterdark.com'],
    maxPages: 1,
    note: 'Page is rendered by JavaScript and robots.txt disallows /api/. No terms page; "All rights reserved". Ask the owner for a feed or permission.',
  },

  // ---- Ticketing: deliberately off ----
  {
    key: 'ticketmaster',
    label: 'Ticketmaster / Live Nation',
    tier: 3,
    enabled: false,
    // Even `--source ticketmaster` must not make a request.
    neverFetch: true,
    urls: [],
    hosts: [],
    maxPages: 0,
    note: 'Do not enable without written permission; terms restrict commercial use of event data.',
  },
]

// Shown in the admin as links to glance at by hand. Never fetched.
export const MANUAL_LINKS = [
  { label: 'Ticketmaster — Save Mart Center', url: 'https://www.ticketmaster.com/save-mart-center-billets-fresno/venue/229647' },
  { label: 'Ticketmaster — Selland Arena', url: 'https://www.ticketmaster.com/selland-arena-at-fresno-convention-entertainment-billets-fresno/venue/229411' },
  { label: 'allevents.in', url: 'https://allevents.in/' },
  { label: 'Bandsintown', url: 'https://www.bandsintown.com/' },
  { label: 'Songkick', url: 'https://www.songkick.com/' },
  { label: 'American Arenas', url: 'https://www.americanarenas.com/' },
]
