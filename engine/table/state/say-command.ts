// A message typed as a command, the way other tables have it: «/r 1d20+5 stealth» rolls, «/gr» for the game master alone,
// «/sr» for oneself, «/w Name text» goes to that one, «/em opens the door» says it of the character who writes. A word after «/» this table does not know is not sent: a whisper
// written by habit must not reach everybody. Pure.

import { damageFormula } from './rolls.ts';
import type { RollVis } from '../../../shared/protocol.ts';

/** Whom a private line may go to: `to` null for the game master, whose words here are always his, and the names he goes by. */
export interface Hearer { to: string | null; names: readonly string[] }

export type SayCommand =
  | { kind: 'say'; text: string }
  /** `vis` null: as the tray has it. */
  | { kind: 'roll'; formula: string; label: string; vis: RollVis | null }
  | { kind: 'whisper'; to: string | null; text: string }
  /** `text`: what stands after the command. */
  | { kind: 'bad'; why: 'command' | 'formula' | 'name' | 'empty' | 'deed'; text: string }
  /** Several go by the name written; `ways`: how to write each of them so that it is he alone. */
  | { kind: 'bad'; why: 'many'; text: string; ways: string[] }
  /** The name is of one and the brackets after it name another: whom of the two it is for is not known. */
  | { kind: 'bad'; why: 'other'; text: string; name: string; tag: string; ways: string[] };

const ROLLS: Readonly<Record<string, RollVis | null>> = {
  r: null, roll: null, р: null, бросок: null, pr: 'all', publicroll: 'all', gr: 'gm', gmr: 'gm', gmroll: 'gm', sr: 'me', selfroll: 'me',
};
const DEEDS: ReadonlySet<string> = new Set(['em', 'me', 'emote', 'действие', 'д']); // lang: as is
const WHISPERS: ReadonlySet<string> = new Set(['w', 'whisper', 'msg', 'лично', 'л']); // lang: as is

const plain = (s: string): string => s.normalize('NFC').toLowerCase().replace(/ё/g, 'е'); // lang: as is

