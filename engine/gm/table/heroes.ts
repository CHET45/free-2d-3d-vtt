// «Готовые герои» over «Поставить из персонажей»: three whole characters of the first level (heroes-data.ts) for players who
// come without one. A press on «Взять» makes the character, free for whoever is to play it, and asks at once whom to give
// it to. The abilities it casts come out of the 5e kit with the same press, only those (server/kits.ts `giveAbilities`).
// Nothing of the campaign changes before the press, and what was made is a character like any other from then on.

import { html, nothing } from 'lit-html';
import { defaultFigure, normalizeLook } from '../../../shared/figure.ts';
import { sameName } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import { defaultBar } from '../../../shared/model.ts';
import type { AssetId, BarCell, Id, Item } from '../../../shared/model.ts';
import type { CharCreateReq, SheetOp } from '../../../shared/protocol.ts';
import type { CharGm, CharView } from '../../../shared/view.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { said } from '../said.ts';
import { listedPlayers } from './listed-players.ts';
import { HEROES, heroesIn } from './heroes-data.ts';
import type { Hero, HeroItem } from './heroes-data.ts';
import { t } from '../../../shared/i18n.ts';

export { HEROES } from './heroes-data.ts';

/** The kit the heroes' abilities lie in. */
const KIT = '5e';
/** How long the abilities just written may take to come to this page: the server looks at its folders by itself. */
const ARRIVE_MS = 12_000;

const item = (i: HeroItem): Omit<Item, 'id' | 'by'> => ({
  name: i.name, qty: i.qty ?? 1, where: i.hands ? 'hands' : i.worn ? 'body' : 'bag', worn: i.worn === true, note: i.note ?? '',
  bonuses: [...(i.bonuses ?? [])], attack: null, ability: null, counter: null,
});

/** The whole sheet as one request, so that a hero is there with everything or not at all. `abilities`: those the campaign has by now. */
export function heroRequest(h: Hero, name: string, abilities: readonly Id[], portrait: AssetId | null = null): CharCreateReq {
  const look = { ...normalizeLook({}, h.color), kind: 'figure' as const, scale: h.scale, figure: { ...defaultFigure(h.color), ...h.figure } };
  const cells: BarCell[] = [...h.attacks.map((a) => ({ kind: 'attack', id: a.id }) as const), ...abilities.map((id) => ({ kind: 'technique', id }) as const)];
  const ops: SheetOp[] = [
    // what the GM puts into the bag is read by the player whose hero it becomes
    { op: 'set', set: { level: 1, class: h.class, origin: h.origin, ceAbility: h.casts, bar: { ...defaultBar(), cells }, inventoryVis: 'party', saves: h.stats.map((_, i) => (h.saves.includes(i) ? 1 : 0)) } },
    ...h.skills.map((id): SheetOp => ({ op: 'skill', id, prof: 1 })),
    ...h.attacks.map((a): SheetOp => ({ op: 'add', list: 'attacks', item: { note: '', ...a, prof: true, hit: 0, bonuses: [] } })),
    ...h.features.map((f): SheetOp => ({ op: 'add', list: 'features', item: { name: f.name, when: f.when, text: f.text, source: f.source, counter: f.counter ?? null, bonuses: [...(f.bonuses ?? [])] } })),
    ...h.items.map((i): SheetOp => ({ op: 'add', list: 'items', item: item(i) })),
  ];
  return {
    kind: 'pc', name,
    init: {
      subtitle: h.subtitle, portrait, look, stats: [...h.stats], speed: h.speed, nightSight: h.dark, abilities: [...abilities], vitals: { hp: h.hp, hpMax: h.hp },
      counters: h.counters.map((c) => ({ op: 'add', id: c.id, name: c.name, cur: c.max, max: c.max, reset: c.reset })), ops,
    },
  };
}

/**
 * The characters of the campaign made from this hero, whoever plays them, in the order they came. A hero is known by the
 * ids of its attacks and counters (they come with it and stay when the GM renames them), not by its name or class: those
 * are words of the language it was made in, and the GM is free to change them. One attack may be gone, the GM's own
 * choice; a counter of the hero must be there too, so that a sheet from elsewhere whose attacks happen to be called
 * `longsword` and `handaxe` is not taken for it, and so must an attack or a counter that no other hero of the set has.
 */
