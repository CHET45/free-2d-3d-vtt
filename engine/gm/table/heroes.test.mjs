// «Готовые герои»: every sheet is the one of the rules and one the server takes whole, a press makes one hero, and a second
// one is another character.

import { dom } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const { HEROES, heroName, heroRequest, heroesBlock, heroesOf, takeHero } = await import('./heroes.ts');
const { heroesIn } = await import('./heroes-data.ts');
const { addWords } = await import('../../../shared/i18n.ts');
const { EN_GM } = await import('../lang/en.ts');
const { html, render } = await import('lit-html');
const { charCreate, charPatch } = await import('../../../server/ops.ts');
const { creatingCampaign, testHooks } = await import('../../../server/testkit.ts');
const { memoryWorld } = await import('../../../server/world.ts');
const { parseFormula } = await import('../../../shared/dice.ts');
const { LIMITS } = await import('../../../shared/limits.ts');
const { DEFAULT_SWITCHES } = await import('../../../shared/model.ts');
const { SKILLS } = await import('../../../shared/sheet.ts');
const { namedDc, sheetCalc } = await import('../../../shared/sheet-calc.ts');
const { createReaders, parseAbilityFile, parseCharacterFile } = await import('../../../shared/validate.ts');
const { viewChar } = await import('../../../shared/view.ts');

const GM = { role: 'gm' };
const kitFile = (id) => fileURLToPath(new URL(`../../../kits/5e/abilities/${id}.json`, import.meta.url));
const kitAbility = (id) => {
  const r = parseAbilityFile(JSON.parse(readFileSync(kitFile(id), 'utf8')), id, testHooks());
  assert.ok(r.ok, id);
  return r.value;
};

/** A table over the server's own operations. `abilities`: those the campaign has already; `arrive`: whether the others come when asked for. */
function desk(t, { abilities = [], arrive = true, chars = [], roster = [], lang } = {}) {
  let n = 0;
  const env = { now: () => 1_800_000_000_000, newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.5, hooks: testHooks() };
  const w = memoryWorld({ chars, tokens: [], settings: { ...DEFAULT_SWITCHES }, campaign: creatingCampaign() });
  const have = new Set(abilities);
  const [asked, toasts, listeners] = [[], [], []];
  const read = createReaders(testHooks())['char:create'];
  const view = (c) => viewChar(c, 1, 'gm');
  const store = {
    phase: () => 'ready',
    campaign: () => (lang ? { lang } : {}),
    roster: () => roster,
    chars: () => [...w.chars()].map(view),
    char: (id) => (w.char(id) ? view(w.char(id)) : undefined),
    ability: (id) => (have.has(id) ? { id } : undefined),
    on(topics, fn) {
      if (topics.includes('abilities')) listeners.push(fn);
      return () => void listeners.splice(listeners.indexOf(fn), 1);
    },
    async createChar(req) {
      const sent = read(JSON.parse(JSON.stringify(req)));
      assert.ok(sent.ok, JSON.stringify(sent.issues));
      const world = { ...w, ability: (id) => (have.has(id) ? kitAbility(id) : undefined) };
      const r = charCreate(world, GM, sent.value, env);
      return r.ok ? { ok: true, id: [...w.chars()].at(-1).id } : r;
    },
  };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url) !== '/gm/api/kits/abilities') return new Response(null, { status: 404 });
    const body = JSON.parse(init.body);
    asked.push(body);
    if (arrive === 'refused') return new Response(JSON.stringify({ error: 'Таких способностей в наборе нет.' }), { status: 409 });
    if (arrive) setTimeout(() => {
      for (const id of body.abilities) {
        have.add(id);
        for (const fn of [...listeners]) fn();
      }
    }, 5);
    return new Response('{}', { status: 200 });
  });
  return { w, asked, toasts, listeners, store, table: { store, toast: (x) => toasts.push(x), upload: async () => ({ ok: false }) } };
}

/** What a character of the first level has by the rules, reckoned here anew. */
const mod = (n) => Math.floor((n - 10) / 2);
const EXPECTED = {
  fighter: { hp: 10 + 2, ac: 16 + 2 + 1, dc: 8 + 2 + 2, hits: [5, 5], array: [15, 13, 14, 8, 12, 10], race: [2, 0, 0, 0, 0, 1] },
  wizard: { hp: 6 + 1, ac: 10 + 3, dc: 8 + 2 + 3, hits: [5, 5, 5], array: [8, 14, 13, 15, 12, 10], race: [0, 2, 0, 1, 0, 0] },
  bard: { hp: 8 + 1, ac: 11 + 3, dc: 8 + 2 + 3, hits: [5, 5], array: [8, 14, 13, 10, 12, 15], race: [0, 2, 0, 0, 0, 1] },
};

