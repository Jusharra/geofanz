// For sources whose pages have never been reachable (403/404), so there is no
// real HTML to write or test a parser against. If a fetch starts succeeding,
// this fails loudly rather than guessing at the markup.
export function parse() {
  throw new Error('This page is now reachable but has no parser yet. Save a copy as a fixture and write one.')
}
