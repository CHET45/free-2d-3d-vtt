import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sayCommand } from './say-command.ts';

const HEARERS = [{ to: 'Аня', names: ['Аня', 'Рин Тест'] }, { to: 'Ann', names: ['Ann', 'Boris'] }, { to: 'Ann Grey', names: ['Ann Grey'] }, { to: null, names: ['gm', 'dm', 'ведущий'] }];
const say = (text: string) => sayCommand(text, HEARERS);

test('a message without a command is sent as it is, also with a slash inside or alone', () => {
  for (const text of ['hello', '1d20+3', 'either/or', '/', '/ 2', '1/2', '//']) assert.deepEqual(say(text), { kind: 'say', text });
});

test('/r and its kin roll: the formula, what is written after it, who sees it', () => {
  assert.deepEqual(say('/r 1d20+5'), { kind: 'roll', formula: '1d20+5', label: '1d20+5', vis: null });
  assert.deepEqual(say('/roll  2d6 +  3   # fire damage'), { kind: 'roll', formula: '2d6 + 3', label: 'fire damage', vis: null });
  assert.deepEqual(say('/бросок 2к6+1 урон'), { kind: 'roll', formula: '2к6+1', label: 'урон', vis: null });
  assert.deepEqual(say('/GMroll d20 Скрытность'), { kind: 'roll', formula: 'd20', label: 'Скрытность', vis: 'gm' });
  assert.equal((say('/sr d8') as { vis: string }).vis, 'me');
  for (const text of ['/r', '/r stealth', '/roll 3d6!']) assert.equal((say(text) as { why: string }).why, 'formula', text);
});

test('/w goes to the one named, by his name or his character’s; the longest name that fits', () => {
  assert.deepEqual(say('/w Ann psst'), { kind: 'whisper', to: 'Ann', text: 'psst' });
  assert.deepEqual(say('/whisper ann grey, psst'), { kind: 'whisper', to: 'Ann Grey', text: 'psst' });
  assert.deepEqual(say('/w "Ann" Grey is here'), { kind: 'whisper', to: 'Ann', text: 'Grey is here' });
  assert.deepEqual(say('/w [Boris] psst'), { kind: 'whisper', to: 'Ann', text: 'psst' });
  assert.deepEqual(say('/лично рин тест: тише'), { kind: 'whisper', to: 'Аня', text: 'тише' });
  assert.deepEqual(say('/w gm secret'), { kind: 'whisper', to: null, text: 'secret' });
  assert.equal((say('/w Anna psst') as { why: string }).why, 'name', 'a name that only begins so is another');
  assert.equal((say('/w Bob psst') as { why: string }).why, 'name');
  assert.equal((say('/w Ann') as { why: string }).why, 'empty');
});

test('/w to a name several go by is not sent to any of them until it is told which', () => {
  const table = [{ to: 'Anna', names: ['Anna', 'Wolf'] }, { to: 'Boris', names: ['Boris', 'Wolf', 'Мастер'] }, { to: 'Mio', names: ['Mio', 'Rin'] }, { to: 'Rin', names: ['Rin'] },
    { to: null, names: ['gm', 'ведущий', 'мастер'] }];
  const w = (text: string) => sayCommand(text, table);
  assert.deepEqual(w('/w Wolf secret'), { kind: 'bad', why: 'many', text: 'Wolf secret', ways: ['Wolf (Anna)', 'Wolf (Boris)'] });
  assert.deepEqual(w('/w Rin secret'), { kind: 'bad', why: 'many', text: 'Rin secret', ways: ['Rin (Mio)', 'Rin (Rin)'] });
  // each way it offers is he alone
  for (const [text, to] of [['/w Wolf (Anna) secret', 'Anna'], ['/w wolf (boris): secret', 'Boris'], ['/w "Wolf" (Anna) secret', 'Anna'], ['/w Rin (Mio) secret', 'Mio'], ['/w Rin (Rin) secret', 'Rin']]) {
    assert.deepEqual(w(text!), { kind: 'whisper', to, text: 'secret' }, text);
  }
  assert.equal((w('/w Wolf (Стражник) secret') as { why: string }).why, 'many');
  assert.equal((w('/w Wolf (Anna)') as { why: string }).why, 'empty');
  // the words for the game master are his, whatever a character is called
  assert.deepEqual(w('/w мастер secret'), { kind: 'whisper', to: null, text: 'secret' });
  assert.deepEqual(w('/w Мастер (Boris) secret'), { kind: 'whisper', to: 'Boris', text: 'secret' });
  // one person under both names is no question, and a text in brackets after a plain name stays a text
  assert.deepEqual(sayCommand('/w Rin psst', [{ to: 'Rin', names: ['Rin', 'Rin'] }]), { kind: 'whisper', to: 'Rin', text: 'psst' });
  assert.deepEqual(w('/w Anna (psst) run'), { kind: 'whisper', to: 'Anna', text: '(psst) run' });
});

test('a space after the stroke does not make a whisper a message for everybody', () => {
  for (const text of ['/ w Boris psst', '/  gr d20', '/ лично Аня тише']) assert.equal((say(text) as { why: string }).why, 'command', text);
  for (const text of ['/ we go', '/ Рин спит']) assert.deepEqual(say(text), { kind: 'say', text });
});

