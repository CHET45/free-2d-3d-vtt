// The characters tab without a page: the chips of a row, whom a character can be given to, and the requests behind
// «+ Персонаж», «+ Пустой шаблон» and «Поставить».

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/ui/errors.ts')) {
      return { url: 'data:text/javascript,export const errorText = (r) => "текст " + r.code;', format: 'module', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { charChips, createNew, deleteConfirm, ownerChoices, placeRequest, playersFirst } = await import('./library-tab.ts');
const { setPlaceHidden } = await import('./place.ts');
const { listedPlayers, watchListedPlayers } = await import('./listed-players.ts');

const look = (color = '#c8644a') => ({ kind: 'standee', color, scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 });
const gmChar = (over = {}) => ({
  view: 'gm', rev: 1, id: 'c', kind: 'npc', unique: true, owner: null, name: 'Скарна', subtitle: '', portrait: null, look: look(),
  stats: [10, 10, 10, 10, 10, 10], defense: 10, speed: 30, vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [] },
  notes: '', gmNotes: '', abilities: [], ...over,
});

// ── chips ─────────────────────────────────────────────────────────────────────

test('a row says who holds the character, whether it is a template and how many figurines stand', () => {
  assert.deepEqual(charChips(gmChar({ kind: 'pc', owner: 'Аня' }), 1), ['игрок: Аня', 'на сцене: 1']);
  assert.deepEqual(charChips(gmChar({ kind: 'pc' }), 0), ['свободен']);
  assert.deepEqual(charChips(gmChar(), 0), ['у ведущего']);
  assert.deepEqual(charChips(gmChar({ unique: false }), 3), ['у ведущего', 'шаблон', 'на сцене: 3']);
  assert.deepEqual(charChips(gmChar({ owner: 'Боря' }), 0), ['игрок: Боря']);
});

// ── owners ────────────────────────────────────────────────────────────────────

test('a character goes to someone at the table or to a name the campaign knows already', () => {
  const roster = [{ name: 'Аня', screens: 2 }, { name: 'Боря', screens: 1 }];
  const chars = [
    gmChar({ id: 'a', owner: 'аня' }),
    gmChar({ id: 'b', owner: 'Вика' }),
    gmChar({ id: 'c', owner: 'Гоша' }),
    gmChar({ id: 'd', owner: 'вика' }),
    gmChar({ id: 'e', owner: null }),
  ];
  assert.deepEqual(ownerChoices(roster, chars), { here: ['Аня', 'Боря'], known: ['Вика', 'Гоша'] });
});

test('a player just added to the list of personal links is offered before he has a character or comes to the table', () => {
  const roster = [{ name: 'Аня', screens: 1 }];
  const chars = [gmChar({ id: 'b', owner: 'вика' })];
  // the spelling of the list wins: the GM typed it there himself
  assert.deepEqual(ownerChoices(roster, chars, ['Гоша', 'аня', 'Вика']), { here: ['Аня'], known: ['Вика', 'Гоша'] });
  assert.deepEqual(ownerChoices([], [], ['Мио']), { here: [], known: ['Мио'] });
});

test('the list of personal links is kept from the snapshot and from every change of it', () => {
  const heard = {};
  const table = { store: { wire: { on: (name, fn) => { heard[name] = fn; } } } };
  assert.deepEqual(listedPlayers(table), []);
  watchListedPlayers(table);
  heard.snapshot({ players: [{ name: 'Мио', key: 'k' }] });
  assert.deepEqual(listedPlayers(table), ['Мио']);
  heard.players([{ name: 'Мио', key: 'k' }, { name: 'Рин', key: 'r' }]);
  assert.deepEqual(listedPlayers(table), ['Мио', 'Рин']);
  heard.snapshot({});
  assert.deepEqual(listedPlayers(table), []);
});

test('nobody at the table and nobody known: only «Никому» and a typed name are left', () => {
  assert.deepEqual(ownerChoices([], [gmChar()]), { here: [], known: [] });
});

