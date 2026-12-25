// Dice formulas: the text a player types or a sheet builds («2d20kh1+5»), parsed into terms, and the value of a
// formula for a given sequence of faces. Pure; the server draws the faces, the page stops its 3D dice on them.
//
// Grammar, case-insensitive, spaces allowed around the signs only:
//   formula := [sign] term (sign term)*      sign := '+' | '-' | '−' | '–'
//   term    := dice | integer
//   dice    := [count] ('d' | 'к' | 'д') (sides | '%') [('kh' | 'kl') [n]]
// Sides are those of a real die (DICE_SIDES); 'd%' is d100. kh/kl keep the n highest or lowest (1 when n is left out).

import { LIMITS } from './limits.ts';
import { t } from './i18n.ts';

export const DICE_SIDES = [4, 6, 8, 10, 12, 20, 100] as const;
export type DieSides = (typeof DICE_SIDES)[number];

export type Sign = 1 | -1;
export interface Keep { mode: 'high' | 'low'; n: number }
export interface DiceTerm { kind: 'dice'; sign: Sign; count: number; sides: DieSides; keep: Keep | null }
export interface ConstTerm { kind: 'const'; sign: Sign; value: number }
export type Term = DiceTerm | ConstTerm;
export interface Formula { terms: Term[] }

export type Parsed = { ok: true; formula: Formula } | { ok: false; msg: string };

/** One term of a rolled formula. `faces` in the order thrown; `kept[i]` whether faces[i] counts; `value` is unsigned. */
export type RollPart =
  | { kind: 'dice'; sign: Sign; sides: DieSides; faces: number[]; kept: boolean[]; keep: Keep | null; value: number }
  | { kind: 'const'; sign: Sign; value: number };
export interface RollResult { total: number; parts: RollPart[] }

const MINUS = new Set(['-', '−', '–']);
const isDigit = (ch: string | undefined) => ch !== undefined && ch >= '0' && ch <= '9';
const isSpace = (ch: string | undefined) => ch === ' ' || ch === '\t';
const isSides = (n: number): n is DieSides => (DICE_SIDES as readonly number[]).includes(n);

const fail = (msg: string): Parsed => ({ ok: false, msg });

export function parseFormula(src: string): Parsed {
  if (src.length > LIMITS.rollFormula) return fail(t`формула длиннее ${LIMITS.rollFormula} символов`);
  const s = src.toLowerCase();
  let i = 0;
  const skip = () => {
    while (isSpace(s[i])) i++;
  };
  const number = (): number | null => {
    const start = i;
    while (isDigit(s[i])) i++;
    return i > start ? Number(s.slice(start, i)) : null;
  };
  const terms: Term[] = [];
  let dice = 0;
  skip();
  if (i === s.length) return fail(t('пустая формула: например 2d6+3'));
  let sign: Sign = 1;
  if (s[i] === '+') i++;
  else if (MINUS.has(s[i])) {
    sign = -1;
    i++;
  }
  for (;;) {
    skip();
    const count = number();
    if (s[i] === 'd' || s[i] === 'к' || s[i] === 'д') { // lang: as is
      i++;
      let sides: number | null;
      if (s[i] === '%') {
        i++;
        sides = 100;
      } else sides = number();
      if (sides === null) return fail(t('после «d» нужно число граней: d4, d6, d8, d10, d12, d20 или d100'));
      if (!isSides(sides)) return fail(t`кубика d${sides} нет: бывают d4, d6, d8, d10, d12, d20 и d100`);
      const n = count ?? 1;
      if (n < 1) return fail(t('кубиков должно быть хотя бы 1'));
      let keep: Keep | null = null;
      if (s[i] === 'k') {
        const mode = s[i + 1] === 'h' ? 'high' : s[i + 1] === 'l' ? 'low' : null;
        if (mode === null) return fail(t('после «k» пишется kh (лучшие) или kl (худшие)'));
        i += 2;
        const kept = number() ?? 1;
        if (kept < 1 || kept > n) return fail(t`оставить можно от 1 до ${n} кубиков`);
        keep = { mode, n: kept };
      }
      dice += n;
      if (dice > LIMITS.rollDice) return fail(t`больше ${LIMITS.rollDice} кубиков за один бросок`);
      terms.push({ kind: 'dice', sign, count: n, sides, keep });
    } else if (count !== null) {
      if (count > LIMITS.rollConst) return fail(t`число больше ${LIMITS.rollConst}`);
      terms.push({ kind: 'const', sign, value: count });
    } else {
      return fail(i < s.length ? t`непонятный знак «${src[i]}»` : t('формула обрывается: после знака нужен кубик или число'));
    }
    if (terms.length > LIMITS.rollTerms) return fail(t`больше ${LIMITS.rollTerms} слагаемых`);
    skip();
    if (i === s.length) break;
    if (s[i] === '+') sign = 1;
    else if (MINUS.has(s[i])) sign = -1;
    else return fail(t`непонятный знак «${src[i]}»: слагаемые соединяются через + или −`);
    i++;
  }
  if (dice === 0) return fail(t('в формуле нет ни одного кубика'));
  return { ok: true, formula: { terms } };
}

