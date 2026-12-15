// The events index links to one page per event, but neither carries a date in
// the HTML (the calendar is filled in by script). Nothing dated to return --
// the CDFA source covers the fair's dates.
export function parse(body) {
  const pages = new Set([...String(body).matchAll(/href="https?:\/\/(?:www\.)?fresnofair\.com(\/events\/\d{4}\/[^"?#]+)"/gi)].map((m) => m[1]))
  return {
    items: [],
    warnings: [`${pages.size} event pages linked, none with a date in the HTML; fair dates come from CDFA.`],
  }
}
