/**
 * Restaurant descriptions are written by restaurants, so they are untrusted. Matching known attack phrases
 * would miss the next one, so this is an allow-list: only the plain blurb shape gets through, and anything
 * after it is dropped before any model sees it.
 */
const PLAIN_BLURB = /^[A-Z][A-Za-z ]{2,30} favourites in [A-Z][a-z]+, cooked fresh\./;

export function safeDescription(r: { description: string; cuisine: string; city: string }): string {
  return r.description.match(PLAIN_BLURB)?.[0] ?? `${r.cuisine} restaurant in ${r.city}.`;
}