test('every hero is a character the server takes whole, with the numbers of the rules', async (t) => {
  const d = desk(t);
  assert.deepEqual(HEROES.map((h) => h.id), Object.keys(EXPECTED));
  for (const h of HEROES) {
    const id = await takeHero(d.table, h, []);
    assert.ok(id, JSON.stringify(d.toasts));
    const c = d.w.char(id);
    const want = EXPECTED[h.id];
    assert.deepEqual([c.kind, c.unique, c.owner, c.name, c.class, c.level], ['pc', true, null, h.name, h.class, 1]);
    assert.deepEqual([...want.array].sort((a, b) => b - a), [15, 14, 13, 12, 10, 8], 'the standard array');
    assert.deepEqual(c.stats, want.array.map((n, i) => n + want.race[i]));
    assert.deepEqual([c.vitals.hp, c.vitals.hpMax], [want.hp, want.hp]);
    const calc = sheetCalc(c, () => true);
    assert.deepEqual([calc.defense.value, calc.defense.override], [want.ac, null], 'the Defense comes of what is worn, nobody typed it');
    assert.equal(h.defense, want.ac, 'and the list says the same');
    assert.equal(namedDc(c.ceAbility, calc.ceDc), want.dc);
    assert.deepEqual(c.attacks.map((a) => calc.hits[a.id].value), want.hits);
    assert.deepEqual(calc.saves.map((s) => s.value), c.stats.map((n, i) => mod(n) + (h.saves.includes(i) ? 2 : 0)));
    assert.equal(Object.keys(c.skills).length, h.skills.length);
    for (const s of h.skills) assert.ok(SKILLS.some((x) => x.id === s), s);
    for (const a of c.attacks) assert.ok(parseFormula(a.damage).ok, a.damage);
    // his own, or the player is not told of them and cannot cast from the panel
    assert.deepEqual(c.abilities, h.abilities);
    // on the panel at once, and nothing else there
    assert.deepEqual(c.bar.cells, [...h.attacks.map((a) => ({ kind: 'attack', id: a.id })), ...h.abilities.map((x) => ({ kind: 'technique', id: x }))]);
    assert.ok(c.bar.cells.length <= 6, 'one row of the panel');
    // what a feature spends is there and comes back with the rest
    for (const f of c.features) if (f.counter) assert.ok(c.vitals.counters.some((x) => x.id === f.counter && x.reset !== 'none' && x.cur === x.max), f.name);
    assert.deepEqual(c.vitals.counters.map((x) => x.id), h.counters.map((x) => x.id));
    const file = parseCharacterFile(JSON.parse(JSON.stringify(c)), c.id, testHooks());
    assert.ok(file.ok, JSON.stringify(file.issues));
    assert.ok(h.subtitle.length <= LIMITS.subtitle);
    assert.ok(existsSync(fileURLToPath(h.picture)), h.picture);
  }
  assert.deepEqual(d.toasts, []);
});

test('each hero has two or three attacks and exactly one ability over an area, with dice and a saving throw', () => {
  for (const h of HEROES) {
    assert.ok(h.attacks.length >= 2 && h.attacks.length <= 3, h.id);
    const wide = h.abilities.map(kitAbility).filter((a) => 'area' in a.target && a.target.area);
    assert.equal(wide.length, 1, h.id);
    assert.ok(wide[0].roll.damage && wide[0].roll.save, h.id);
    assert.equal(h.attacks.length + h.abilities.indexOf(wide[0].id), h.attacks.length, 'the first after the attacks');
  }
});

test('the player the hero is given to reads the things in the bag and the same Defense as the GM', async (t) => {
  const d = desk(t);
  const id = await takeHero(d.table, HEROES[0], []);
  const env = { now: () => 1, newId: () => 'x', random: () => 0.5, hooks: testHooks() };
  assert.ok(charPatch(d.w, GM, { id, set: { owner: 'Аня' } }, env).ok);
  const his = viewChar(d.w.char(id), 1, 'sheet');
  assert.equal(his.records.inventory.items.length, HEROES[0].items.length);
  assert.equal(his.calc.defense.value, HEROES[0].defense);
  assert.equal(his.calc.defense.parts.some((p) => /скрыт/.test(p.label)), false);
});