test('the characters of players stand over the templates and the others, each in the order they came', () => {
  const chars = [gmChar({ id: 'goblin', unique: false }), gmChar({ id: 'rin', kind: 'pc' }), gmChar({ id: 'ogre' }), gmChar({ id: 'mio', kind: 'pc' })];
  assert.deepEqual(playersFirst(chars).map((c) => c.id), ['rin', 'mio', 'goblin', 'ogre']);
});

// ── deleting ──────────────────────────────────────────────────────────────────

test('the delete question names the figurines that go with the character', () => {
  assert.equal(deleteConfirm('Гоблин', 3), 'Удалить «Гоблин»? Его фигурки на сцене (3) тоже исчезнут');
  assert.equal(deleteConfirm('Гоблин', 0), 'Удалить «Гоблин»?');
});

// ── requests ──────────────────────────────────────────────────────────────────

function table(answer) {
  const sent = [];
  const toasts = [];
  const sheets = [];
  return {
    t: {
      store: {
        char: () => undefined,
        async createChar(req) {
          sent.push(['char:create', req]);
          return answer ?? { ok: true, id: 'new-1' };
        },
        async addTokens(req) {
          sent.push(['token:add', req]);
          return answer ?? { ok: true, ids: ['t1'] };
        },
      },
      toast: (text) => toasts.push(text),
      openSheet: (target, o) => sheets.push([target, o]),
    },
    sent,
    toasts,
    sheets,
  };
}

test('«+ Персонаж» and «+ Пустой шаблон» create one with its default name and open its sheet fresh', async () => {
  const pc = table();
  await createNew(pc.t, 'pc');
  assert.deepEqual(pc.sent, [['char:create', { kind: 'pc', name: 'Новый персонаж' }]]);
  assert.deepEqual(pc.sheets, [[{ char: 'new-1', token: null }, { fresh: true }]]);
  const tpl = table();
  await createNew(tpl.t, 'npc');
  assert.deepEqual(tpl.sent, [['char:create', { kind: 'npc', name: 'Новый шаблон' }]]);
});

test('a refused create says why and opens nothing', async () => {
  const r = table({ ok: false, code: 'limit' });
  await createNew(r.t, 'pc');
  assert.deepEqual(r.toasts, ['Не получилось: текст limit']);
  assert.deepEqual(r.sheets, []);
});

test('«Поставить» places the character with its look and the remembered «Скрытно»', async () => {
  const r = table();
  const c = gmChar({ id: 'goblins', name: 'Гоблин', unique: false, look: look('#3366cc') });
  const req = placeRequest(r.t, c, 3);
  assert.equal(req.title, 'Гоблин ×3');
  assert.equal(req.count, 3);
  assert.equal(req.color, '#3366cc');
  assert.equal(req.look, c.look);
  setPlaceHidden(true);
  assert.equal(req.hidden(), true);
  await req.commit([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
  assert.deepEqual(r.sent, [['token:add', { char: 'goblins', at: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], hidden: true }]]);
  setPlaceHidden(false);
  await req.commit([[5, 0, 5]]);
  assert.equal(r.sent[1][1].hidden, false, 'as the box stands at the click');
});

test('a character of a player, a free one for a player and a companion are put down in sight, whatever the box says', async () => {
  const r = table();
  setPlaceHidden(true);
  try {
    for (const over of [{ kind: 'pc', owner: 'Аня' }, { kind: 'pc', owner: null }, { kind: 'npc', owner: 'Аня', unique: false }]) {
      const req = placeRequest(r.t, gmChar(over), 2);
      assert.equal(req.hidden(), false);
      await req.commit([[0, 0, 0], [1, 0, 0]]);
      assert.equal(r.sent.at(-1)[1].hidden, false);
    }
    // given to a player while the group is at the pointer
    const req = placeRequest(r.t, gmChar({ id: 'free' }), 1);
    r.t.store.char = () => gmChar({ id: 'free', owner: 'Мио' });
    await req.commit([[0, 0, 0]]);
    assert.equal(r.sent.at(-1)[1].hidden, false);
  } finally {
    setPlaceHidden(false);
  }
});

test('a refused placement says why', async () => {
  const r = table({ ok: false, code: 'frozen' });
  await placeRequest(r.t, gmChar(), 1).commit([[0, 0, 0]]);
  assert.deepEqual(r.toasts, ['Не получилось: текст frozen']);
});