export const heroesOf = (chars: readonly CharView[], h: Hero): CharGm[] => chars.filter((c): c is CharGm => {
  if (c.view !== 'gm' || c.kind !== 'pc') return false;
  const attack = (id: string): boolean => c.attacks.some((x) => x.id === id);
  const counter = (id: string): boolean => c.vitals.counters.some((x) => x.id === id);
  const kept = h.attacks.filter((a) => attack(a.id)).length;
  if (kept < Math.max(1, h.attacks.length - 1) || !h.counters.some((k) => counter(k.id))) return false;
  // and something no other hero of the set has: the wizard's dagger and spell slots are the bard's as well
  const others = HEROES.filter((x) => x.id !== h.id);
  return h.attacks.some((a) => attack(a.id) && !others.some((o) => o.attacks.some((x) => x.id === a.id)))
    || h.counters.some((k) => counter(k.id) && !others.some((o) => o.counters.some((x) => x.id === k.id)));
});

/** The name of a new one: the hero's own, the class where a player goes by that name, with a number once it is taken. */
export function heroName(h: Hero, chars: readonly CharView[], players: readonly string[]): string {
  const base = [...players, ...chars.map((c) => c.owner)].some((p) => sameName(p, h.name)) ? h.class : h.name;
  const free = (name: string): boolean => !chars.some((c) => sameName(c.name, name));
  let name = base;
  for (let n = 2; !free(name); n++) name = `${base} ${n}`;
  return name;
}

type Sender = Pick<Table, 'store' | 'toast' | 'upload'>;

/** Those of the hero's abilities the campaign has once the missing ones were asked for. */
async function abilitiesOf(table: Sender, h: Hero): Promise<Id[]> {
  const { store } = table;
  const here = (): Id[] => h.abilities.filter((id) => store.ability(id) !== undefined);
  const missing = h.abilities.filter((id) => store.ability(id) === undefined);
  if (missing.length === 0) return here();
  const res = await fetch('/gm/api/kits/abilities', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: KIT, abilities: missing }) })
    .catch(() => null);
  if (!res?.ok) {
    const { error } = (await res?.json().catch(() => ({}))) ?? {} as { error?: string };
    throw new Error(res ? said(error, res.status) : t('Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.'));
  }
  if (here().length < h.abilities.length) {
    await new Promise<void>((done) => {
      const end = (): void => {
        off();
        clearTimeout(late);
        done();
      };
      const off = store.on(['abilities'], () => {
        if (here().length === h.abilities.length) end();
      });
      const late = setTimeout(end, ARRIVE_MS);
    });
  }
  return here();
}

async function portraitOf(table: Sender, h: Hero): Promise<AssetId | null> {
  const bytes = await fetch(h.picture).then((r) => (r.ok ? r.blob() : null), () => null);
  const up = bytes ? await table.upload(new File([bytes], `hero-${h.id}.webp`, { type: 'image/webp' }), 'image', LIMITS.imageSide.gm) : null;
  // without its picture the hero still plays
  return up?.ok ? up.id : null;
}

/**
 * «Взять»: the id of the new character, or null once the GM was told why there is none. `players`: the names known at the
 * table. The words of the sheet are those of the table's language, whatever language the GM's page shows `of` in.
 */
export async function takeHero(table: Sender, of: Hero, players: readonly string[]): Promise<Id | null> {
  const h = heroesIn(table.store.campaign().lang ?? 'ru').find((x) => x.id === of.id) ?? of;
  try {
    const abilities = await abilitiesOf(table, h);
    const portrait = await portraitOf(table, h);
    const made = await table.store.createChar(heroRequest(h, heroName(h, table.store.chars(), players), abilities, portrait));
    if (!made.ok) throw new Error(errorText(made));
    if (abilities.length < h.abilities.length) table.toast(t('Не все способности героя прочитались: посмотрите «Файлы» в «Настройках» и назначьте их в листе.'));
    return made.id;
  } catch (e) {
    table.toast(t`Не получилось: ${(e as Error).message}`);
    return null;
  }
}

export interface HeroRows {
  /** The section the block stands in. */
  host: Element;
  /** The choice of the player under a hero just taken; `done` closes it. */
  assign(c: CharView, done: () => void, off: boolean): Tpl;
  place(c: CharView): void;
  /** What stands of a character beside its name: who plays it, how many figurines. */
  chips(c: CharView): string[];
}