test('only the abilities the campaign lacks are asked of the kit, and nothing before the press', async (t) => {
  const d = desk(t, { abilities: ['burning-hands'] });
  assert.deepEqual(d.asked, []);
  await takeHero(d.table, HEROES[1], []);
  assert.deepEqual(d.asked, [{ id: '5e', abilities: ['magic-missile', 'shield'] }]);
  await takeHero(d.table, HEROES[1], []);
  assert.equal(d.asked.length, 1, 'the second one needs none');
  assert.deepEqual(d.listeners, [], 'nobody is left listening');
});

test('a refusal of the kit makes no half of a hero and says why', async (t) => {
  const d = desk(t, { arrive: 'refused' });
  assert.equal(await takeHero(d.table, HEROES[0], []), null);
  assert.equal([...d.w.chars()].length, 0);
  assert.deepEqual(d.toasts, ['Не получилось: Таких способностей в наборе нет.']);
});

test('a second one is another character, and what became of the first stays', async (t) => {
  const d = desk(t);
  const h = HEROES[0];
  const first = await takeHero(d.table, h, []);
  const env = { now: () => 1, newId: () => 'x', random: () => 0.5, hooks: testHooks() };
  assert.ok(charPatch(d.w, GM, { id: first, set: { owner: 'Аня', vitals: { hp: 3 } } }, env).ok);
  const second = await takeHero(d.table, h, []);
  assert.notEqual(second, first);
  assert.deepEqual([d.w.char(first).name, d.w.char(first).owner, d.w.char(first).vitals.hp], ['Гром', 'Аня', 3]);
  assert.deepEqual([d.w.char(second).name, d.w.char(second).owner, d.w.char(second).vitals.hp], ['Гром 2', null, 12]);
  assert.deepEqual(heroesOf(d.store.chars(), h).map((c) => c.id), [first, second]);
  // renamed by the GM and of another class now, he is still the hero taken: the block does not offer him as new
  assert.ok(charPatch(d.w, GM, { id: first, set: { name: 'Тень', ops: [{ op: 'set', set: { class: 'Паладин' } }] } }, env).ok);
  assert.equal(d.w.char(first).class, 'Паладин');
  assert.deepEqual(heroesOf(d.store.chars(), h).map((c) => c.id), [first, second]);
  // one attack deleted: still the hero; a sheet from elsewhere with attacks of the same ids and none of his counters is not
  const less = d.w.char(second).attacks[0].id;
  assert.ok(charPatch(d.w, GM, { id: second, set: { ops: [{ op: 'remove', list: 'attacks', id: less }] } }, env).ok);
  assert.equal(d.w.char(second).attacks.length, h.attacks.length - 1);
  assert.deepEqual(heroesOf(d.store.chars(), h).map((c) => c.id), [first, second]);
  assert.ok(charCreate(d.w, GM, { kind: 'pc', name: 'Страж', init: { ops: h.attacks.map((a) => ({ op: 'add', list: 'attacks', item: { note: '', ...a, prof: true, hit: 0, bonuses: [] } })) } }, env).ok);
  assert.deepEqual(heroesOf(d.store.chars(), h).map((c) => c.id), [first, second]);
  // another character of the same class is not one
  assert.ok(charCreate(d.w, GM, { kind: 'pc', name: 'Гром 3', init: { ops: [{ op: 'set', set: { class: 'Воин' } }] } }, env).ok);
  assert.deepEqual(heroesOf(d.store.chars(), h).map((c) => c.id), [first, second]);
});

test('a hero speaks the language of the table, not of the GM\'s page, and is known in either', async (t) => {
  addWords(EN_GM);
  const d = desk(t, { lang: 'en' });
  const id = await takeHero(d.table, HEROES[0], []);
  const c = d.w.char(id);
  assert.deepEqual([c.name, c.class, c.attacks[0].name, c.vitals.counters[0].name], ['Grom', 'Fighter', 'Longsword', 'Breath']);
  assert.equal(HEROES[0].name, 'Гром', 'the page of the GM names him in its own');
  assert.deepEqual(heroesOf(d.store.chars(), HEROES[0]).map((x) => x.id), [id]);
  assert.deepEqual(heroesOf(d.store.chars(), HEROES[1]), []);
  // the next one is numbered in the language it is made in
  assert.equal(d.w.char(await takeHero(d.table, HEROES[0], [])).name, 'Grom 2');
  // a name of the list of personal links counts, whoever is at the table
  assert.equal(heroName(heroesIn('en')[2], d.store.chars(), ['mio']), 'Bard');
});