/** The stroke of the command, also the wide one and those that only look like it; whatever signs slipped in after it; the word; the rest. */
const COMMAND = /^([/\\／∕⁄╱⧸])([^\p{L}\p{N}]*)(\p{L}+)([\s\S]*)$/u;
/** A command with a face, a mark or the hour of a copied line before it. Not a quote: so one tells another how it is written. */
const BURIED = /^(?:\[[^\]]*\][^:/]{0,40}:?\s*|[^\p{L}\p{N}"'`“”„«/\\／∕⁄╱⧸]+)[/\\／∕⁄╱⧸]+\s*(\p{L}+)(?=\s|$)([\s\S]*)$/u;

/** `self`: the character who writes; null: nobody's (the game master tells, one who watches), and a deed goes without a name before it. */
export function sayCommand(text: string, hearers: readonly Hearer[], self: string | null = null): SayCommand {
  // signs that are not seen come with a copied text
  const line = text.replace(/^[\s\p{Cf}]+/u, '').trimEnd();
  const m = COMMAND.exec(line);
  if (m === null) {
    const buried = BURIED.exec(line);
    return buried !== null && WHISPERS.has(buried[1]!.toLowerCase()) ? { kind: 'bad', why: 'command', text: buried[2]!.trim() } : { kind: 'say', text };
  }
  let word = m[3]!.toLowerCase();
  let after = m[4]!;
  const right = (m[1] === '/' || m[1] === '／') && m[2] === '';
  // «/r1d20», «/srd20»: the dice stand right after the word
  const die = /[dдк]$/.test(word) && /^\d/.test(after) ? word.slice(0, -1) : word; // lang: as is
  if (die !== word && Object.hasOwn(ROLLS, die)) {
    after = word.slice(-1) + after;
    word = die;
  }
  const rest = after.trim();
  const rolls = Object.hasOwn(ROLLS, word);
  const deed = DEEDS.has(word);
  // «/ w Anna secret», «//w Anna secret», «/w: secret»: a command with a slip in it is no message for everybody. Other words
  // after such a stroke are, and so are a path and «/r/name» of a link
  if (!right || !(after === '' || /^\s/.test(after) || (deed && /^['’,]/.test(after)) || (rolls && damageFormula(rest.replace(/\s+/g, ' ')) !== null))) {
    const slip = (rolls || deed || WHISPERS.has(word)) && !(word === 'r' && /^\/\p{L}/u.test(after));
    return slip ? { kind: 'bad', why: 'command', text: rest } : { kind: 'say', text };
  }
  if (rolls) {
    const about = rest.replace(/\s+/g, ' ');
    const formula = damageFormula(about);
    if (formula === null) return { kind: 'bad', why: 'formula', text: rest };
    return { kind: 'roll', formula, label: about.slice(formula.length).replace(/^[\s#]+/, '').trim() || formula, vis: ROLLS[word]! };
  }
  if (deed) {
    if (rest === '') return { kind: 'bad', why: 'deed', text: '' };
    // «/em's hand shakes»: no space before a sign that belongs to the name
    return { kind: 'say', text: self === null ? rest : /^['’,]/.test(rest) ? self + rest : `${self} ${rest}` };
  }
  if (!WHISPERS.has(word)) return { kind: 'bad', why: 'command', text: rest };
  // a name of several words comes bare or in quotes; the longest that fits is the one meant. The words are a secret, so of
  // several who go by it none is picked: «Wolf (Anna)» tells which
  const bare = rest.replace(/^@/, '');
  const quoted = /^["“«[]([^"”»\]]*)["”»\]][,:]?\s*([\s\S]*)$/.exec(bare);
  const cut = (s: string): string => s.replace(/^[\s,:]+/, '');
  const names = [...new Set(hearers.flatMap((h) => h.names.map(plain)))].filter((n) => n !== '').sort((a, b) => b.length - a.length);
  for (const name of names) {
    const said = quoted !== null ? (plain(quoted[1]!.trim()) === name ? quoted[2]! : null)
      : plain(bare.slice(0, name.length)) === name && /^(?:$|[\s,:(])/.test(bare.slice(name.length)) ? bare.slice(name.length) : null;
    if (said === null) continue;
    const fit = hearers.filter((h) => h.names.some((n) => plain(n) === name));
    const his = fit.find((h) => h.to === null) ?? (fit.length === 1 ? fit[0] : undefined);
    const which = /^\s*\(([^)]*)\)([\s\S]*)$/.exec(said);
    const tag = plain(which?.[1]!.trim() ?? '');
    // the player's own name first, as `ways` gives it: a character of another may be called the same
    const own = fit.filter((h) => h.to !== null && plain(h.to) === tag);
    const goesBy = (h: Hearer): boolean => h.names.some((n) => plain(n) === tag);
    const told = which === null ? [] : own.length > 0 ? own : fit.filter(goesBy);
    const as = quoted !== null ? quoted[1]!.trim() : bare.slice(0, name.length);
    // «Rin (Anna)», and Rin is of another: the writer takes one for the other, and the secret is for one of them. Other
    // words in brackets are a text
    if (told.length === 0 && tag !== '' && hearers.some(goesBy)) {
      const of = which![1]!.trim();
      return { kind: 'bad', why: 'other', text: rest, name: as, tag: of, ways: [...fit.map((h) => (h.to === null ? as : `${as} (${h.to})`)), of] };
    }
    const one = told.length === 1 ? { to: told[0]!.to, text: which![2]! } : his && { to: his.to, text: said };
    if (one === undefined) {
      return { kind: 'bad', why: 'many', text: rest, ways: fit.map((h) => `${as} (${h.to!})`) };
    }
    const words = cut(one.text).trim();
    return words === '' ? { kind: 'bad', why: 'empty', text: '' } : { kind: 'whisper', to: one.to, text: words };
  }
  return { kind: 'bad', why: 'name', text: rest };
}
