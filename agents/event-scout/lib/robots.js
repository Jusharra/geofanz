// Minimal robots.txt handling (RFC 9309): pick our group (else "*"), longest
// matching rule wins, Allow beats Disallow on a tie, "*" and "$" wildcards.

export function parseRobots(text) {
  const groups = []
  let current = null
  let lastWasAgent = false
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/)
    if (!m) continue
    const key = m[1].toLowerCase()
    const value = m[2].trim()
    if (key === 'user-agent') {
      if (!lastWasAgent) {
        current = { agents: [], rules: [], crawlDelay: null }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
      continue
    }
    lastWasAgent = false
    if (!current) continue
    if ((key === 'allow' || key === 'disallow') && value) current.rules.push({ allow: key === 'allow', path: value })
    if (key === 'crawl-delay') {
      const n = Number(value)
      if (Number.isFinite(n) && n >= 0) current.crawlDelay = n
    }
  }
  return groups
}

function groupFor(groups, agentToken) {
  const token = agentToken.toLowerCase()
  const named = groups.filter((g) => g.agents.some((a) => a !== '*' && token.includes(a)))
  const chosen = named.length ? named : groups.filter((g) => g.agents.includes('*'))
  return {
    rules: chosen.flatMap((g) => g.rules),
    crawlDelay: chosen.map((g) => g.crawlDelay).find((d) => d != null) ?? null,
  }
}

function toRegExp(path) {
  const anchored = path.endsWith('$')
  const body = (anchored ? path.slice(0, -1) : path)
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${body}${anchored ? '$' : ''}`)
}

export function checkRobots(groups, agentToken, pathWithQuery) {
  const { rules, crawlDelay } = groupFor(groups, agentToken)
  let best = null
  for (const rule of rules) {
    if (!toRegExp(rule.path).test(pathWithQuery)) continue
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule
  }
  return { allowed: best ? best.allow : true, crawlDelay }
}
