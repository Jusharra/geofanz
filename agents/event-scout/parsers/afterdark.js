// 559afterdark renders everything with JavaScript, and its data endpoint is
// under /api/, which its robots.txt disallows. So there is nothing this scout
// may read. Say so plainly instead of reporting "0 events" as success. If the
// site ever serves event links in its HTML, this is where parsing goes.
export function parse(body) {
  const links = new Set([...String(body).matchAll(/href="\/events\/([0-9a-f-]{8,})"/gi)].map((m) => m[1]))
  if (!links.size) {
    throw new Error('No events in the HTML: the page is rendered by JavaScript, and robots.txt disallows its /api/.')
  }
  return { items: [], warnings: [`${links.size} event links are now in the HTML; the parser needs to be written against them.`] }
}
