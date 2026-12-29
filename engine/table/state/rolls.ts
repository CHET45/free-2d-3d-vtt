// Rolls of the page as arithmetic: what a row of the sheet, an attack or a cell of the bottom panel
// rolls, how the keys of a click change it (spec «Броски из листа»: Shift advantage, Ctrl disadvantage, Alt only the
// GM, Alt+Shift only me), the request it becomes, the choices of «Кто видит бросок» and the label shown over the bottom
// panel when a roll lands. Pure: the numbers are the server's (`calc` of the sheet view); the server draws the faces.

import { parseFormula } from '../../../shared/dice.ts';
import { t } from '../../../shared/i18n.ts';
import { LIMITS } from '../../../shared/limits.ts';
import { isSkill, rowLabel, STAT_OF } from '../../../shared/sheet.ts';
import type { AbilityRoll, Attack, BarCell, CustomSkill, Id, Item } from '../../../shared/model.ts';
import type { AskWhat, JournalEntry, RollEvent, RollFrom, RollRequest, RollSaid, RollVis } from '../../../shared/protocol.ts';
import type { SheetCalc } from '../../../shared/sheet-calc.ts';
import { starter } from '../../../shared/starter.ts';
import { ENERGY_WORDS, SPELL_WORDS, type MagicWords } from './magic.ts';

export { rowLabel, STAT_OF };

export type Adv = 'adv' | 'dis' | null;
/** The keys held at a click or a key press. */
export interface RollMods { shift: boolean; ctrl: boolean; alt: boolean }

/**
 * What to roll: a d20 with a modifier (advantage and disadvantage apply), or a formula as it stands. `char`: the
 * character it is for; null for a free roll. `token`: which of its figurines, when the place that rolls knows.
 */
export type RollSpec =
  | { kind: 'd20'; mod: number; label: string; said?: RollSaid; from: RollFrom; char: Id | null; token?: Id }
  | { kind: 'formula'; formula: string; label: string; said?: RollSaid; from: RollFrom; char: Id | null; token?: Id };

/** What a roll reads of a sheet view (CharSheet or CharGm). */
export interface RollChar {
  id: Id;
  /** What a card may add to its damage. */
  level?: number;
  ceAbility?: number | null;
  /** The figurine the sheet is open for. */
  token?: Id;
  calc: Pick<SheetCalc, 'mods' | 'saves' | 'skills' | 'custom' | 'initiative' | 'ceAttack' | 'hits'> & Partial<Pick<SheetCalc, 'prof'>>;
  customSkills: ReadonlyArray<Pick<CustomSkill, 'id' | 'name'>>;
  attacks: ReadonlyArray<Pick<Attack, 'id' | 'name' | 'damage'>>;
  /** The scores and the items the viewer reads: an item's attack is rolled off them (the table of attacks has no row for it). */
  stats?: readonly number[];
  records?: { inventory: { items: ReadonlyArray<Pick<Item, 'id' | 'name' | 'attack'>> } };
}

const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `-${-n}` : '');

/** A d20 with modifier `mod`: «1d20+5»; with advantage «2d20kh1+5», with disadvantage «2d20kl1+5». */
export function d20(mod: number, adv: Adv): string {
  const dice = adv === 'adv' ? '2d20kh1' : adv === 'dis' ? '2d20kl1' : '1d20';
  return `${dice}${signed(Math.trunc(mod))}`;
}

/**
 * The formula of a damage as typed: the whole text when it parses, else the longest run of its first words that does
 * («1d8+3 руб.» → «1d8+3»); null when no start of it is a formula.
 */
export function damageFormula(text: string): string | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  for (let k = words.length; k > 0; k--) {
    const f = words.slice(0, k).join(' ');
    if (parseFormula(f).ok) return f;
  }
  return null;
}

/** The keys of a click: Shift advantage unless Alt is held, Ctrl disadvantage; Alt only the GM, Alt+Shift only me. */
export function modsRule(m: RollMods): { adv: Adv; vis: RollVis | null } {
  const adv: Adv = m.shift && !m.alt ? 'adv' : m.ctrl ? 'dis' : null;
  const vis: RollVis | null = m.alt ? (m.shift ? 'me' : 'gm') : null;
  return { adv, vis };
}

