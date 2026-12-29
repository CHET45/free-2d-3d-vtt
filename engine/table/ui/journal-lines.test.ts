// The lines of the journal tab as the approved mockup draws them (#p-chat): who, which side,
// the author's colour, a roll's total, breakdown and visibility mark, service lines.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate, parseFormula } from '../../../shared/dice.ts';
import type { JournalEntry, RollEvent } from '../../../shared/protocol.ts';
import { GM_COLOR, authorColor, authorsOf, createLineCache, lineView, rollHow, visNote, type LineCtx, serviceText } from './journal-lines.ts';
import { createHeard } from '../../../shared/i18n.ts';

const formula = (src: string) => {
  const p = parseFormula(src);
  if (!p.ok) throw new Error(p.msg);
  return p.formula;
};
const parts = (src: string, faces: number[]) => evaluate(formula(src), faces).parts;

function roll(over: Partial<RollEvent> = {}): RollEvent {
  const p = evaluate(formula('1d20+5'), [13]);
  return { id: 'r1', t0: 1, until: 4001, by: 'Аня', role: 'player', formula: '1d20+5', label: 'Восприятие', vis: 'all', from: null, char: null, parts: p.parts, total: p.total, ...over };
}

const player = (over: Partial<LineCtx> = {}): LineCtx => ({
  role: 'player',
  name: 'Аня',
  authorOf: (n) => (n === 'Боря' ? { name: 'Акира', color: '#9db7f0' } : n === 'аня' || n === 'Аня' ? { name: 'Илья Дружинин', color: '#9fd0c0' } : null),
  colorOfToken: (t) => (t === 't-akira' ? '#9db7f0' : null),
  rangeOf: (name) => (name === 'Рывок с ударом' ? 30 : null),
  colorOfChar: (id) => (id === 'kasl' ? '#c9a48c' : id === 'yuna' ? '#7fe0d2' : null),
  ...over,
});
const gmCtx = (over: Partial<LineCtx> = {}): LineCtx => player({ role: 'gm', name: '', ...over });

test('the breakdown of a roll: the die and its face, then the modifier, as the mockup «d20 13 + 5»', () => {
  assert.equal(rollHow(parts('1d20+5', [13])), 'd20 13 + 5');
  assert.equal(rollHow(parts('1d20-1', [4])), 'd20 4 − 1');
  assert.equal(rollHow(parts('3d6+2', [2, 5, 6])), '3d6 2, 5, 6 + 2');
  assert.equal(rollHow(parts('-1d4+3', [2])), '−d4 2 + 3');
  assert.equal(rollHow(parts('1d8+1d6', [7, 3])), 'd8 7 + d6 3');
});

test('advantage and disadvantage: the dropped die in brackets and the word, as «d20 13 + 5 · преимущество»', () => {
  assert.equal(rollHow(parts('2d20kh1+5', [7, 13])), '2d20 (7), 13 + 5 · преимущество');
  assert.equal(rollHow(parts('2d20kl1', [7, 13])), '2d20 7, (13) · помеха');
  // other keeps are not called advantage
  assert.equal(rollHow(parts('4d6kh3', [1, 4, 5, 6])), '4d6 (1), 4, 5, 6');
});

test('the visibility mark of a roll, in the words of the mockup\'s «Кто видит бросок»', () => {
  assert.equal(visNote(roll()), null);
  assert.equal(visNote(roll({ vis: 'gm' })), 'только ведущему');
  assert.equal(visNote(roll({ vis: 'gm', by: '', role: 'gm' })), 'скрыто от игроков');
  assert.equal(visNote(roll({ vis: 'me' })), 'только себе');
  assert.equal(visNote(roll({ vis: 'me', by: '', role: 'gm' })), 'только себе');
});

