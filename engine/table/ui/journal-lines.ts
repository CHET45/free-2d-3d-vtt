// The lines of the journal tab as the approved mockup draws them (#p-chat). Pure: a line of
// this viewer's journal becomes what the tab shows — which side, the author's name and colour, a roll's total
// large with its label, breakdown and visibility mark, a cast, a round or a service line in the middle. It never
// decides what the viewer may see: the server sent only that (server/journal.ts, `journalView`).

import type { RollPart } from '../../../shared/dice.ts';
import { DEFAULT_COLOR, isHexColor } from '../../../shared/figure.ts';
import { nameKey } from '../../../shared/ids.ts';
import { isMark } from '../../../shared/journal.ts';
import type { AssetId, Id } from '../../../shared/model.ts';
import type { GiftLine, JournalCast, JournalEntry, RollEvent } from '../../../shared/protocol.ts';
import { formatPast } from '../../../shared/units.ts';
import { isCriticalHit, rollName } from '../state/rolls.ts';
import { heard, t } from '../../../shared/i18n.ts';

/** The GM's colour in the journal: the mockup's accent (--acc). */
export const GM_COLOR = '#e0654f';
export const GM_NAME = t('Ведущий');

/** Colours for a player whose character this page does not know: soft tones of the mockup's authors. */
const PALETTE = ['#9db7f0', '#9fd0c0', '#e6b45a', '#c9a6e8', '#f0a38f', '#a8d08d', '#e8a3c6', '#8fd3e8'];

/** What stands before the figurines the GM's helper passed over. */
export const PASSED = '; пропущены невидимые игрокам: '; // lang: as is, the server's words

/** A service line in the page's language: the server writes who did it, then a phrase, or several with marks between them. */
export function serviceText(line: string, say: (text: string) => string = heard, unit = t('м')): string {
  // lines kept from before call every ability a technique
  line = line.replace(/ \(техникой\)$/, ' (способностью)'); // lang: as is
  // «Двор, 3,1 м»: the distance to a place stands beside a name, no phrase holds it
  const text = /[а-я]/.test(unit) ? line : line.replace(/(\d+)(?:,(\d+))? м(?![а-яё])/gi, (_, n: string, part?: string) => `${n}${part ? `.${part}` : ''} ${unit}`);
  const [, who, rest] = /^([^:«]{1,60}: )?(.*)$/s.exec(text)!;
  const name = who === undefined ? '' : `${say(who.slice(0, -2))}: `;
  // the GM's own file, never a word of this page («Таверна»); of figurines each may bear a name of the starter content
  const own = /^музыка — «(.*)»$/s.exec(rest); // lang: as is, the server's words
  if (own) return name + say('музыка — «\0»').replace('\0', () => own[1]); // lang: as is, the same
  const [step, passed] = rest.split(PASSED);
  if (passed !== undefined) return name + `${say(step)}; ${say('пропущены невидимые игрокам: \0').replace('\0', () => passed.split(', ').map(say).join(', '))}`; // lang: as is, the same
  const said = say(rest);
  if (said !== rest) return name + said;
  // «в бою: Рин» names nobody before its colon
  const whole = say(text);
  return whole !== text ? whole : name + rest.split(/(; | — )/).map(say).join('');
}

export interface LineCtx {
  /** This page's viewer. */
  role: 'gm' | 'player' | 'spectator';
  name: string;
  /** The character a player plays, as this page knows it (name and look colour); null when there is none or several. */
  authorOf(player: string): { name: string; color: string } | null;
  /** The look colour of a figurine's character; null when this page does not know it. */
  colorOfToken(token: Id): string | null;
  /** The look colour of a character; null when this page does not hold it. */
  colorOfChar(char: Id): string | null;
  /** The range of the ability of this name, feet, for a line kept from before that has no range of its own; null: none, or this page does not know it. */
  rangeOf(ability: string): number | null;
}

export type LineBody =
  /** `gift`: a thing a player gave, which the GM may send back. */
  | { type: 'text'; text: string; note: string | null; gift?: true }
  | { type: 'roll'; total: number; label: string; how: string; critical?: true }
  /** A picture or a text the GM showed: `asset`, `text` or both. */
  | { type: 'picture'; asset?: AssetId; title: string; text?: string; note: string | null }
  | { type: 'cast'; glyph: string; glyphColor: string; text: string; note: string | null };

export type LineView =
  /** A round of a fight: centred, small (the mockup's .msg.sys). */
  | { id: string; kind: 'sys'; text: string }
  /** The GM's service line: centred, small, italic (.msg.svc). */
  | { id: string; kind: 'svc'; text: string }
  /**
   * A message, a roll or a cast: on the right when it is the viewer's own, else on the left with the name. `named`: a roll
   * for a character, whose name stays on the GM's own line too (he has to see which NPC rolled). `reply`: a private line
   * of somebody else, and who gets the answer: a player's name, '' for the GM.
   */
  | { id: string; kind: 'msg'; mine: boolean; who: string; color: string; body: LineBody; named?: true; reply?: string };