/** For whom a roll of a sheet is. */
const whose = (c: RollChar): { char: Id; token?: Id } => ({ char: c.id, ...(c.token === undefined ? {} : { token: c.token }) });
const d20Spec = (c: RollChar, mod: number, label: string, from: RollFrom): RollSpec => ({ kind: 'd20', mod, label, from, ...whose(c) });

/** A row of the sheet by its roll ref (`stat.N`, `save.N`, `skill.<id>`, `custom.<id>`, `init`, `ce`); null for none. */
export function sheetRoll(c: RollChar, ref: string, magic: MagicWords): RollSpec | null {
  const k = c.calc;
  if (ref === 'init') return d20Spec(c, k.initiative.value, rowLabel(ref), { kind: 'init', ref: '' });
  if (ref === 'ce') return { ...d20Spec(c, k.ceAttack.value, magic.attack, { kind: 'attack', ref: 'ce' }), said: { kind: 'magic', energy: magic.energy } };
  const stat = /^(stat|save)\.([0-5])$/.exec(ref);
  if (stat) {
    const i = Number(stat[2]);
    if (stat[1] === 'stat') {
      const mod = k.mods[i];
      return mod === undefined ? null : d20Spec(c, mod, rowLabel(ref), { kind: 'ability', ref: String(i) });
    }
    const save = k.saves[i];
    return save ? d20Spec(c, save.value, rowLabel(ref), { kind: 'save', ref: String(i) }) : null;
  }
  if (ref.startsWith('skill.')) {
    const id = ref.slice(6);
    const num = isSkill(id) ? k.skills[id] : undefined;
    const label = rowLabel(ref);
    return num && label ? d20Spec(c, num.value, label, { kind: 'skill', ref: id }) : null;
  }
  if (ref.startsWith('custom.')) {
    const id = ref.slice(7);
    const num = k.custom[id];
    const skill = c.customSkills.find((s) => s.id === id);
    return num && skill ? d20Spec(c, num.value, skill.name, { kind: 'skill', ref }) : null;
  }
  return null;
}

/** `RollFrom.ref` of a free d20 that is a death save: the table counts nothing, the word alone travels by it. */
export const DEATH_REF = 'death';
export const deathSaveRoll = (char: Id, token?: Id): RollSpec => ({ kind: 'd20', mod: 0, label: t('Спасбросок от смерти'), from: { kind: 'free', ref: DEATH_REF }, char, ...(token === undefined ? {} : { token }) });

const PARTS = { hit: t('попадание'), far: t('попадание, дальняя дистанция'), damage: t('урон'), heal: t('лечение') } as const;
/** An ability and a thing that came with the table have their names in the reader's language too. */
const content = (name: string): string => starter.word(name) ?? name;

/** The name of a roll that is said in parts, in the words of this page. */
function saidName(s: RollSaid): string {
  switch (s.kind) {
    case 'cast': return `${content(s.of)}: ${PARTS[s.part]}`;
    case 'damage': return s.crit ? t`${s.of}, критический урон` : t`${s.of}, урон`;
    case 'magic': return (s.energy ? ENERGY_WORDS : SPELL_WORDS).attack;
    case 'make': return t`${s.of === undefined ? t('Созидание') : content(s.of)} «${content(s.thing)}»: Интеллект, Сл ${s.dc}`;
  }
}

/**
 * What a roll is called on this page. A row every sheet has is named by where it was rolled (`from`), an attack, an
 * ability and a making by their parts (`said`), in the language of the reader: `label` travels as the words of the page
 * that rolled, and is all a free text has. '' for a roll without a name.
 */
export function rollName(e: Pick<RollEvent, 'label' | 'from' | 'said'>): string {
  if (e.said) return saidName(e.said);
  const { kind, ref } = e.from ?? { kind: 'free', ref: '' };
  if (kind === 'free' && ref === DEATH_REF) return t('Спасбросок от смерти');
  const row = kind === 'init' ? 'init' : kind === 'ability' ? `stat.${ref}` : kind === 'save' ? `save.${ref}` : kind === 'skill' ? `skill.${ref}` : '';
  return (e.label && rowLabel(row)) || e.label;
}

/** What a request of the GM asks for, as the card of the player and the list of the GM name it. */
export const askLabel = (what: AskWhat): string => (what.kind === 'row' ? rowLabel(what.row) : what.formula);