test('a roll line: total large, the label, the breakdown with the mark; own on the right without the name', () => {
  const e: JournalEntry = { id: 'r-r1', at: 1, kind: 'roll', roll: roll({ vis: 'gm' }) };
  assert.deepEqual(lineView(e, player()), {
    id: 'r-r1', kind: 'msg', mine: true, who: 'Илья Дружинин', color: '#9fd0c0',
    body: { type: 'roll', total: 18, label: 'Восприятие', how: 'd20 13 + 5 · только ведущему' },
  });
  // someone else's: on the left with the name of that player's character and its colour
  const other = lineView({ ...e, roll: roll({ by: 'Боря' }) }, player());
  assert.equal(other.kind === 'msg' && other.mine, false);
  assert.equal(other.kind === 'msg' && other.who, 'Акира');
  assert.equal(other.kind === 'msg' && other.color, '#9db7f0');
  // a roll without a label names its formula
  const bare = lineView({ ...e, roll: roll({ label: '' }) }, player());
  assert.equal(bare.kind === 'msg' && bare.body.type === 'roll' && bare.body.label, '1d20+5');
});

test('a roll for a character is signed by that character, in its colour when the page holds it; the guess is for free rolls only', () => {
  // Аня plays two characters: the guess cannot name one, the roll names the one it is for
  const ctx = player({ authorOf: () => null });
  const yuna = lineView({ id: 'r-1', at: 1, kind: 'roll', roll: roll({ by: 'Аня', char: { id: 'yuna', name: 'Юна' } }) }, ctx);
  assert.equal(yuna.kind === 'msg' && yuna.who, 'Юна');
  assert.equal(yuna.kind === 'msg' && yuna.color, '#7fe0d2');
  assert.equal(yuna.kind === 'msg' && yuna.mine, true, 'still her own line');
  // a character the page does not hold: its name, a colour of that name
  const other = lineView({ id: 'r-2', at: 2, kind: 'roll', roll: roll({ by: 'Боря', char: { id: 'nn', name: 'Назар' } }) }, player());
  assert.equal(other.kind === 'msg' && other.who, 'Назар');
  assert.equal(other.kind === 'msg' && other.color, authorColor('Назар', null));
  // a free roll keeps the guess: Боря's one character
  const free = lineView({ id: 'r-3', at: 3, kind: 'roll', roll: roll({ by: 'Боря' }) }, player());
  assert.equal(free.kind === 'msg' && free.who, 'Акира');
});

test('a GM roll for an NPC names the NPC where the server named it, and reads «Ведущий» where it did not', () => {
  const named = lineView({ id: 'r-4', at: 4, kind: 'roll', roll: roll({ by: '', role: 'gm', char: { id: 'kasl', name: 'Карл' } }) }, player());
  assert.deepEqual(named.kind === 'msg' && [named.who, named.color, named.mine], ['Карл', '#c9a48c', false]);
  const unnamed = lineView({ id: 'r-5', at: 5, kind: 'roll', roll: roll({ by: '', role: 'gm', char: null }) }, player());
  assert.deepEqual(unnamed.kind === 'msg' && [unnamed.who, unnamed.color], ['Ведущий', GM_COLOR]);
  // on the GM's own page: his line, signed by the NPC
  const own = lineView({ id: 'r-6', at: 6, kind: 'roll', roll: roll({ by: '', role: 'gm', char: { id: 'kasl', name: 'Карл' } }) }, gmCtx());
  assert.deepEqual(own.kind === 'msg' && [own.who, own.mine], ['Карл', true]);
});

