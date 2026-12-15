#!/usr/bin/env node
// Event Scout. See README.md.
//   node agents/event-scout/run.js --dry-run
//   node agents/event-scout/run.js --source gobulldogs --dry-run
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SOURCES } from './sources.js'
import { PARSERS } from './parsers/index.js'
import { createFetcher } from './lib/fetcher.js'
import { runSources, buildPlan } from './lib/pipeline.js'
import { createDb, loadContext, applyPlan } from './lib/db.js'
import { REGION_COUNTIES } from './lib/rules.js'
import { laDate, laParts } from './lib/time.js'

function parseArgs(argv) {
  const args = { dryRun: false, only: [], context: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') args.dryRun = true
    else if (a === '--source' && argv[i + 1]) args.only.push(argv[++i])
    else if (a === '--context' && argv[i + 1]) args.context = argv[++i]
    else throw new Error(`unknown argument: ${a}`)
  }
  const unknown = args.only.filter((k) => !SOURCES.some((s) => s.key === k))
  if (unknown.length) throw new Error(`unknown source: ${unknown.join(', ')}. Known: ${SOURCES.map((s) => s.key).join(', ')}`)
  return args
}

const when = (row) => {
  if (row.time_tbd) return `${laDate(row.starts_at)} time TBD`
  const { h, min } = laParts(row.starts_at)
  return `${laDate(row.starts_at)} ${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

function print(results, plan, venues) {
  const venueName = new Map(venues.map((v) => [v.id, v.name]))
  for (const r of results) {
    console.log(`\n=== ${r.key}: ${r.ok ? 'OK' : 'FAILED'} (${r.items.length} items found)`)
    for (const e of r.errors) console.log(`  error: ${e}`)
    for (const w of r.warnings) console.log(`  note: ${w}`)
    for (const [label, rows] of [['NEW', plan.inserts], ['UPDATE', plan.updates], ['unchanged', plan.unchanged], ['reviewed', plan.reviewed]]) {
      for (const row of rows.filter((x) => x.source_key === r.key).sort((a, b) => b.score - a.score || a.starts_at.localeCompare(b.starts_at))) {
        const venue = row.matched_venue_id ? venueName.get(row.matched_venue_id) : `needs venue${row.venue_text ? ` ("${row.venue_text}")` : ''}`
        console.log(`  ${label.padEnd(6)} ${String(row.score).padStart(3)}  ${when(row).padEnd(19)}  ${row.status.padEnd(9)} ${row.event_type.padEnd(12)} ${row.title}  |  ${venue}  |  ${row.city ?? '?'}`)
      }
    }
    for (const lead of plan.leads.filter((l) => l.source_key === r.key)) console.log(`  LEAD   ${lead.business_name} (${lead.note})`)
  }
  console.log(`\nWould write: ${plan.inserts.length} new candidates, ${plan.updates.length} updates, ${plan.leads.length} vendor leads, ${plan.runs.length} source_runs rows. Skipped ${plan.skippedPast} past listings.`)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const url = process.env.SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const db = url && serviceRoleKey ? createDb({ url, serviceRoleKey }) : null
  if (!db && !args.dryRun) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (or use --dry-run).')

  let context = {}
  if (args.context) context = JSON.parse(readFileSync(args.context, 'utf8'))
  else if (db) context = await loadContext(db)
  else console.log('No database credentials and no --context: venue matching and dedupe against existing data are skipped.')

  const fetcher = createFetcher({ cacheFile: fileURLToPath(new URL('./.cache/http.json', import.meta.url)) })
  const results = await runSources({ sources: SOURCES, parsers: PARSERS, fetcher, only: args.only })
  fetcher.save()

  const regionCounties = process.env.REGION_COUNTIES ? process.env.REGION_COUNTIES.split(',').map((s) => s.trim()) : REGION_COUNTIES
  const plan = buildPlan(results, context, { regionCounties })
  print(results, plan, context.venues ?? [])

  if (args.dryRun) {
    console.log('DRY RUN: nothing was written.')
    return
  }
  const errors = await applyPlan(db, plan)
  for (const e of errors) console.error(`write failed: ${e}`)
  // Fail the job only if nothing at all worked, or writes were rejected.
  if (errors.length || (results.length && results.every((r) => !r.ok))) process.exitCode = 1
}

main().catch((err) => {
  console.error(err.message)
  process.exitCode = 1
})