/** The answer to a request of the GM: by the character's own row; without a character a bare d20, or the formula. */
export function askRoll(c: RollChar | null, what: AskWhat, magic: MagicWords): RollSpec {
  const label = askLabel(what);
  if (what.kind === 'formula') return { kind: 'formula', formula: what.formula, label, from: { kind: 'free', ref: '' }, char: c?.id ?? null };
  return (c ? sheetRoll(c, what.row, magic) : null) ?? { kind: 'd20', mod: 0, label, from: { kind: 'free', ref: '' }, char: c?.id ?? null };
}

/** An attack of the table: its hit (a d20) or its damage (its formula), two separate rolls; null for none. */
export function attackRoll(c: RollChar, id: Id, part: 'hit' | 'damage'): RollSpec | null {
  const a = c.attacks.find((x) => x.id === id);
  if (!a) return itemAttackRoll(c, id, part);
  if (part === 'hit') {
    const hit = c.calc.hits[id];
    return hit ? d20Spec(c, hit.value, a.name, { kind: 'attack', ref: id }) : null;
  }
  const formula = damageFormula(a.damage);
  return formula ? { kind: 'formula', formula, label: t`${a.name}, урон`, said: { kind: 'damage', of: a.name }, from: { kind: 'damage', ref: id }, ...whose(c) } : null;
}

/**
 * The attack of the item `id` (an attack cell may name an item, spec «Атака (из листа или предмета)»): its hit is counted
 * with the sheet's own (sheet-calc.ts), bonuses to every hit among them, its damage is its formula; null for an item without an attack.
 */
function itemAttackRoll(c: RollChar, id: Id, part: 'hit' | 'damage'): RollSpec | null {
  const item = c.records?.inventory.items.find((x) => x.id === id);
  const at = item?.attack;
  if (!item || !at) return null;
  const ref = `item.${id}`;
  if (part === 'hit') {
    const hit = c.calc.hits[ref];
    return hit ? d20Spec(c, hit.value, item.name, { kind: 'attack', ref }) : null;
  }
  const formula = damageFormula(at.damage);
  return formula ? { kind: 'formula', formula, label: t`${item.name}, урон`, said: { kind: 'damage', of: item.name }, from: { kind: 'damage', ref }, ...whose(c) } : null;
}

/**
 * A cell of the bottom panel (state/cells.ts): a roll cell rolls its row of the sheet, a formula cell its dice, an attack cell
 * its hit; a technique, an item or a feature rolls nothing.
 */
export function cellRoll(c: RollChar, cell: BarCell, magic: MagicWords): RollSpec | null {
  switch (cell.kind) {
    case 'roll':
      return sheetRoll(c, cell.roll, magic);
    case 'formula':
      return { kind: 'formula', formula: cell.formula, label: cell.label || cell.formula, from: { kind: 'free', ref: '' }, ...whose(c) };
    case 'attack':
      return attackRoll(c, cell.id, 'hit');
    default:
      return null;
  }
}

/** Every die count of a formula times `k`: «1d4» → «4d4» for 4; constants stay. */
export function timesDice(formula: string, k: number): string {
  if (k === 1) return formula;
  return formula.replace(/(\d*)([dDкКдД])(\d+)/g, (_m, n: string, d: string, sides: string) => `${(n === '' ? 1 : Number(n)) * k}${d}${sides}`);
}

/** The damage of a card with what it takes from the caster's sheet: a die more for each of its levels, the modifier or the level itself. Without a sheet the dice as written. */
export function castDamage(c: Pick<RollChar, 'level' | 'ceAbility' | 'calc'> | null, roll: AbilityRoll): string | undefined {
  if (roll.damage === undefined || !c) return roll.damage;
  const { level = 1 } = c;
  const more = roll.grows?.filter((at) => level >= at).length ?? 0;
  const dice = more === 0 ? roll.damage : roll.damage.replace(/(\d*)([dDкКдД])/, (_m, n: string, d: string) => `${(n === '' ? 1 : Number(n)) + more}${d}`);
  const plus = roll.plus === 'level' ? level : roll.plus === 'ce' && typeof c.ceAbility === 'number' ? c.calc.mods[c.ceAbility] ?? 0 : 0;
  return `${dice}${signed(plus)}`;
}

/** Feet a distance may pass `near` and still count as normal, as the range check allows. */
const NEAR_SLACK = 0.5;

/** Whether a cast at `distance` feet is at long range: past `roll.near` (by more than the slack). */
export function isLong(roll: Pick<AbilityRoll, 'near'> | null | undefined, distance: number | null): boolean {
  return roll?.near !== undefined && distance !== null && distance - roll.near > NEAR_SLACK;
}

