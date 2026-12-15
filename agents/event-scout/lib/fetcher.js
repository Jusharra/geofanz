// The only way the scout touches the network. Enforces the fetch rules for
// every source: identifies itself, at most 1 request/second (slower if
// robots.txt asks), honors robots.txt, revalidates with ETag, times out at
// 20s, and refuses any host that isn't on the source's allowlist -- so a
// redirect can't walk it somewhere we never agreed to crawl.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseRobots, checkRobots } from './robots.js'

export const USER_AGENT = 'HotHandBuysEventScout/1.0 (contact via site)'
const AGENT_TOKEN = 'HotHandBuysEventScout'
const MAX_BYTES = 5 * 1024 * 1024
const MAX_REDIRECTS = 4

export class FetchRefused extends Error {}

export function createFetcher({
  cacheFile = null,
  minIntervalMs = 1000,
  timeoutMs = 20000,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
} = {}) {
  let cache = {}
  if (cacheFile) {
    try {
      cache = JSON.parse(readFileSync(cacheFile, 'utf8'))
    } catch {
      cache = {}
    }
  }
  const robots = new Map()
  let lastRequestAt = 0
  let chain = Promise.resolve()

  // One request at a time, spaced out, across all sources.
  function throttled(fn, intervalMs) {
    const run = chain.then(async () => {
      const wait = lastRequestAt + intervalMs - now()
      if (wait > 0) await sleep(wait)
      lastRequestAt = now()
      return fn()
    })
    chain = run.catch(() => {})
    return run
  }

  const rawGet = (url, headers, intervalMs) =>
    throttled(
      () =>
        fetchImpl(url, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/rss+xml,application/xml,text/calendar,*/*', ...headers },
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        }),
      intervalMs
    )

  async function robotsFor(origin) {
    if (!robots.has(origin)) {
      let result
      try {
        let res = await rawGet(`${origin}/robots.txt`, {}, minIntervalMs)
        if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
          res = await rawGet(new URL(res.headers.get('location'), origin).href, {}, minIntervalMs)
        }
        if (res.ok) result = { groups: parseRobots(await res.text()) }
        else if (res.status >= 500) result = { unavailable: `robots.txt returned ${res.status}` }
        else result = { groups: [] } // no robots.txt = no restrictions
      } catch (err) {
        result = { unavailable: `robots.txt unreachable: ${err.message}` }
      }
      robots.set(origin, result)
    }
    return robots.get(origin)
  }

  async function get(url, { allowedHosts }) {
    let current = new URL(url)
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (current.protocol !== 'https:' && current.protocol !== 'http:') throw new FetchRefused(`refused protocol: ${current.protocol}`)
      if (!allowedHosts.includes(current.hostname)) throw new FetchRefused(`host not on the allowlist: ${current.hostname}`)

      const rules = await robotsFor(current.origin)
      if (rules.unavailable) throw new FetchRefused(`${current.hostname}: ${rules.unavailable}`)
      const verdict = checkRobots(rules.groups, AGENT_TOKEN, current.pathname + current.search)
      if (!verdict.allowed) throw new FetchRefused(`robots.txt disallows ${current.href}`)
      const intervalMs = Math.max(minIntervalMs, (verdict.crawlDelay ?? 0) * 1000)

      const cached = cache[current.href]
      const headers = {}
      if (cached?.etag) headers['If-None-Match'] = cached.etag
      if (cached?.lastModified) headers['If-Modified-Since'] = cached.lastModified

      const res = await rawGet(current.href, headers, intervalMs)

      if (res.status === 304 && cached) return { url: current.href, status: 304, body: cached.body, notModified: true }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location'), current)
        continue
      }
      if (!res.ok) throw new Error(`${current.href} returned HTTP ${res.status}`)

      const body = await res.text()
      if (body.length > MAX_BYTES) throw new Error(`${current.href} is larger than ${MAX_BYTES} bytes`)
      const etag = res.headers.get('etag')
      const lastModified = res.headers.get('last-modified')
      if (etag || lastModified) cache[current.href] = { etag, lastModified, body }
      return { url: current.href, status: res.status, body, notModified: false }
    }
    throw new Error(`too many redirects from ${url}`)
  }

  function save() {
    if (!cacheFile) return
    mkdirSync(dirname(cacheFile), { recursive: true })
    writeFileSync(cacheFile, JSON.stringify(cache))
  }

  return { get, save }
}
