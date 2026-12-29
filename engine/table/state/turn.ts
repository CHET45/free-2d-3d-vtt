// What the round bar and the chips of lasting effects show, computed from the store. Pure: no DOM, no three.js.
// The fight is by rounds and every lasting thing near a figurine reads the same:
// «Название 2/3» (the round of its duration it is in, of how many) or «Название ∞», with its details on a press and
// «Снять» for whoever may take it off.

import { conditionName } from '../../../shared/conditions.ts';
import { lastingLabel, roundsLabel, roundsLeft, startRound } from '../../../shared/lasting.ts';
import type { Rounds } from '../../../shared/lasting.ts';
import { FIRST_ROUND, passTurn } from '../../../shared/turn.ts';
import type { Condition, Id } from '../../../shared/model.ts';
import type { TurnOp } from '../../../shared/protocol.ts';
import type { CharView, TokenView, TurnQueueView } from '../../../shared/view.ts';
import { isMine } from './can.ts';
import type { Me } from './mirror.ts';
import type { TableStore } from './store.ts';
import { t } from '../../../shared/i18n.ts';

/** «Раунд 3», «Р3» on a phone. */
export function roundLabel(round: number, short = false): string {
  return short ? t`Р${round}` : t`Раунд ${round}`;
}

/** What the order of turns says to this player: the turn is his figurine's, or the next one in the strip he sees will be. */
export interface TurnCall { now: Id | null; next: Id | null }

/**
 * Read from what this viewer was sent and nothing else, so it cannot tell of a figurine he does not see: one between him and
 * the figurine that goes leaves the words as they are. After the last of the list comes its first, in the next round.
 * One that has fallen still counts: whether the turn steps over it hangs on what other players know (shared/view.ts
 * `stepsOver`), and this page does not promise what it cannot tell.
 */
export function turnCall(queue: TurnQueueView | undefined, mine: (id: Id) => boolean): TurnCall {
  const i = queue?.at == null ? -1 : queue.list.findIndex((s) => s.token === queue.at);
  // the GM's helper is told that one goes whom he does not see: then it is not the one marked
  if (!queue || i < 0 || queue.unseen) return { now: null, next: null };
  if (mine(queue.list[i].token)) return { now: queue.list[i].token, next: null };
  const next = queue.list[(i + 1) % queue.list.length].token;
  return { now: null, next: mine(next) ? next : null };
}

/**
 * The buttons that move the fight: `press` hands `send` the op with the turn it was for, for another person may be there
 * first. A second press for the same turn is not sent; one for the turn that came since is, though the answer to the
 * first, which waits for the server's disk, is still on the way.
 */
export function turnPresses(store: Pick<TableStore, 'turn'>, send: (op: TurnOp) => Promise<void>): (kind: 'next' | 'back' | 'pass') => void {
  const sent = new Set<string>();
  return (kind) => {
    const turn = store.turn();
    const round = turn?.round ?? 1;
    const at = turn?.queue?.at ?? null;
    const key = `${kind} ${round} ${at}`;
    if (sent.has(key)) return;
    sent.add(key);
    void send(kind === 'next' ? { kind, round } : { kind, round, at, ...(kind === 'pass' && turn?.queue?.unseen ? { unseen: true as const } : {}) }).finally(() => sent.delete(key));
  };
}

/** What of the store tells whether a figurine lies: its hit points where the page has them, else the server's word. */
type FallSource = Pick<TableStore, 'token' | 'hpOf'>;

/** At zero hit points, as far as this page is told. */
export function fallenHere(s: FallSource, id: Id): boolean {
  const tok = s.token(id);
  if (!tok) return false;
  const hp = s.hpOf({ char: tok.char, token: id });
  return tok.down === true || (hp !== null && hp.hpMax > 0 && hp.hp <= 0);
}