const MINUS = '−';
const hex = (c: string | null | undefined): string | null => (c && isHexColor(c) ? c : null);

/** A colour for a name: the character's look colour when it is a hex colour, else one of the palette by the name's key. */
export function authorColor(name: string, look: string | null): string {
  const own = hex(look);
  if (own) return own;
  const key = nameKey(name);
  let h = 0;
  for (const ch of key) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return PALETTE[h % PALETTE.length] ?? DEFAULT_COLOR;
}

/** The breakdown of a roll, term by term: «d20 13 + 5», dropped faces in brackets, «· преимущество» for 2d20kh1. */
export function rollHow(parts: readonly RollPart[]): string {
  let out = '';
  let word = '';
  parts.forEach((p, i) => {
    if (i > 0) out += p.sign < 0 ? ` ${MINUS} ` : ' + ';
    else if (p.sign < 0) out += MINUS;
    if (p.kind === 'const') {
      out += String(p.value);
      return;
    }
    const n = p.faces.length;
    const faces = p.faces.map((f, k) => (p.kept[k] === false ? `(${f})` : String(f))).join(', ');
    out += `${n > 1 ? n : ''}d${p.sides} ${faces}`;
    if (p.keep && p.keep.n === 1 && n === 2 && p.sides === 20) word = p.keep.mode === 'high' ? t('преимущество') : t('помеха');
  });
  return word ? `${out} · ${word}` : out;
}

/** The visibility mark of a roll, in the words of the mockup's «Кто видит бросок»; null for «Все». */
export function visNote(r: Pick<RollEvent, 'vis' | 'role'>): string | null {
  if (r.vis === 'all') return null;
  if (r.vis === 'me') return t('только себе');
  return r.role === 'gm' ? t('скрыто от игроков') : t('только ведущему');
}

/** Whether a line by `by` in `role` is the viewer's own. */
function own(c: LineCtx, by: string, role: 'gm' | 'player'): boolean {
  if (role === 'gm') return c.role === 'gm';
  return c.role === 'player' && by !== '' && nameKey(by) === nameKey(c.name);
}

/** Who wrote or rolled: «Ведущий», the player's character, else the player's name. */
function author(c: LineCtx, by: string, role: 'gm' | 'player'): { who: string; color: string } {
  if (role === 'gm') return { who: GM_NAME, color: GM_COLOR };
  const ch = c.authorOf(by);
  return ch ? { who: ch.name, color: authorColor(by, ch.color) } : { who: by, color: authorColor(by, null) };
}

function castLine(id: string, cast: JournalCast, c: LineCtx): LineView {
  const mine = cast.by === '' ? c.role === 'gm' : own(c, cast.by, 'player');
  const names = (list: readonly { name: string }[]): string => list.map((x) => x.name).join(', ');
  let targets = names(cast.targets);
  const notes: string[] = [];
  const gm = cast.gm;
  if (gm) {
    if (gm.audience === 'gm' || gm.missed) notes.push(t('игроки не видят'));
    if (gm.missed) targets = names([...cast.targets, ...gm.unseen]);
    // nobody but those the players do not see: they are the targets, not «more» of them
    else if (gm.unseen.length > 0 && targets === '') {
      targets = names(gm.unseen);
      if (gm.audience !== 'gm') notes.push(t('игроки этих целей не видят'));
    } else if (gm.unseen.length > 0) notes.push(t`ещё цели, их игроки не видят: ${names(gm.unseen)}`);
    if (gm.also) notes.push(t`в области и невидимые игроку: ${names(gm.also)}`);
    if (gm.over !== null) notes.push(t`вне дальности на ${formatPast(gm.over, gm.range ?? c.rangeOf(cast.ability))}`);
  }
  return {
    id,
    kind: 'msg',
    mine,
    who: cast.caster.name,
    color: authorColor(cast.caster.name, c.colorOfToken(cast.caster.token)),
    body: {
      type: 'cast',
      glyph: cast.icon.glyph,
      glyphColor: hex(cast.icon.color) ?? DEFAULT_COLOR,
      text: targets ? `${cast.ability} → ${targets}` : cast.ability,
      note: notes.length > 0 ? notes.join(' · ') : null,
    },
  };
}

/** For whom a message is, when not for everyone. */
function sayNote(e: Extract<JournalEntry, { kind: 'say' }>, c: LineCtx): string | null {
  if (e.to === 'all') return null;
  if (e.names === undefined) return t('только ведущему');
  return c.role === 'gm' || own(c, e.by, e.role) ? t`лично: ${e.names.join(', ')}` : t('лично вам');
}