test('the GM: his own lines are on the right, the players\' lines carry their names and colours', () => {
  const mine = lineView({ id: 'j-1', at: 1, kind: 'say', by: '', role: 'gm', to: 'all', text: 'Мирра отлетает.' }, gmCtx());
  assert.deepEqual(mine, { id: 'j-1', kind: 'msg', mine: true, who: 'Ведущий', color: GM_COLOR, body: { type: 'text', text: 'Мирра отлетает.', note: null } });
  const theirs = lineView({ id: 'j-2', at: 2, kind: 'say', by: 'Боря', role: 'player', to: 'gm', text: 'Я прячусь' }, gmCtx());
  assert.deepEqual(theirs, { id: 'j-2', kind: 'msg', mine: false, who: 'Акира', color: '#9db7f0', body: { type: 'text', text: 'Я прячусь', note: 'только ведущему' }, reply: 'Боря' });
  // a player sees the GM's message on the left, named «Ведущий»
  assert.equal(theirs.kind === 'msg' && theirs.reply, 'Боря', 'the GM can answer the player');
  const secret = { id: 'j-9', at: 9, kind: 'say', by: '', role: 'gm', to: 'gm', text: 'Тихо' } as const;
  const sent = lineView({ ...secret, names: ['Аня', 'Боря'] }, gmCtx());
  assert.ok(sent.kind === 'msg' && sent.mine && sent.reply === undefined && sent.body.type === 'text' && sent.body.note === 'лично: Аня, Боря');
  const got = lineView({ ...secret, names: ['Аня'] }, player());
  assert.ok(got.kind === 'msg' && !got.mine && got.reply === '' && got.body.type === 'text' && got.body.note === 'лично вам');
  const gift = lineView({ id: 'j-8', at: 8, kind: 'say', by: 'Боря', role: 'player', to: 'player', names: ['Аня'], text: 'по-старому', give: { what: 'got', char: 'Рин', item: 'Верёвка', qty: 2 } }, player());
  assert.ok(gift.kind === 'msg' && gift.reply === undefined && gift.body.type === 'text');
  assert.deepEqual([gift.body.text, gift.body.note], ['Рин получает: Верёвка × 2', 'лично вам']);
  const gmToPlayer = lineView({ id: 'j-1', at: 1, kind: 'say', by: '', role: 'gm', to: 'all', text: 'x' }, player());
  assert.equal(gmToPlayer.kind === 'msg' && gmToPlayer.mine, false);
  assert.equal(gmToPlayer.kind === 'msg' && gmToPlayer.who, 'Ведущий');
});