/** A foe who lies there: the turn steps over him once everybody who sees him knows it. */
export function foeDown(s: FallSource & Pick<TableStore, 'charOf'>, id: Id): boolean {
  const c = s.charOf(id);
  return c !== undefined && c.kind !== 'pc' && c.owner === null && fallenHere(s, id);
}

/**
 * Whom the folded strip keeps: the one who goes and the next. For the GM, whose button stands beside it, that is the one his
 * press gives the turn to, by the step of the server itself (`passTurn`). For anybody else it is the first who is no foe
 * lying there, read from what the page shows anyway: so it tells nobody whether the turn will stop at a fallen one.
 */
export function turnPair(s: FallSource & Pick<TableStore, 'charOf' | 'me'>, queue: TurnQueueView): Id[] {
  const i = queue.at === null || queue.unseen ? -1 : queue.list.findIndex((x) => x.token === queue.at);
  if (i < 0) return [];
  const { at, list } = queue;
  if (s.me().role === 'gm') {
    const over = new Set(list.flatMap((x) => (x.over ? [x.token] : [])));
    const next = passTurn({ round: FIRST_ROUND, queue: { at, list: list.map(({ token, init }) => ({ token, init: init ?? null })) } }, (id) => over.has(id)).queue?.at ?? at!;
    return next === at ? [next] : [at!, next];
  }
  const after = [...queue.list.slice(i + 1), ...queue.list.slice(0, i)]
    .find((x) => (x.known !== undefined || s.charOf(x.token) !== undefined) && !foeDown(s, x.token));
  return after === undefined ? [queue.list[i].token] : [queue.list[i].token, after.token];
}

/**
 * The names of the one who goes and of the one after him, as a screen that only watches says them; '' for nobody. Read from
 * what it was sent alone, as the strip of a player is: one between them that it does not know leaves the words as they are.
 * A fallen foe is passed over when the server says so (`over` of `TurnQueueView`). One it will stop at, though the screen
 * sees him lie, is not named: that would tell the room that somebody at the table does not know of it.
 */
export function turnNames(s: FallSource & Pick<TableStore, 'charOf' | 'nameOf'>, queue: TurnQueueView | undefined): { now: string; next: string } {
  const i = queue?.at == null ? -1 : queue.list.findIndex((x) => x.token === queue.at);
  if (!queue || i < 0) return { now: '', next: '' };
  const name = (x: TurnQueueView['list'][number]): string => x.known?.name ?? s.nameOf(x.token);
  const after = [...queue.list.slice(i + 1), ...queue.list.slice(0, i)].find((x) => x.over !== true);
  return { now: name(queue.list[i]), next: after === undefined || foeDown(s, after.token) ? '' : name(after) };
}

/**
 * What stands on the faces of the order in place of a portrait: the first letter of the name; where others begin with the
 * same one, the first letter after it as well that none of them has there: «Гр» and «Го» for Гром and гоблин. A name the
 * others go on from («гоблин» beside «гоблин-шаман») keeps the one letter. No two names have the same: what is taken already
 * gives way to another letter of the name, to two of them, at last to a number. The order the names stand in changes nothing.
 */
export function faceLetters(names: readonly string[]): Map<string, string> {
  const plain = (name: string): string => name.trim().toLocaleLowerCase('ru');
  const words = [...new Set(names.map(plain))].sort().map((word) => ({ word, letters: [...word] }));
  const faces = new Map<string, string>();
  const taken = new Set<string>();
  for (const { word, letters } of words) {
    const first = letters[0]?.toLocaleUpperCase('ru') ?? '?';
    const rest = letters.map((x, at) => ({ x, at })).filter(({ x, at }) => at > 0 && /[\p{L}\p{N}]/u.test(x));
    const alike = words.filter((w) => w.word !== word && w.letters[0] === letters[0]);
    const own = alike.length === 0 ? [] : rest.filter(({ x, at }) => alike.every((w) => w.letters[at] !== x));
    const tries = function* (): Generator<string> {
      for (const { x } of own) yield first + x;
      yield first;
      for (const { x } of rest) yield first + x;
      for (const a of rest) for (const b of rest) if (b.at > a.at) yield first + a.x + b.x;
      for (let n = 2; ; n++) yield first + n;
    };
    for (const face of tries()) {
      if (taken.has(face)) continue;
      taken.add(face);
      faces.set(word, face);
      break;
    }
  }
  return new Map(names.map((name) => [name, faces.get(plain(name))!]));
}