const giftText = ({ what, char, item, qty }: GiftLine): string => (what === 'got' ? t`${char} получает: ${item} × ${qty}` : t`${char} отдаёт: ${item} × ${qty}`);

/** What the tab shows of one line of this viewer's journal. */
export function lineView(e: JournalEntry, c: LineCtx): LineView {
  switch (e.kind) {
    case 'round':
      return { id: e.id, kind: 'sys', text: e.phase === 'start' ? t('Бой начался') : e.phase === 'stop' ? t('Бой окончен') : t`Раунд ${e.round}` };
    case 'service':
      return { id: e.id, kind: 'svc', text: serviceText(e.text) };
    case 'cast':
      return castLine(e.id, e.cast, c);
    case 'say': {
      if (isMark(e)) return { id: e.id, kind: 'sys', text: t('Сессия началась') };
      const mine = own(c, e.by, e.role);
      return {
        id: e.id,
        kind: 'msg',
        mine,
        ...author(c, e.by, e.role),
        body: { type: 'text', text: e.give ? giftText(e.give) : e.text, note: sayNote(e, c), ...(e.give?.back === undefined ? {} : { gift: true as const }) },
        // a player's line to a player is answered by the players alone; the GM only reads it
        ...(!e.give && (e.to === 'gm' || (e.to === 'player' && c.role === 'player')) && !mine && c.role !== 'spectator' ? { reply: e.by } : {}),
      };
    }
    case 'picture':
      return {
        id: e.id,
        kind: 'msg',
        mine: c.role === 'gm',
        ...author(c, '', 'gm'),
        body: { type: 'picture', ...(e.asset !== undefined ? { asset: e.asset } : {}), title: e.title, ...(e.text !== undefined ? { text: e.text } : {}),
          note: e.to ? t`видят: ${e.to.join(', ')}` : null },
      };
    case 'roll': {
      const r = e.roll;
      const note = visNote(r);
      const how = rollHow(r.parts);
      return {
        id: e.id,
        kind: 'msg',
        mine: own(c, r.by, r.role),
        // a roll for a character is signed by it (the server names it only to whom it may: a hidden NPC comes as null
        // and reads «Ведущий»); the guess from the player's one character is for a free roll
        ...(r.char ? { who: r.figure?.name ?? r.char.name, color: authorColor(r.char.name, c.colorOfChar(r.char.id)) } : author(c, r.by, r.role)),
        body: { type: 'roll', total: r.total, label: rollName(r) || r.formula, how: note ? `${how} · ${note}` : how,
          ...(isCriticalHit(r) ? { critical: true as const } : {}) },
        ...(r.char ? { named: true as const } : {}),
      };
    }
    default:
      // a line of a newer server, whose kind this page lacks: nothing to show (`isEmpty`)
      return { id: (e as { id: string }).id, kind: 'sys', text: '' };
  }
}

/** A line this page cannot read: the journal leaves it out. */
export const isEmpty = (l: LineView): boolean => l.kind === 'sys' && l.text === '';

/** What `authorsOf` reads of a character. */
export interface AuthorChar { name: string; owner: string | null; kind: 'pc' | 'npc'; look: { color: string } }

/**
 * Who signs a player's lines, from one pass over the characters this page holds: his one PC (name and look colour);
 * none when he has several PCs or only companions, and his own name signs them.
 */
export function authorsOf(chars: readonly AuthorChar[]): LineCtx['authorOf'] {
  const pcs = new Map<string, AuthorChar[]>();
  for (const c of chars) {
    if (c.kind !== 'pc' || c.owner === null) continue;
    const key = nameKey(c.owner);
    const list = pcs.get(key);
    if (list) list.push(c);
    else pcs.set(key, [c]);
  }
  const known = new Map<string, { name: string; color: string } | null>();
  for (const [key, list] of pcs) known.set(key, list.length === 1 && list[0] ? { name: list[0].name, color: list[0].look.color } : null);
  return (player) => known.get(nameKey(player)) ?? null;
}

export interface LineCache {
  /**
   * The lines of `entries`, oldest first. A line already finished under the same `authors` key is the same object as
   * before; `ctx` is built only when some line has to be made.
   */
  lines(entries: readonly JournalEntry[], authors: string, ctx: () => LineCtx): LineView[];
}

/** Finished lines kept by their id while the authors stay the same; lines that left the journal are forgotten. */
export function createLineCache(): LineCache {
  let key: string | null = null;
  let done = new Map<string, LineView>();
  return {
    lines(entries, authors, ctx) {
      if (authors !== key) {
        key = authors;
        done = new Map();
      }
      let c: LineCtx | null = null;
      const next = new Map<string, LineView>();
      const out = entries.map((e) => {
        let l = done.get(e.id);
        if (!l) {
          c ??= ctx();
          l = lineView(e, c);
        }
        next.set(e.id, l);
        return l;
      });
      done = next;
      return out;
    },
  };
}