test('a player without a character of his own on this page goes by his name, in a colour of his name', () => {
  const v = lineView({ id: 'j-3', at: 3, kind: 'say', by: 'Вика', role: 'player', to: 'all', text: 'привет' }, player());
  assert.equal(v.kind === 'msg' && v.who, 'Вика');
  const c = v.kind === 'msg' ? v.color : '';
  assert.match(c, /^#[0-9a-f]{6}$/);
  assert.equal(authorColor('Вика', null), c, 'the same name, the same colour');
  assert.equal(authorColor('вика ', null), c, 'one person, one colour, however the name is typed');
  // the own line matches the name by its key
  const own = lineView({ id: 'j-4', at: 4, kind: 'say', by: 'аня', role: 'player', to: 'all', text: 'я' }, player());
  assert.equal(own.kind === 'msg' && own.mine, true);
});

test('a cast: the caster\'s name, the glyph, the ability and the targets; the GM also reads what players do not', () => {
  const cast = {
    id: 'c1', by: 'Боря', ability: 'Рывок с ударом', icon: { glyph: '拳', color: '#e04040' },
    caster: { token: 't-akira', name: 'Акира' }, targets: [{ token: 't2', name: 'Мирра Тест' }],
  };
  const v = lineView({ id: 'c-c1', at: 5, kind: 'cast', cast }, player());
  assert.deepEqual(v, {
    id: 'c-c1', kind: 'msg', mine: false, who: 'Акира', color: '#9db7f0',
    body: { type: 'cast', glyph: '拳', glyphColor: '#e04040', text: 'Рывок с ударом → Мирра Тест', note: null },
  });
  const gmv = lineView({ id: 'c-c1', at: 5, kind: 'cast', cast: { ...cast, by: '', gm: { audience: 'gm', unseen: [{ token: 't3', name: 'Тень' }], over: 10 } } }, gmCtx());
  assert.equal(gmv.kind === 'msg' && gmv.mine, true, 'the GM\'s own cast');
  assert.equal(gmv.kind === 'msg' && gmv.body.type === 'cast' && gmv.body.note, 'игроки не видят · ещё цели, их игроки не видят: Тень · вне дальности на 3,3 м (11 фт)', 'as the caster read it: 41 feet of 30');
  // the line keeps the range of that moment: another ability of the name, or the same one changed since, says nothing here
  const kept = lineView({ id: 'c-c1', at: 5, kind: 'cast', cast: { ...cast, by: '', gm: { audience: 'all', unseen: [], over: 3.03, range: 120 } } }, gmCtx());
  assert.equal(kept.kind === 'msg' && kept.body.type === 'cast' && kept.body.note, 'вне дальности на 1,5 м (5 фт)');
  // the only targets are those the players do not see
  const only = lineView({ id: 'c-c1', at: 5, kind: 'cast', cast: { ...cast, by: '', targets: [], gm: { audience: 'all', unseen: [{ token: 't3', name: 'Тень' }, { token: 't4', name: 'Волк' }], over: null } } }, gmCtx());
  assert.deepEqual(only.kind === 'msg' && only.body.type === 'cast' && [only.body.text, only.body.note], ['Рывок с ударом → Тень, Волк', 'игроки этих целей не видят']);
  // no player got it at all: it is the cast they did not see
  const missed = lineView({ id: 'c-c1', at: 5, kind: 'cast', cast: { ...cast, by: '', gm: { audience: 'all', unseen: [{ token: 't3', name: 'Тень' }], missed: true, over: null } } }, gmCtx());
  assert.deepEqual(missed.kind === 'msg' && missed.body.type === 'cast' && [missed.body.text, missed.body.note], ['Рывок с ударом → Мирра Тест, Тень', 'игроки не видят']);
  // a figurine without a known character falls back to the caster's name colour; a bad icon colour never reaches a style
  const odd = lineView({ id: 'c-c2', at: 6, kind: 'cast', cast: { ...cast, caster: { token: 'tx', name: 'Кто-то' }, targets: [], icon: { glyph: '?', color: 'red;x' } } }, player());
  assert.equal(odd.kind === 'msg' && odd.body.type === 'cast' && odd.body.text, 'Рывок с ударом');
  assert.match(odd.kind === 'msg' && odd.body.type === 'cast' ? odd.body.glyphColor : '', /^#[0-9a-f]{6}$/);
});

test('rounds are centred service lines of every page; the GM\'s service lines are his own kind', () => {
  assert.deepEqual(lineView({ id: 'j-r', at: 1, kind: 'round', phase: 'start', round: 0 }, player()), { id: 'j-r', kind: 'sys', text: 'Бой начался' });
  assert.deepEqual(lineView({ id: 'j-r', at: 1, kind: 'round', phase: 'round', round: 2 }, player()), { id: 'j-r', kind: 'sys', text: 'Раунд 2' });
  assert.deepEqual(lineView({ id: 'j-r', at: 1, kind: 'round', phase: 'stop', round: 3 }, player()), { id: 'j-r', kind: 'sys', text: 'Бой окончен' });
  assert.deepEqual(lineView({ id: 'j-s', at: 1, kind: 'service', what: 'move', text: 'Акира переместился' }, gmCtx()), { id: 'j-s', kind: 'svc', text: 'Акира переместился' });
});

test('a colour from a character file reaches the line only as a checked hex colour', () => {
  const v = lineView({ id: 'j-5', at: 5, kind: 'say', by: 'Боря', role: 'player', to: 'all', text: 'x' }, player({ authorOf: () => ({ name: 'Акира', color: 'url(x)' }) }));
  assert.match(v.kind === 'msg' ? v.color : '', /^#[0-9a-f]{6}$/i);
});

test('the author of a player\'s lines: his one PC; several PCs, or only companions, leave his own name', () => {
  const pc = (name: string, owner: string | null, color = '#123456') => ({ name, owner, kind: 'pc' as const, look: { color } });
  const npc = (name: string, owner: string | null) => ({ name, owner, kind: 'npc' as const, look: { color: '#654321' } });
  const of = authorsOf([pc('Илья', 'Moonbeam', '#4fae8a'), npc('Пёс', 'Moonbeam'), pc('Акира', 'Baz'), pc('Осип', 'Ember'), pc('Дорин', 'ember '), npc('Тень', 'Solo'), pc('Ничей', null)]);
  assert.deepEqual(of('moonbeam'), { name: 'Илья', color: '#4fae8a' }, 'one PC, matched by the name key, a companion beside it ignored');
  assert.equal(of('Ember'), null, 'two PCs: which one spoke is unknown');
  assert.equal(of('Solo'), null, 'a single companion does not sign his lines');
  assert.equal(of('Никто'), null);
});

test('finished lines are kept by id: a paint with the same authors computes nothing again; new authors recompute every line', () => {
  const cache = createLineCache();
  const entries: JournalEntry[] = [
    { id: 'j-1', at: 1, kind: 'say', by: 'Боря', role: 'player', to: 'all', text: 'а' },
    { id: 'j-2', at: 2, kind: 'round', phase: 'round', round: 1 },
  ];
  let asked = 0;
  const ctx = () => {
    asked++;
    return player();
  };
  const first = cache.lines(entries, 'k1', ctx);
  assert.equal(asked, 1);
  const again = cache.lines(entries, 'k1', ctx);
  assert.equal(asked, 1, 'nothing new: the context is not even built');
  assert.equal(again[0], first[0]);
  assert.equal(again[1], first[1]);
  const more = cache.lines([...entries, { id: 'j-3', at: 3, kind: 'say', by: '', role: 'gm', to: 'all', text: 'б' }], 'k1', ctx);
  assert.equal(asked, 2, 'one new line');
  assert.equal(more[0], first[0], 'the old lines are the same objects');
  assert.equal(more[2].kind === 'msg' && more[2].who, 'Ведущий');
  const renamed = cache.lines(entries, 'k2', () => player({ authorOf: () => ({ name: 'Акира Второй', color: '#9db7f0' }) }));
  assert.notEqual(renamed[0], first[0]);
  assert.equal(renamed[0].kind === 'msg' && renamed[0].who, 'Акира Второй');
});

test('a service line is translated by its phrases: who, the whole of the rest, or the parts between the marks', () => {
  const say = createHeard(() => ({
    'Ведущий': 'GM', '{0} появился: {1}': '{0} appeared: {1}', 'убран {0}': '{0} removed', 'в бою: {0}': 'in the fight: {0}', 'ПЗ {0} → {1}': 'HP {0} → {1}', '{0} → {1} (способностью)': '{0} → {1} (by an ability)',
  }));
  assert.equal(serviceText('Ведущий: убран Волк', say), 'GM: Волк removed');
  assert.equal(serviceText('Аня: Рин — ПЗ 12 → 7; «Ки» 3 → 2', say), 'Аня: Рин — HP 12 → 7; «Ки» 3 → 2');
  assert.equal(serviceText('Ведущий: Волк → мост (способностью)', say), 'GM: Волк → мост (by an ability)');
  assert.equal(serviceText('Ведущий: Волк → мост (техникой)', say), 'GM: Волк → мост (by an ability)', 'a line kept from before');
  assert.equal(serviceText('в бою: Рин', say), 'in the fight: Рин');
  assert.equal(serviceText('Ведущий: в бою: Рин', say), 'GM: in the fight: Рин');
  assert.equal(serviceText('Рин → 1,0; 2,0; 3,0', say), 'Рин → 1,0; 2,0; 3,0');
  assert.equal(serviceText('Ведущий: Волк появился: Yard, 6,5 м', say, 'm'), 'GM: Волк appeared: Yard, 6.5 m');
  assert.equal(serviceText('Ведущий: Волк появился: Yard, 6,5 м', (s) => s), 'Ведущий: Волк появился: Yard, 6,5 м');
});

test('a line of the GM’s helper: a track keeps the name its file has, each figurine passed over is named by itself', () => {
  const say = createHeard(() => ({ 'музыка — «{0}»': 'music: “{0}”', 'следующий ход: {0}': 'next turn: {0}', 'пропущены невидимые игрокам: {0}': 'passed over: {0}' }),
    (s) => ({ 'Таверна': 'Tavern', 'Конюх': 'Stable boy' })[s]);
  assert.equal(serviceText('Мио: музыка — «Таверна»', say), 'Мио: music: “Таверна”');
  assert.equal(serviceText('Мио: музыка — «$& «Ночь»»', say), 'Мио: music: “$& «Ночь»”');
  assert.equal(serviceText('Мио: следующий ход: Рин; пропущены невидимые игрокам: Конюх, Тень', say), 'Мио: next turn: Рин; passed over: Stable boy, Тень');
  assert.equal(serviceText('Мио: следующий ход: Рин; пропущены невидимые игрокам: Конюх, Тень', (s) => s), 'Мио: следующий ход: Рин; пропущены невидимые игрокам: Конюх, Тень');
});