test('a hero never bears the name of a player at the table or of an owner', () => {
  const h = HEROES[2];
  assert.equal(heroName(h, [], ['Аня']), 'Мио');
  assert.equal(heroName(h, [], ['мио ']), 'Бард');
  assert.equal(heroName(h, [{ name: 'Тень', owner: 'Мио' }, { name: 'Бард', owner: null }], []), 'Бард 2');
});

/** The block on a page, drawn again whenever it asks. */
function shown(d) {
  const host = document.createElement('div');
  const assigned = [];
  const paint = () => render(html`<div class="top">${block.template(false, 'top')}</div>${block.template(false)}`, host);
  const block = heroesBlock(d.table, { host, assign: (c, done) => (assigned.push([c.id, done]), html`<div class="gm-assign">КОМУ</div>`), place: () => {}, chips: () => ['свободен'] }, paint);
  paint();
  return { host, assigned, block, paint, text: () => host.textContent.replace(/\s+/g, ' '), button: (label) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === label) };
}

test('the block stands open for a table without heroes, asks for the player of the one taken, and is one line the next time', async (t) => {
  const d = desk(t);
  const p = shown(d);
  const seen = [];
  const { prototype } = p.host.constructor;
  const had = prototype.scrollIntoView;
  prototype.scrollIntoView = function () { seen.push(this.textContent.replace(/\s+/g, ' ')); };
  t.after(() => { if (had) prototype.scrollIntoView = had; else delete prototype.scrollIntoView; });
  assert.match(p.text(), /Гром, воин.*Рин, волшебница.*Мио, бард/);
  p.button('Взять').click();
  assert.match(p.text(), /Беру…/);
  for (let i = 0; i < 200 && p.assigned.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(p.assigned.at(-1)[0], [...d.w.chars()][0].id);
  assert.match(p.text(), /уже в кампании · свободен.*КОМУ/);
  dom.flush();
  assert.match(seen.join(), /Гром.*КОМУ/, 'the question is brought in sight with the hero it is about');
  assert.match(p.text(), /Рин, волшебница/, 'still open: the GM takes the next one');
  p.block.shown();
  p.paint();
  assert.match(p.text(), /Рин, волшебница/, 'nor folded in the middle of the question');
  p.assigned.at(-1)[1]();
  assert.doesNotMatch(p.text(), /КОМУ/);
  p.block.shown();
  p.paint();
  assert.equal(p.text().trim(), '▸ Готовые герои');
  p.button('▸ Готовые герои').click();
  assert.match(p.text(), /уже в кампании/);
});

test('the block stands on top of the section until a player has a character, and moves only when the section is opened anew', async (t) => {
  const d = desk(t);
  const p = shown(d);
  const top = () => p.host.querySelector('.top').textContent.replace(/\s+/g, ' ').trim();
  assert.match(top(), /Готовые герои/);
  const id = await takeHero(d.table, HEROES[0], []);
  const env = { now: () => 1, newId: () => 'x', random: () => 0.5, hooks: testHooks() };
  assert.ok(charPatch(d.w, GM, { id, set: { owner: 'Аня' } }, env).ok);
  p.paint();
  assert.match(top(), /Готовые герои/, 'not from under the hand of a GM who gives the heroes out');
  p.block.shown();
  p.paint();
  assert.equal(top(), '');
  assert.equal(p.text().trim(), '▸ Готовые герои', 'over the characters now, in one line');
});

test('each hero is known as itself and as no other of the set, whole and with any one attack gone', async (t) => {
  const d = desk(t);
  const env = { now: () => 1, newId: () => 'x', random: () => 0.5, hooks: testHooks() };
  const whose = (id) => HEROES.filter((h) => heroesOf(d.store.chars(), h).some((c) => c.id === id)).map((h) => h.id);
  for (const h of HEROES) {
    assert.deepEqual(whose(await takeHero(d.table, h, [])), [h.id]);
    for (const gone of h.attacks) {
      const id = await takeHero(d.table, h, []);
      assert.ok(charPatch(d.w, GM, { id, set: { ops: [{ op: 'remove', list: 'attacks', id: gone.id }] } }, env).ok);
      assert.deepEqual(whose(id), [h.id], `${h.id} without ${gone.id}`);
    }
  }
});
