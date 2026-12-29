// The journal between the runs of the server: campaign/journal.json keeps the lines of the journal with every version of
// them (journal.ts `JournalRecord`), which pictures of the shelf are lines of this evening, and the GM's open requests for a
// roll (roll-asks.ts), and the ids of the newest changes that must not be done twice (`made`, answers.ts). A restart, and a move to another scene, which is one, starts from it; who gets which line is decided
// again by `journalView` when it is sent, so a viewer gets after it what he got before. The pictures stay in
// campaign/shown.json (shown.ts). Written at most once a second, as the other files of the campaign, and at once when the
// server stops. A file that does not read is set aside beside it and the GM is told, as of any file; the table starts
// with an empty journal. Never sent to a page, in no export of a character; the GM's archive of the campaign has it.

import path from 'node:path';
import { isPlainObject } from '../shared/checkers.ts';
import { MAX_CELLS } from '../shared/bar.ts';
import { nameKey } from '../shared/ids.ts';
import type { Issue, Result } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type { FileProblem, Notice, RollEvent } from '../shared/protocol.ts';
import { anyRollSaid, askWhat } from '../shared/validate/requests.ts';
import {
  at, entityId, exactly, FILE_KEYS, finish, flag, int, jsonObject, listOf, mapOf, nullable, oneOf, readObject, refuse, sparedList, tagged, text,
} from '../shared/validate/common.ts';
import type { Read, Shape } from '../shared/validate/common.ts';
import { SHEET_FILE } from '../shared/validate/character.ts';
import type { Item } from '../shared/model.ts';
import type { Actor } from '../shared/view.ts';
import { privateTo } from './journal.ts';
import type { JournalKept, JournalRecord } from './journal.ts';
import { MADE } from './answers.ts';
import type { Made } from './answers.ts';
import type { Answer, KeptAsk } from './roll-asks.ts';
import type { GiftMark, KeptGift, PanelCell } from './gifts.ts';
import type { StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';

export const JOURNAL_FILE = 'journal.json';

export interface JournalFile { lines: JournalRecord[]; evening: JournalKept['evening']; asks: KeptAsk[]; made: Made }

const EMPTY = (): JournalFile => ({ lines: [], evening: [], asks: [], made: [] });

// ── Reading ──────────────────────────────────────────────────────────────────

const lineId = text(64, { min: 1 });
const moment = int([0, Number.MAX_SAFE_INTEGER]);
const place = int([0, Number.MAX_SAFE_INTEGER]);
const name = text(LIMITS.playerName, { min: 1 });
/** A text the server wrote: generous, a cut would only lose a line. */
const said = (max: number): Read<string> => text(max, { multiline: true });

/** Who made a line; a player's key follows from his name. */
const role = oneOf('gm', 'player', 'spectator');
const actor: Read<Actor> = (v, p, out, got) => {
  if (!isPlainObject(v)) return refuse(out, p, 'type', 'ожидался объект { … }');
  const r = role(v.role, at(p, 'role'), out, got);
  if (r === undefined) return undefined;
  if (r !== 'player') return { role: r };
  const n = name(v.name, at(p, 'name'), out, {});
  return n === undefined ? undefined : { role: 'player', name: n, key: nameKey(n) };
};

/**
 * Checks what the rule of the journal and the page read of a payload the server made, and keeps the rest as it is: a
 * field a newer server adds is no fault of the file.
 */
function payload<T>(cap: number, shape: Partial<Shape<T>>): Read<T> {
  const whole = jsonObject(cap);
  return (v, p, out, got) => {
    const copy = whole(v, p, out, got);
    if (copy === undefined) return undefined;
    let failed = false;
    for (const [key, member] of Object.entries(shape) as Array<[string, { read: Read<unknown>; optional?: boolean }]>) {
      if (copy[key] === undefined) {
        if (member.optional) continue;
        refuse(out, at(p, key), 'missing', 'нет обязательного поля');
        failed = true;
      } else if (member.read(copy[key], at(p, key), out, copy) === undefined) failed = true;
    }
    return failed ? undefined : (copy as T);
  };
}

const rollEvent: Read<RollEvent> = payload<RollEvent>(16_000, {
  id: { read: lineId }, t0: { read: moment }, by: { read: text(LIMITS.playerName) }, role: { read: oneOf('gm', 'player') },
  label: { read: said(LIMITS.rollLabel * 4) }, said: { read: anyRollSaid, optional: true }, vis: { read: oneOf('all', 'gm', 'me') },
  char: { read: nullable(payload<{ id: string; name: string }>(1_000, { id: { read: lineId }, name: { read: said(400) } })) },
  figure: { read: payload<{ token: string; name: string }>(1_000, { token: { read: lineId }, name: { read: said(400) } }), optional: true },
  parts: { read: listOf(jsonObject(4_000), { max: LIMITS.rollTerms * 4 }) }, total: { read: int([-1e9, 1e9]) },
});

const figure = payload<{ token: string; name: string }>(1_000, { token: { read: lineId }, name: { read: said(400) } });
const castLine = payload<{ id: string; at: number; kind: 'cast'; cast: unknown }>(200_000, {
  id: { read: lineId }, at: { read: moment }, kind: { read: exactly('cast') },
  cast: { read: payload(200_000, { id: { read: lineId }, by: { read: text(LIMITS.playerName) }, ability: { read: said(400) }, caster: { read: figure }, targets: { read: listOf(figure, {}) } }) },
});

const head = { id: { read: lineId }, at: { read: moment } };
const ROLL: Shape<Extract<JournalRecord, { kind: 'roll' }>> = {
  kind: { read: exactly('roll') }, n: { read: place }, roller: { read: actor },
  knew: { read: listOf(text(64, { min: 1 }), { max: LIMITS.boundNames }), optional: true },
  saw: { read: listOf(text(64, { min: 1 }), { max: LIMITS.boundNames }), optional: true },
  dealt: { read: int([1, 1e6]), optional: true },
  alias: { read: mapOf((k) => k.length > 0 && k.length <= 64, said(400), LIMITS.boundNames, 'строка журнала'), optional: true },
  entry: { read: (v, p, out) => readObject(v, p, out, { ...head, kind: { read: exactly('roll') }, roll: { read: rollEvent } }, 'file') },
};
const CAST: Shape<Extract<JournalRecord, { kind: 'cast' }>> = {
  kind: { read: exactly('cast') }, n: { read: place },
  gm: { read: castLine }, players: { read: nullable(castLine) },
  own: { read: mapOf((k) => k.length > 0 && k.length <= 64, castLine, LIMITS.sockets, 'строка журнала'), optional: true },
} as unknown as Shape<Extract<JournalRecord, { kind: 'cast' }>>;
const ROUND: Shape<Extract<JournalRecord, { kind: 'round' }>> = {
  kind: { read: exactly('round') }, n: { read: place },
  entry: { read: (v, p, out) => readObject(v, p, out, { ...head, kind: { read: exactly('round') }, phase: { read: oneOf('start', 'round', 'stop') }, round: { read: int([0, 1e6]) } }, 'file') },
};
/** What a player gave. One that does not read costs the line its button, not the line. */
const GIFT: Shape<KeptGift> = {
  from: { read: entityId }, to: { read: entityId }, names: { read: payload(1_000, { from: { read: said(400) }, to: { read: said(400) } }) },
  qty: { read: int([1, LIMITS.qty[1]]) }, item: { read: (v, p, out) => readObject(v, p, out, SHEET_FILE.shapes.items as Shape<Item>, 'file') },
  at: { read: place }, got: { read: entityId }, gmRead: { read: flag },
  cells: { read: listOf((v, p, out) => readObject<PanelCell>(v, p, out, { at: { read: int([0, MAX_CELLS]) }, kind: { read: oneOf('item', 'attack') } }, 'file'), { max: MAX_CELLS }), optional: true },
};
const mark: Read<GiftMark | null> = (v, p) => readObject<GiftMark>(v, p, [], { held: { read: int([0, LIMITS.qty[1]]) }, had: { read: int([0, LIMITS.qty[1]]) } }, 'file') ?? null;
const gift: Read<KeptGift | null> = (v, p) => readObject(v, p, [], GIFT, 'file') ?? null;
const SAY: Shape<Extract<JournalRecord, { kind: 'say' }>> = {
  kind: { read: exactly('say') }, n: { read: place }, sender: { read: actor },
  gift: { read: gift, optional: true }, back: { read: moment, optional: true }, sends: { read: mark, optional: true },
  entry: {
    read: (v, p, out) => readObject(v, p, out, {
      ...head, kind: { read: exactly('say') }, by: { read: text(LIMITS.playerName) }, role: { read: oneOf('gm', 'player') },
      to: { read: oneOf('all', 'gm', 'player') }, text: { read: said(LIMITS.sayText * 2) },
      names: { read: listOf(name, { min: 1, max: LIMITS.sockets }), optional: true },
      mark: { read: exactly('session'), optional: true },
      give: { read: payload(4_000, { what: { read: oneOf('got', 'gone') }, char: { read: said(400) }, item: { read: said(400) }, qty: { read: int([1, LIMITS.qty[1]]) } }), optional: true },
    }, 'file'),
  },
};
const SERVICE: Shape<Extract<JournalRecord, { kind: 'service' }>> = {
  kind: { read: exactly('service') }, n: { read: place },
  entry: {
    read: (v, p, out) => readObject(v, p, out, {
      ...head, kind: { read: exactly('service') }, what: { read: oneOf('mark', 'ruler', 'move', 'vitals', 'appear', 'state', 'turn') }, text: { read: said(LIMITS.serviceText) },
    }, 'file'),
  },
};
// the pictures are lines of the shelf (shown.json), never of this file
const lines = tagged<JournalRecord>('kind', { roll: ROLL, cast: CAST, round: ROUND, say: SAY, service: SERVICE }, 'file');
const record: Read<JournalRecord> = (v, p, out, got) => {
  const r = lines(v, p, out, got);
  if (r?.kind === 'say' && !r.gift) delete r.gift;
  if (r?.kind === 'say' && !r.sends) delete r.sends;
  return r;
};

const ANSWER: Shape<Answer> = { name: { read: name }, rollId: { read: nullable(lineId) }, shown: { read: nullable(rollEvent) }, token: { read: lineId, optional: true }, char: { read: lineId, optional: true } };
const ASK: Shape<KeptAsk> = {
  id: { read: lineId }, what: { read: askWhat }, note: { read: text(LIMITS.rollAskNote) }, vis: { read: oneOf('all', 'gm') }, line: { read: lineId, optional: true },
  answers: { read: listOf((v, p, out) => readObject(v, p, out, ANSWER, 'file'), { min: 1, max: LIMITS.sockets }) },
};

const FILE: Shape<JournalFile> = {
  lines: { read: sparedList(record, 'строка журнала пропущена'), fallback: () => [] },
  evening: { read: sparedList((v, p, out) => readObject(v, p, out, { id: { read: lineId }, n: { read: place } }, 'file'), 'картинка вечера пропущена'), fallback: () => [] },
  asks: { read: sparedList((v, p, out) => readObject(v, p, out, ASK, 'file'), 'просьба о броске пропущена'), fallback: () => [] },
  made: { read: listOf(said(300), { max: MADE }), fallback: () => [] },
};

export function parseJournalFile(raw: unknown): Result<JournalFile> {
  const out: Issue[] = [];
  return finish(readObject(raw, '', out, FILE, 'file', FILE_KEYS), out);
}

// ── Without what is private to others ────────────────────────────────────────

/**
 * The journal as another table may have it (campaign-restore.ts): a line private to a name stays only when `guarded`
 * says that table knows whose the name is; of a cast in the fog only the caster's own version goes, and of a roll the names of
 * those who read its character's or its figurine's. `left`: how many.
 */
export function withoutPrivate(f: JournalFile, guarded: (key: string) => boolean): { file: JournalFile; left: number } {
  let left = 0;
  /** A roll shown to all is private to nobody: who read the names in it goes, not the line. */
  const known = (l: JournalRecord): JournalRecord => {
    if (l.kind !== 'roll') return l;
    const { knew = [], saw = [], alias = {}, ...rest } = l;
    const kept = { knew: knew.filter(guarded), saw: saw.filter(guarded), alias: Object.fromEntries(Object.entries(alias).filter(([k]) => guarded(k))) };
    return {
      ...rest, ...(kept.knew.length > 0 ? { knew: kept.knew } : {}), ...(kept.saw.length > 0 ? { saw: kept.saw } : {}),
      ...(Object.keys(kept.alias).length > 0 ? { alias: kept.alias } : {}),
    };
  };
  const lines = f.lines.map(known).flatMap((l): JournalRecord[] => {
    if (privateTo(l).every(guarded)) return [l];
    left++;
    if (l.kind !== 'cast') return [];
    const { own = {}, ...rest } = l;
    const kept = Object.entries(own).filter(([key]) => guarded(key));
    return [kept.length > 0 ? { ...rest, own: Object.fromEntries(kept) } : rest];
  });
  const asks = f.asks.filter((a) => a.answers.every((x) => guarded(nameKey(x.name))));
  return { file: { ...f, lines, asks }, left: left + f.asks.length - asks.length };
}

// ── Writing ──────────────────────────────────────────────────────────────────

const bytesOf = (s: string) => Buffer.byteLength(s, 'utf8');

/** One line of the journal on one line of the file: a long evening stays easy to read and to compare. */
export function printJournalFile(f: JournalFile): string {
  const lines = f.lines.map((l) => `\n    ${JSON.stringify(l)}`).join(',');
  return `{\n  "v": 1,\n  "evening": ${JSON.stringify(f.evening)},\n  "asks": ${JSON.stringify(f.asks)},\n  "made": ${JSON.stringify(f.made)},\n  "lines": [${lines}${f.lines.length > 0 ? '\n  ' : ''}]\n}\n`;
}

/**
 * The file as it fits its cap (`LIMITS.fileBytes.journal`): the oldest lines go first. The journal in memory keeps them;
 * a file over the cap would not be read at the next start. `cut`: how many lines were left out.
 */
export function fitJournalFile(f: JournalFile, max: number): { file: JournalFile; cut: number; printed: string } {
  const whole = printJournalFile(f);
  let size = bytesOf(whole);
  if (size <= max) return { file: f, cut: 0, printed: whole };
  let cut = 0;
  while (cut < f.lines.length && size > max) size -= bytesOf(`\n    ${JSON.stringify(f.lines[cut++])},`);
  const rest = { ...f, lines: f.lines.slice(cut) };
  // the requests and the evening's pictures are bounded far below the cap; a cap set lower still loses them too
  const file = bytesOf(printJournalFile(rest)) <= max ? rest : { ...rest, evening: [], asks: [], made: [] };
  return { file, cut, printed: printJournalFile(file) };
}

export interface JournalStore {
  /** What the last run left. */
  journal(): JournalKept;
  asks(): KeptAsk[];
  keepJournal(k: JournalKept): void;
  keepAsks(list: KeptAsk[]): void;
  made(): Made;
  keepMade(list: Made): void;
  problems(): FileProblem[];
  onProblems(fn: () => void): void;
  flush(): Promise<void>;
  /** Writes what is waiting; false: the file takes no write now. */
  written(): Promise<boolean>;
  flushSync(): void;
}

export async function openJournalStore(env: StoreEnv, onNotice: (n: Notice) => void, max: number = LIMITS.fileBytes.journal): Promise<JournalStore> {
  let told = false;
  // fitted as it is written, once a second at most, not with every line of a busy fight
  const print = (f: JournalFile): string => {
    const { cut, printed } = fitJournalFile(f, max);
    if (cut > 0 && !told) env.log(`Журнал не помещается в ${JOURNAL_FILE}: старые строки в файл не попадут (${cut})`);
    told ||= cut > 0;
    return printed;
  };
  const { file } = await openOwned<JournalFile>({
    file: path.join(env.campaignDir, JOURNAL_FILE), maxBytes: max, collection: 'settings', id: 'journal', backups: false,
    parse: parseJournalFile, print, empty: EMPTY, minGapMs: 1_000,
  }, env, onNotice);
  const first = file.get();
  const put = (p: Partial<JournalFile>): void => void file.set({ ...file.get(), ...p });
  return {
    journal: () => ({ lines: [...first.lines], evening: [...first.evening] }),
    asks: () => [...first.asks],
    keepJournal: (k) => put({ lines: k.lines, evening: k.evening }),
    keepAsks: (asks) => put({ asks }),
    made: () => [...first.made],
    keepMade: (made) => put({ made }),
    problems: () => file.problems(),
    onProblems: (fn) => file.onProblems(fn),
    flush: () => file.flush(),
    async written() {
      // a file that failed a moment ago would only hold the table up
      if (file.stuck() !== null) return false;
      await file.flush();
      return file.stuck() === null;
    },
    flushSync: () => file.flushSync(),
  };
}