/** A written hit with disadvantage: its one d20 becomes the lower of two («1d20+5» → «2d20kl1+5»); another formula stays. */
export function disadvantaged(formula: string): string {
  return formula.replace(/^(\s*)1?[dкд]20(?![\dkhl])/i, '$12d20kl1');
}

/**
 * What a cast rolls by itself, in order: the hit, then the damage. `roll.attack` names attacks of the
 * sheet, the first the caster has gives both; `hit` ('ce' or a formula) and `damage` (a formula) stand over it. `level`: the
 * caster's rig state that `doubles` names, after the cast; each step above the first doubles the damage dice. `c` null:
 * no sheet of the caster on this page, so only written formulas roll. `distance`: feet from the caster to the aimed point;
 * past `roll.near` the hit rolls with disadvantage (long range).
 */
export function castRolls(c: RollChar | null, card: { id: Id; name: string; roll?: AbilityRoll | null }, level: number | null = null, distance: number | null = null): RollSpec[] {
  const roll = card.roll;
  if (!roll) return [];
  const char = c?.id ?? null;
  const attack = c && roll.attack ? roll.attack.find((id) => c.attacks.some((a) => a.id === id) || c.records?.inventory.items.some((x) => x.id === id && x.attack)) : undefined;
  // the name of the file: the reader's page puts it into its own language
  const named = (part: 'hit' | 'far' | 'damage' | 'heal'): { label: string; said: RollSaid } =>
    ({ label: `${card.name}: ${PARTS[part]}`, said: { kind: 'cast', of: starter.originalOf(card.id, card.name), part } });
  const out: RollSpec[] = [];
  let hit: RollSpec | null = null;
  if (roll.hit === 'ce') hit = c ? { kind: 'd20', mod: c.calc.ceAttack.value, label: '', from: { kind: 'attack', ref: card.id }, char } : null;
  else if (roll.hit !== undefined) hit = { kind: 'formula', formula: roll.hit, label: '', from: { kind: 'attack', ref: card.id }, char };
  else if (c && attack !== undefined) hit = attackRoll(c, attack, 'hit');
  if (hit && isLong(roll, distance)) {
    const formula = hit.kind === 'd20' ? d20(hit.mod, 'dis') : disadvantaged(hit.formula);
    out.push({ kind: 'formula', formula, ...named('far'), from: hit.from, char: hit.char });
  } else if (hit) out.push({ ...hit, ...named('hit') });
  let damage: string | null = null;
  if (roll.damage !== undefined) damage = castDamage(c, roll)!;
  else if (c && attack !== undefined) {
    const d = attackRoll(c, attack, 'damage');
    damage = d && d.kind === 'formula' ? d.formula : null;
  }
  if (damage !== null) {
    const steps = roll.doubles !== undefined && level !== null && level > 1 ? Math.min(Math.floor(level) - 1, 5) : 0;
    out.push({ kind: 'formula', formula: timesDice(damage, 2 ** steps), ...named(roll.heals ? 'heal' : 'damage'), from: { kind: 'damage', ref: card.id }, char });
  }
  return out;
}

/** The request of a roll: the keys held (null: none) over the tray's visibility. */
export function requestOf(spec: RollSpec, mods: RollMods | null, trayVis: RollVis): RollRequest {
  const rule = mods ? modsRule(mods) : { adv: null, vis: null };
  const formula = spec.kind === 'd20' ? d20(spec.mod, rule.adv) : spec.formula;
  const req: RollRequest = { formula, label: spec.label, ...(spec.said ? { said: spec.said } : {}), vis: rule.vis ?? trayVis, from: { ...spec.from } };
  if (spec.char !== null) {
    req.char = spec.char;
    if (spec.token !== undefined) req.token = spec.token;
  }
  return req;
}

/** «Кто видит бросок» (spec «Кубики и броски»; the mockup's #sRoll): a player's three and the GM's three. */
export const VIS_CHOICES: Readonly<Record<'player' | 'gm', ReadonlyArray<readonly [RollVis, string]>>> = {
  player: [['all', t('Все')], ['gm', t('Ведущий')], ['me', t('Только я')]],
  gm: [['all', t('Все')], ['gm', t('Никто')], ['me', t('Только я')]],
};

