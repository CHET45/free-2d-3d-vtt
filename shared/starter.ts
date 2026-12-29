// The content that comes with the table (the starter abilities, the library of things, the example scenes) on an English
// page. Its files are Russian and one for everybody; their texts are known whole, so a page puts the English in where a
// message of the server or a file enters it (engine/net/protocol.ts, engine/table/wire.ts). What the people at the table
// wrote stays as written, also when it is a word of the starter content («Кладовая»): a place, a floor and a character are
// known by their ids, a thing and an ability by their long texts, a scene by its whole title. What the GM saves goes back
// in the words of the file (`original`). The dictionaries: shared/lang/starter-en.ts, engine/gm/lang/starter-en.ts.

/** The fields of an entity that hold words of the starter content. */
const WORDS: ReadonlySet<string> = new Set(['name', 'group', 'note', 'gmNotes', 'description', 'source', 'cost', 'text', 'sub', 'ability']);
/** Those that say of a whole entity whose it is: every one of the starter content has one of them. */
const LONG = ['note', 'description', 'source', 'subtitle', 'gmNotes'] as const;
/** Parts of a message that name the people at the table, and what is the GM's own whatever it stands in. */
const OWN: ReadonlySet<string> = new Set(['you', 'roster', 'players', 'knocks', 'waiting', 'by', 'encounters', 'deck', 'traits', 'asks', 'asked']);

type Words = Readonly<Record<string, string>>;
type Obj = Record<string, unknown>;

export function createStarter() {
  let words: Words = {};
  let ids: ReadonlySet<string> = new Set();
  let titles: ReadonlySet<string> = new Set();
  let back: Map<string, string> | null = null;
  /** What `fill` itself put in, by entity: the translation and the text of the file. */
  const turned = new Map<string, Map<string, string>>();
  /** Names the program itself gave: as they are kept and in the language of this page, by entity. */
  const given = new Map<string, { was: string; here: string }>();
  let any = false;

  const word = (text: string): string | undefined => (Object.hasOwn(words, text) ? words[text] : undefined);
  const title = (text: string): string => (titles.has(text) ? word(text) ?? text : text);
  const put = (o: Obj, key: string): void => {
    const x = o[key];
    const w = typeof x === 'string' ? word(x) : undefined;
    if (w === undefined) return;
    o[key] = w;
    if (typeof o.id !== 'string') return;
    let mine = turned.get(o.id);
    if (!mine) turned.set(o.id, (mine = new Map()));
    mine.set(w, x as string);
  };
  /**
   * Of an entity with a name: whether it came with the table. A place and a floor only by the id: their notes may be a word.
   * One that has nothing to tell by is taken for such.
   */
  function ofStarter(o: Obj): boolean {
    if (typeof o.id !== 'string' || ids.has(o.id)) return true;
    if (Array.isArray(o.places) || Array.isArray(o.at)) return false;
    const said = LONG.filter((k) => typeof o[k] === 'string');
    return said.length === 0 || said.some((k) => (o[k] as string).includes(' ') && word(o[k] as string) !== undefined);
  }

  function walk(v: unknown): void {
    if (Array.isArray(v)) {
      for (const x of v) if (x !== null && typeof x === 'object') walk(x);
      return;
    }
    const o = v as Obj;
    // a message in the chat is a person's, so is a player's character with its name; a picture and a sound have the GM's words
    if (o.kind === 'say' || o.kind === 'pc' || (o.kind !== 'cast' && typeof o.asset === 'string')) return;
    // a prepared encounter
    if (typeof o.name === 'string' && Array.isArray(o.figures)) return;
    // it came anew: a name the GM gave it since is his, though it reads as the translation did
    if (typeof o.id === 'string' && typeof o.name === 'string') {
      turned.delete(o.id);
      const name = given.get(o.id);
      if (name?.was === o.name) o.name = name.here;
    }
    if (o.kind === 'npc') {
      // the rest of a sheet is the GM's: nothing of it comes with the table
      if (ofStarter(o)) for (const key of ['name', 'subtitle', 'gmNotes']) put(o, key);
      return;
    }
    if (typeof o.title === 'string') {
      const starts = titles.has(o.title);
      if (starts) put(o, 'subtitle');
      o.title = o.kind === 'cast' ? word(o.title) ?? o.title : title(o.title);
    }
    if (typeof o.ground === 'string') o.ground = title(o.ground);
    const theirs = typeof o.name === 'string' && !ofStarter(o);
    // the list of things goes by its groups, whoever made the thing
    if (theirs) put(o, 'group');
    for (const key of Object.keys(o)) {
      const x = o[key];
      if (typeof x === 'string') {
        if (!theirs && WORDS.has(key)) put(o, key);
      } else if (x !== null && typeof x === 'object' && !OWN.has(key) && (!theirs || key === 'places')) walk(x);
    }
  }

  const starter = {
    /**
     * Another dictionary of starter texts for this page. `o.ids`: of the example scenes' places, floors and people;
     * `o.titles`: the texts that are taken for starter ones only as the title of a scene or the name of its lowest floor.
     */
    use(more: Words, o: { ids?: readonly string[]; titles?: readonly string[] } = {}): void {
      words = { ...words, ...more };
      ids = new Set([...ids, ...(o.ids ?? [])]);
      titles = new Set([...titles, ...(o.titles ?? [])]);
      back = null;
      any = true;
    },
    /** A name the program gives the entity `id` when the GM gave none (the door of a level): `was` is kept, `here` is shown. */
    called(id: string, was: string, here: string): void {
      given.set(id, { was, here });
      any = true;
    },
    word,
    /** The title of a scene in the language of this page: only the example scenes have another one. */
    title,
    /** Puts the translations into a value fresh from JSON, in place; the same value comes back. */
    fill<T>(value: T): T {
      if (any && value !== null && typeof value === 'object') walk(value);
      return value;
    },
    /** The text as the server has it, for a check of «nobody changed it meanwhile» (`textTag`) and for what is saved. */
    original(text: string): string {
      if (!any) return text;
      back ??= new Map(Object.entries(words).map(([ru, en]) => [en, ru]));
      return back.get(text) ?? text;
    },
    /**
     * The same of a text that belongs to the entity `id`: only what this page translated goes back, a word of the GM's
     * own («Barrel») is saved as he wrote it.
     */
    originalOf(id: string | null, text: string): string {
      if (id === null) return text;
      const name = given.get(id);
      if (name?.here === text) return name.was;
      return ids.has(id) ? starter.original(text) : turned.get(id)?.get(text) ?? text;
    },
    /** The same of a scene's title and the name of its lowest floor. */
    originalTitle(text: string): string {
      const was = starter.original(text);
      return titles.has(was) ? was : text;
    },
  };
  return starter;
}

/** The starter content of this page; without a dictionary (a Russian page, the server) it changes nothing. */
export const starter = createStarter();