/** One lasting thing on a figurine as its chip shows it. */
export interface LastingChip {
  /** 'e:<effect id>', 'c:<condition id>', 's:<state id>': unique on one figurine. */
  key: string;
  kind: 'effect' | 'condition' | 'state';
  /** The effect's, condition's or state's id. */
  id: string;
  name: string;
  /** What the chip shows before its span: the name, or «Молитва:» of an effect that counts its rounds. */
  short: string;
  /** «Название 2/3», «Название ∞», «Молитва: 3-й раунд». */
  label: string;
  /** «2/3», «∞», «3-й раунд». */
  span: string;
  /** The round of activity of an effect that counts them (1 in the round it began, never above the round now); else null. */
  active: number | null;
  /** What a counting effect reached so far, one line per stage (line N from its N-th round on); empty for any other. */
  stages: string[];
  rounds: Rounds;
  /** '#rrggbb' of its ability, or null for the chip's own colour. */
  color: string | null;
  /** Whom it came from, as this screen names it; null when it does not know. */
  from: string | null;
  /** The round of the table it began in; null when nobody knows (a state set by hand, an endless condition). */
  since: number | null;
  /** «ещё 2 р.», «последний раунд», «пока не снимут». */
  left: string;
  /** This screen may take it off: the GM; a player who owns the bearer's character, or the caster's for an effect. */
  canDrop: boolean;
  /** GM only: players do not see it. */
  hidden: boolean;
}

/** What the chips read of the store: kept narrow so a test needs no store. */
export interface ChipSource {
  me(): Me;
  token(id: Id): TokenView | undefined;
  charOf(tokenId: Id): CharView | undefined;
  turn(): { round: number } | null;
}

const UNNAMED = t('Эффект');
/** The source of an effect left by a cast this viewer never got (under the fog drawn by hand): the server sends `by` empty. */
export const UNKNOWN_SOURCE = t('неизвестный источник');

function tokenName(s: ChipSource, id: Id): string | null {
  const t = s.token(id);
  if (!t) return null;
  return t.label ?? s.charOf(id)?.name ?? null;
}

/** The conditions this screen holds of the figurine: a template's own on the token, a unique character's on its sheet. */
function conditionsOf(t: TokenView, c: CharView | undefined): Condition[] {
  if (t.vitals !== null) return t.conditions ?? [];
  if (c && (c.view === 'sheet' || c.view === 'gm')) return c.conditions ?? [];
  return [];
}

