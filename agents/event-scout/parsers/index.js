// source key -> parser. One per source in ../sources.js.
import { parse as visitfresnocounty } from './visitfresnocounty.js'
import { parse as conventionCenter } from './convention-center.js'
import { parse as gobulldogs } from './gobulldogs.js'
import { parse as fresnofair } from './fresnofair.js'
import { parse as cdfa } from './cdfa.js'
import { parse as clovisEvents } from './clovischamber-events.js'
import { parse as gazarian } from './gazarian.js'
import { parse as afterdark } from './afterdark.js'
import { parse as unavailable } from './unavailable.js'
import { parse as ticketmaster } from './ticketmaster.js'

export const PARSERS = {
  visitfresnocounty,
  'convention-center': conventionCenter,
  gobulldogs,
  fresnofair,
  cdfa,
  'clovischamber-events': clovisEvents,
  'clovischamber-modules': unavailable,
  fresnochamber: unavailable,
  areaa: unavailable,
  gazarian,
  '559afterdark': afterdark,
  ticketmaster,
}
