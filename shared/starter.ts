// The content that comes with the table (the starter abilities, the library of things, the example scenes) on an English
// page. Its files are Russian and one for everybody; their texts are known whole, so a page puts the English in where a
// message of the server or a file enters it (engine/net/protocol.ts, engine/table/wire.ts). A text the GM has changed is
// a text of theirs and stays as written. The dictionaries: shared/lang/starter-en.ts, engine/gm/lang/starter-en.ts.

/** The fields of an entity that hold words. */
const WORDS: ReadonlySet<string> = new Set([
  'name', 'title', 'subtitle', 'group', 'note', 'notes', 'gmNotes', 'description', 'source', 'cost', 'label', 'text', 'sub', 'ability', 'ground',
]);
/** Parts of a message that name the people at the table. */
const PEOPLE: ReadonlySet<string> = new Set(['you', 'roster', 'players', 'knocks', 'waiting', 'by']);

type Words = Readonly<Record<string, string>>;

export function createStarter() {
  let words: Words = {};
  let back: Map<string, string> | null = null;
  let any = false;

  const word = (text: string): string | undefined => (Object.hasOwn(words, text) ? words[text] : undefined);

  function walk(v: unknown): void {
    if (Array.isArray(v)) {
      for (const x of v) if (x !== null && typeof x === 'object') walk(x);
      return;
    }
    const o = v as Record<string, unknown>;
    // a message in the chat is a person's, and so is a player's character with its name
    if (o.kind === 'say' || o.kind === 'pc') return;
    for (const key of Object.keys(o)) {
      const x = o[key];
      if (typeof x === 'string') {
        if (WORDS.has(key)) o[key] = word(x) ?? x;
      } else if (x !== null && typeof x === 'object' && !PEOPLE.has(key)) walk(x);
    }
  }

  return {
    /** Another dictionary of starter texts for this page. */
    use(more: Words): void {
      words = { ...words, ...more };
      back = null;
      any = true;
    },
    word,
    /** Puts the translations into a value fresh from JSON, in place; the same value comes back. */
    fill<T>(value: T): T {
      if (any && value !== null && typeof value === 'object') walk(value);
      return value;
    },
    /** The text as the server has it, for a check of «nobody changed it meanwhile» (`textTag`). */
    original(text: string): string {
      if (!any) return text;
      back ??= new Map(Object.entries(words).map(([ru, en]) => [en, ru]));
      return back.get(text) ?? text;
    },
  };
}

/** The starter content of this page; without a dictionary (a Russian page, the server) it changes nothing. */
export const starter = createStarter();
