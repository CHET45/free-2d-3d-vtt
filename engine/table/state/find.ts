// The search field over a long list: what a typed text finds. A short list has none (`SEARCH_FROM`).

/** A list of this many rows gets a search field. */
export const SEARCH_FROM = 9;

const fold = (s: string): string => s.toLocaleLowerCase('ru').replace(/ё/g, 'е'); // lang: as is

/** Every word of `query` stands somewhere in `texts`, whatever the case, «ё» as «е»; an empty query finds everything. */
export function finds(query: string, texts: ReadonlyArray<string | null | undefined>): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const all = fold(texts.filter(Boolean).join('\n'));
  return words.every((w) => all.includes(w));
}