/** A choice kept in the browser; anything else is «Все». */
export const readVis = (raw: string | null): RollVis => (raw === 'gm' || raw === 'me' ? raw : 'all');

/** The mark of a visibility on the label and in the journal, by who rolled; '' for «Все» (the mockup's data-v). */
export function visLabel(vis: RollVis, role: 'gm' | 'player'): string {
  if (vis === 'all') return '';
  if (vis === 'me') return t('только себе');
  return role === 'gm' ? t('скрыто от игроков') : t('только ведущему');
}

const total = (n: number): string => (n < 0 ? `−${-n}` : String(n));

/** Whether an attack's one kept d20 is a natural twenty. */
export function isCriticalHit(e: RollEvent): boolean {
  if (e.from?.kind !== 'attack') return false;
  const faces = e.parts.flatMap((part) => part.kind === 'dice' && part.sign === 1 && part.sides === 20
    ? part.faces.filter((_, i) => part.kept[i]) : []);
  return faces.length === 1 && faces[0] === 20;
}

/**
 * The damage that goes with a hit of the sheet, `e`, by the sheet as it is now: its dice are rolled twice after a natural
 * twenty, what is added stays. Null for any other roll, for the hit of an ability (its cast rolls the damage by itself) and
 * for an attack without dice.
 */
export function damageOfHit(e: RollEvent, c: RollChar): RollSpec | null {
  if (e.from?.kind !== 'attack' || e.said) return null;
  const spec = attackRoll(c, e.from.ref.replace(/^item\./, ''), 'damage');
  if (spec?.kind !== 'formula' || spec.said?.kind !== 'damage') return null;
  const own: RollSpec = { ...spec, ...(e.figure ? { token: e.figure.token } : {}) };
  own.said = { ...spec.said, hit: e.id };
  if (!isCriticalHit(e)) return own;
  // of a formula that keeps some of its dice there is no telling what twice is
  const twice = timesDice(spec.formula, 2);
  if (/k[hl]/i.test(twice) || twice.length > LIMITS.rollFormula || !parseFormula(twice).ok) return own;
  return { ...own, formula: twice, said: { ...spec.said, hit: e.id, crit: true } };
}

/**
 * The hits of the journal whose damage has been rolled, by their ids. A damage rolled by «Урон» names its hit; one rolled
 * from the sheet goes with the last hit before it of the same attack, figurine and roller. Another's roll that names a hit
 * says nothing of it: whose button «Урон» is, nobody else puts out.
 */
export function dealtHits(lines: readonly JournalEntry[]): Set<Id> {
  const dealt = new Set<Id>();
  const last = new Map<string, Id>();
  const rollers = new Map<Id, string>();
  for (const l of lines) {
    if (l.kind !== 'roll' || !l.roll.from) continue;
    const { id, from, said, role, by, char, figure } = l.roll;
    const roller = JSON.stringify([role, by]);
    if (said?.kind === 'damage' && said.hit !== undefined) {
      if (rollers.get(said.hit) === roller) dealt.add(said.hit);
      continue;
    }
    const attack = JSON.stringify([role, by, char?.id, figure?.token, from.ref]);
    if (from.kind === 'attack' && !said) {
      last.set(attack, id);
      rollers.set(id, roller);
    }
    else if (from.kind === 'damage' && last.has(attack)) dealt.add(last.get(attack)!);
  }
  return dealt;
}

/** Whose hand and whose figurine a roll is: the next attack of the same one ends the wait of the one before. */
export const attackerOf = (e: Pick<RollEvent, 'role' | 'by' | 'char' | 'figure'>): string => JSON.stringify([e.role, e.by, e.char?.id, e.figure?.token]);

/** Who a roll is signed by: the figurine, the character, else who rolled. The server leaves out a name the viewer may not read. */
export const rollerOf = (e: Pick<RollEvent, 'figure' | 'char' | 'role' | 'by'>): string =>
  e.figure?.name ?? e.char?.name ?? (e.role === 'gm' ? t('Ведущий') : e.by);

/** The label over the bottom panel (the mockup's rollOut): «Илья Дружинин: Восприятие 17 · только ведущему». */
export function rollToast(e: RollEvent): string {
  const mark = visLabel(e.vis, e.role);
  return `${rollerOf(e)}: ${rollName(e) || e.formula} ${total(e.total)}${mark ? ` · ${mark}` : ''}${isCriticalHit(e) ? t(' · Критическое попадание') : ''}`;
}