test('brackets that name another than the one who goes by the name hold the secret back', () => {
  const table = [{ to: 'Mio', names: ['Mio', 'Rin'] }, { to: 'Anna', names: ['Anna', 'Wolf'] }, { to: null, names: ['gm', 'мастер'] }];
  const w = (text: string) => sayCommand(text, table);
  assert.deepEqual(w('/w Rin (Anna) secret'), { kind: 'bad', why: 'other', text: 'Rin (Anna) secret', name: 'Rin', tag: 'Anna', ways: ['Rin (Mio)', 'Anna'] });
  assert.deepEqual(w('/w Мастер (mio) secret'), { kind: 'bad', why: 'other', text: 'Мастер (mio) secret', name: 'Мастер', tag: 'mio', ways: ['Мастер', 'mio'] });
  for (const text of ['/w Wolf (Mio) secret', '/w "Rin" (Wolf) secret', '/w Rin (gm) secret', '/w Anna (Rin) secret']) assert.equal((w(text) as { why: string }).why, 'other', text);
  // each way it offers goes to one
  assert.deepEqual(w('/w Rin (Mio) secret'), { kind: 'whisper', to: 'Mio', text: 'secret' });
  assert.deepEqual(w('/w Mio (Rin) secret'), { kind: 'whisper', to: 'Mio', text: 'secret' });
  // words in brackets that are nobody's name are a text, and so is a name after a comma
  assert.deepEqual(w('/w Rin (softly) run'), { kind: 'whisper', to: 'Mio', text: '(softly) run' });
  assert.deepEqual(w('/w Rin () run'), { kind: 'whisper', to: 'Mio', text: '() run' });
  assert.deepEqual(w('/w Rin, (Anna) is lying'), { kind: 'whisper', to: 'Mio', text: '(Anna) is lying' });
});

test('a slip next to the word of a command does not make it a message for everybody', () => {
  for (const text of ['//w Ann psst', '/w: Ann psst', '/w, Ann psst', '/w. Ann psst', '/w-Ann psst', '/w_Ann psst', '/w1 Ann', '/.w Ann psst', '/"w" Ann psst', '/w/ Ann psst',
    '\\w Ann psst', '\\\\w Ann psst', '／／w Ann psst', '//лично Аня тише', '/л: Аня тише', '/gr. d20', '/r: 1d20', '//gr d20', '\\sr d20', '/gr/d20']) {
    assert.equal((say(text) as { why?: string }).why, 'command', text);
  }
  // the wide stroke is a stroke, and the dice may stand next to the word
  assert.deepEqual(say('／w Ann psst'), { kind: 'whisper', to: 'Ann', text: 'psst' });
  for (const [text, formula, vis] of [['/r1d20+5', '1d20+5', null], ['/sr1d20', '1d20', 'me'], ['/grd20', 'd20', 'gm'], ['/рк20', 'к20', null]] as const) {
    const cmd = say(text) as { formula?: string; vis?: string | null };
    assert.deepEqual([cmd.formula, cmd.vis], [formula, vis], text);
  }
  // a path, a part, a link and words after such a stroke are a message
  for (const text of ['/maps/anna/road.png', '//example.com/w', '/r/maps', '\\\\server\\maps', '/2', '//', '// we go', '/wиски/чай', '\\o/']) assert.deepEqual(say(text), { kind: 'say', text }, text);
});

test('a sign before the stroke does not make a whisper a message for everybody', () => {
  for (const hidden of ['\u200b', '\u200e', '\u200f', '\u2060', '\u00ad', '\u200d', '\ufeff', '\u00a0', ' \u200b ']) {
    assert.deepEqual(say(`${hidden}/w Ann psst`), { kind: 'whisper', to: 'Ann', text: 'psst' }, JSON.stringify(hidden));
  }
  for (const text of ['🙂 /w Ann psst', '> /w Ann psst', '- /w Ann psst', '... /лично Аня тише', '[12:01] Anna: /w Ann psst', '[12:01] /w Ann psst',
    '∕w Ann psst', '⁄w Ann psst', '╱w Ann psst', '⧸w Ann psst']) {
    assert.deepEqual(say(text), { kind: 'bad', why: 'command', text: text.replace(/^.*?\p{L}+ (?=Ann psst|Аня)/u, '') }, text);
  }
  // how a whisper is written may be told, and other words with a stroke in them are a message
  for (const text of ['Write so: /w Name text', '"/w Name text"', '«/w Имя текст»', '🙂 /maps/anna', '(1/2)', '... and/or', '[1/2] whisper', '1/w']) {
    assert.deepEqual(say(text), { kind: 'say', text }, text);
  }
});

test('a command the table does not know is no message', () => {
  for (const text of ['/ooc hi', '/desc a room', '/broll 1d20']) assert.equal((say(text) as { why: string }).why, 'command', text);
});

test('a deed is a line with the name of the character before it, without one the words alone', () => {
  const deed = (text: string, self: string | null = 'Anna') => sayCommand(text, HEARERS, self);
  for (const word of ['em', 'me', 'EMOTE', 'действие']) assert.deepEqual(deed(`/${word}  waves`), { kind: 'say', text: 'Anna waves' }, word);
  for (const text of ["/em 's hand shakes", "/em's hand shakes"]) assert.deepEqual(deed(text), { kind: 'say', text: "Anna's hand shakes" }, text);
  assert.deepEqual(deed('/em, at last, sits down'), { kind: 'say', text: 'Anna, at last, sits down' });
  for (const text of ['//em waves', '/me: waves']) assert.equal((deed(text) as { why: string }).why, 'command', text);
  assert.deepEqual(deed('/em The lamp goes out', null), { kind: 'say', text: 'The lamp goes out' });
  assert.equal((deed('/em ') as { why: string }).why, 'deed');
});