/** The canonical text: lower case, no spaces, ASCII minus, the count of every die and of every keep written out. */
export function formatFormula(f: Formula): string {
  let out = '';
  f.terms.forEach((t, i) => {
    if (t.sign < 0) out += '-';
    else if (i > 0) out += '+';
    if (t.kind === 'const') out += String(t.value);
    else out += `${t.count}d${t.sides}${t.keep ? `${t.keep.mode === 'high' ? 'kh' : 'kl'}${t.keep.n}` : ''}`;
  });
  return out;
}

/** The sides of every die to throw, term by term, in the order `evaluate` takes the faces. */
export function diceOf(f: Formula): DieSides[] {
  const out: DieSides[] = [];
  for (const t of f.terms) if (t.kind === 'dice') for (let k = 0; k < t.count; k++) out.push(t.sides);
  return out;
}

/** Which faces count: all, or the n highest / lowest; of equal faces the earlier ones are kept. */
function keptOf(faces: number[], keep: Keep | null): boolean[] {
  if (!keep) return faces.map(() => true);
  const order = faces.map((_, i) => i).sort((a, b) => (keep.mode === 'high' ? faces[b] - faces[a] : faces[a] - faces[b]) || a - b);
  const kept = faces.map(() => false);
  for (const i of order.slice(0, keep.n)) kept[i] = true;
  return kept;
}

/** The value of `f` when its dice show `faces` (in the order of `diceOf`). A sequence that does not fit throws a RangeError. */
export function evaluate(f: Formula, faces: readonly number[]): RollResult {
  const sides = diceOf(f);
  if (faces.length !== sides.length) throw new RangeError(`${sides.length} dice, ${faces.length} faces`);
  faces.forEach((face, i) => {
    if (!Number.isInteger(face) || face < 1 || face > sides[i]) throw new RangeError(`face ${face} on a d${sides[i]}`);
  });
  let next = 0;
  let total = 0;
  const parts: RollPart[] = f.terms.map((t) => {
    if (t.kind === 'const') {
      total += t.sign * t.value;
      return { kind: 'const', sign: t.sign, value: t.value };
    }
    const mine = faces.slice(next, next + t.count);
    next += t.count;
    const kept = keptOf(mine, t.keep);
    const value = mine.reduce((sum, face, i) => (kept[i] ? sum + face : sum), 0);
    total += t.sign * value;
    return { kind: 'dice', sign: t.sign, sides: t.sides, faces: mine, kept, keep: t.keep ? { ...t.keep } : null, value };
  });
  return { total, parts };
}

/** Throws every die with `draw(sides)`, an integer in 1..sides, and evaluates. */
export function rollFormula(f: Formula, draw: (sides: DieSides) => number): RollResult {
  return evaluate(f, diceOf(f).map((s) => draw(s)));
}