/** The chips of one figurine, in a fixed order: lasting effects, the states a cast set, then conditions. */
export function lastingChips(s: ChipSource, tokenId: Id): LastingChip[] {
  const tok = s.token(tokenId);
  if (!tok) return [];
  const me = s.me();
  const gm = me.role === 'gm';
  const c = s.charOf(tokenId);
  const mine = c !== undefined && isMine(me, c);
  const round = s.turn()?.round ?? 1;
  const out: LastingChip[] = [];
  for (const e of tok.effects ?? []) {
    const rounds: Rounds = e.ends === null ? null : { left: e.ends.left, of: e.ends.of };
    const name = e.name ?? UNNAMED;
    const caster = s.charOf(e.by);
    const since = e.round ?? startRound(round, rounds);
    const counts = e.count !== undefined && e.name !== null;
    const active = counts ? Math.max(1, round - (since ?? round) + 1) : null;
    const short = counts ? `${e.count}:` : name;
    const span = active !== null ? t`${active}-й раунд` : roundsLabel(rounds);
    out.push({
      key: `e:${e.id}`, kind: 'effect', id: e.id, name, short, label: active !== null ? `${short} ${span}` : lastingLabel(short, rounds), span, rounds, active,
      stages: active !== null ? (e.stages ?? []).slice(0, active) : [],
      color: e.color, from: e.by === '' ? UNKNOWN_SOURCE : tokenName(s, e.by), since, left: roundsLeft(rounds),
      canDrop: gm || mine || (caster !== undefined && isMine(me, caster)), hidden: e.hidden === true,
    });
  }
  for (const st of tok.states ?? []) {
    if (st.name === undefined) continue;
    out.push({
      key: `s:${st.id}`, kind: 'state', id: st.id, name: st.name, short: st.name, label: `${st.name} ∞`, span: '∞', rounds: null, active: null, stages: [],
      color: null, from: tokenName(s, tokenId), since: st.round ?? null, left: roundsLeft(null), canDrop: gm, hidden: false,
    });
  }
  for (const cond of conditionsOf(tok, c)) {
    const name = cond.n === null ? conditionName(cond.id) : `${conditionName(cond.id)} ${cond.n}`;
    out.push({
      key: `c:${cond.id}`, kind: 'condition', id: cond.id, name, short: name, label: lastingLabel(name, cond.rounds), span: roundsLabel(cond.rounds), active: null, stages: [],
      rounds: cond.rounds, color: null, from: null, since: startRound(round, cond.rounds), left: roundsLeft(cond.rounds),
      canDrop: gm || mine, hidden: false,
    });
  }
  return out;
}

/**
 * What a chip under a figurine writes after its name: «ещё 2 р.», «последний раунд», «∞», or «3-й раунд» of an effect that
 * counts its rounds. Never «1/2»: beside a name the round of the duration read as a half.
 */
export const chipTail = (chip: Pick<LastingChip, 'active' | 'rounds' | 'span' | 'left'>): string =>
  chip.active !== null ? chip.span : chip.rounds === null ? '∞' : chip.left;

/** The lines of a chip's details: what, from whom, since which round, what is left. */
export function chipDetails(chip: LastingChip): string[] {
  const kind = chip.kind === 'condition' ? t('Состояние') : t('Эффект');
  const lines = [`${kind}: ${chip.name}`];
  if (chip.from !== null) lines.push(t`От: ${chip.from}`);
  if (chip.since !== null) lines.push(t`С раунда ${chip.since}`);
  if (chip.active !== null) {
    lines.push(t`Активна: ${chip.span} · пока не прекратят`);
    chip.stages.forEach((text, i) => lines.push(`${i + 1}. ${text}`));
  } else lines.push(chip.rounds === null ? t('Длится: пока не снимут') : t`Идёт раунд ${chip.span} · ${chip.left}`);
  if (chip.hidden) lines.push(t('Игроки не видят'));
  return lines;
}

/** What of the figurines on the scene is in its last round, by figurine and chip: «Горит — Гоблин 2». */
export function lastRounds(s: ChipSource & { tokens(): readonly TokenView[] }): Map<string, string> {
  const out = new Map<string, string>();
  for (const tok of s.tokens()) {
    for (const chip of lastingChips(s, tok.id)) {
      if (chip.rounds !== null && chip.rounds.left <= 1) out.set(`${tok.id} ${chip.key}`, `${chip.name} — ${tokenName(s, tok.id) ?? ''}`);
    }
  }
  return out;
}

/** What of `last` the new round took off: the figurine is still here and the chip is not. */
export function runOut(s: ChipSource, last: ReadonlyMap<string, string>): string[] {
  return [...last].filter(([key]) => {
    const at = key.indexOf(' ');
    const id = key.slice(0, at);
    return s.token(id) !== undefined && !lastingChips(s, id).some((chip) => chip.key === key.slice(at + 1));
  }).map(([, text]) => text);
}