/**
 * The block. Unfolded while the campaign has no character for a player, one line afterwards; the GM's own press on it wins.
 * It stands on top of the section while no player has a character, and over «Поставить из персонажей» afterwards: where, is
 * judged when the section is opened, so that the block does not leave from under the hand of a GM who gives the heroes out.
 */
export function heroesBlock(table: Table, rows: HeroRows, refresh: () => void) {
  const { store } = table;
  let open: boolean | null = null;
  let top: boolean | null = null;
  let busy: Hero['id'] | null = null;
  /** The character whose player is being chosen. */
  let asking: Id | null = null;
  /** Opens the question. The block stands low in the section: what a press opened under it is brought in sight. */
  const ask = (id: Id): void => {
    asking = id;
    refresh();
    requestAnimationFrame(() => rows.host.querySelector('.gm-heroes .gm-assign')?.closest('.gm-hero')?.scrollIntoView?.({ block: 'nearest' }));
  };

  const take = async (h: Hero): Promise<void> => {
    if (busy !== null) return;
    busy = h.id;
    refresh();
    const id = await takeHero(table, h, [...store.roster().map((r) => r.name), ...listedPlayers(table)]);
    busy = null;
    if (id !== null) ask(id);
    else refresh();
  };

  const row = (h: Hero, off: boolean): Tpl => {
    const mine = heroesOf(store.chars(), h);
    const last = mine.find((c) => c.id === asking) ?? mine.at(-1);
    const wait = off || busy !== null;
    return html`<li class="gm-hero">
      <div class="gm-kit-row"><img src=${h.picture} alt="" width="40" height="40" loading="lazy">
        <span class="gm-kit-name"><b>${last?.name ?? h.name}</b>, ${h.class.toLocaleLowerCase()}<small>${h.subtitle}</small>
          <small>${last ? [t('уже в кампании'), ...rows.chips(last)].join(' · ') : t`1-й уровень · хиты ${h.hp} · Защита ${h.defense}`}</small></span>
        ${last ? nothing : html`<button class="btn primary" type="button" aria-label=${t`Взять: ${h.name}`} ?disabled=${wait} @click=${() => void take(h)}>${busy === h.id ? t('Беру…') : t('Взять')}</button>`}
      </div>
      ${last ? html`<div class="gm-lrow-actions">
        <button class="btn" type="button" ?disabled=${wait} @click=${() => void take(h)}>${busy === h.id ? t('Беру…') : t('Ещё одного')}</button>
        <button class="btn" type="button" ?disabled=${off} aria-expanded=${String(asking === last.id)} @click=${() => {
          if (asking !== last.id) return ask(last.id);
          asking = null;
          refresh();
        }}>${t('Назначить игроку…')}</button>
        <button class="btn" type="button" ?disabled=${off} @click=${() => rows.place(last)}>${t('Поставить')}</button>
      </div>` : nothing}
      ${last && asking === last.id ? rows.assign(last, () => {
        asking = null;
        refresh();
      }, off) : nothing}
    </li>`;
  };

  return {
    /** The section is opened anew: whether the block is unfolded is judged again, unless the GM is in the middle of it. */
    shown(): void {
      if (asking === null && busy === null) open = top = null;
    },
    /** `where`: the place this template is for; the block is drawn in one of the two. */
    template(off: boolean, where: 'top' | 'low' = 'low'): Tpl | typeof nothing {
      if (!off) open ??= !store.chars().some((c) => c.kind === 'pc');
      if (!off) top ??= !store.chars().some((c) => c.kind === 'pc' && c.owner !== null);
      if ((top === true) !== (where === 'top')) return nothing;
      if (asking !== null && !store.char(asking)) asking = null;
      return html`<section class="gm-kit gm-heroes" aria-label=${t('Готовые герои')}>
        <button class="btn link gm-kit-open" type="button" aria-expanded=${String(open === true)} @click=${() => {
          open = open !== true;
          refresh();
        }}>${t`${open ? '▾' : '▸'} Готовые герои`}</button>
        ${open ? html`<p class="gm-note">${t('Персонажи 1-го уровня по SRD 5.1: лист, атаки, способности и вещи готовы, правьте как угодно.')}</p>
          <ul class="gm-tlist">${HEROES.map((h) => row(h, off))}</ul>` : nothing}
      </section>`;
    },
  };
}
