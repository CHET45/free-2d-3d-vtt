// «Готовые противники» under the quick NPC: sheets with a portrait, attacks and a feature or two (bestiary.ts, challenge 1/8 to
// 5), for the evening when a fight begins that nobody prepared. An opponent becomes a template of the campaign when the GM puts
// the first figurine down; from then on the sheet is his, and the next figurines come from it.

import { html, nothing } from 'lit-html';
import { LIMITS } from '../../../shared/limits.ts';
import type { AssetId, Attack } from '../../../shared/model.ts';
import type { SheetOp } from '../../../shared/protocol.ts';
import { normalizeLook } from '../../../shared/figure.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import type { CharGm, CharView } from '../../../shared/view.ts';
import { sameName } from '../../../shared/ids.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { groupTitle, placeTokens } from './place.ts';
import type { PlaceRequest } from './place.ts';
import { t } from '../../../shared/i18n.ts';
import { textTag } from '../../../shared/ids.ts';
import { OPPONENTS, crValue, profOf } from './bestiary.ts';
import type { Hit, Opponent } from './bestiary.ts';

export { OPPONENTS } from './bestiary.ts';
export type { Opponent } from './bestiary.ts';

/** The opponents in the order of the list: by challenge, then as the bestiary has them. */
export const byChallenge = (list: readonly Opponent[]): Opponent[] =>
  list.map((o, i) => ({ o, i })).sort((a, b) => crValue(a.o.cr) - crValue(b.o.cr) || a.i - b.i).map(({ o }) => o);

/** Whose name holds the asked text, or whose challenge it is («1/4»). */
export function findOpponents(list: readonly Opponent[], query: string): Opponent[] {
  const q = query.trim().toLocaleLowerCase();
  return q ? list.filter((o) => o.name.toLocaleLowerCase().includes(q) || o.cr === q) : [...list];
}

const hitId = (i: number): string => `hit-${i + 1}`;

/** What of the sheet a creation does not take: attacks (on the bottom panel at once: a press in the fight), features, proficiencies, and the Defense where it is not 10 + Dexterity. */
export function sheetOps(o: Opponent): SheetOp[] {
  // a fresh sheet is of level 1: proficiency 2. The rest of the stat block's bonus is the attack's own addition
  const prof = profOf(o);
  const attack = ([name, stat, toHit, damage, range, note = '']: Hit): Omit<Attack, 'id'> =>
    ({ name, stat, prof: true, hit: toHit - prof - Math.floor((o.stats[stat] - 10) / 2), damage, range, note, bonuses: [] });
  const bare = 10 + Math.floor((o.stats[1] - 10) / 2);
  return [
    ...(prof === 2 ? [] : [{ op: 'override', key: 'prof', value: prof } as const]),
    ...Object.entries(o.skills ?? {}).map(([id, p]): SheetOp => ({ op: 'skill', id, prof: p })),
    ...(o.saves ? [{ op: 'set', set: { saves: o.stats.map((_, i) => (o.saves?.includes(i) ? 1 : 0)) } } as const] : []),
    ...o.hits.flatMap((h, i): SheetOp[] => [
      { op: 'add', list: 'attacks', item: { id: hitId(i), ...attack(h) } },
      { op: 'cell', at: i, cell: { kind: 'attack', id: hitId(i) }, was: null },
    ]),
    ...o.features.map(([name, when, text]): SheetOp => ({ op: 'add', list: 'features', item: { name, when, text, source: 'other', counter: null, bonuses: [] } })),
    ...(o.defense === bare ? [] : [{ op: 'override', key: 'defense', value: o.defense } as const]),
  ];
}

/** The GM's note of a new opponent: what of the stat block the sheet has no field for. */
export const sensesNote = (o: Opponent): string =>
  [t`Опасность ${o.cr}.`, t`Пассивное Восприятие ${o.passive}.`, ...(o.blind ? [t`Слепое зрение ${o.blind} фт.`] : [])].join(' ');

/**
 * The campaign's own template of this opponent, whatever the GM has changed on it but the name. One without an attack is a
 * bare quick NPC that happens to be called so: the GM asked for a ready sheet, not for that one.
 */
export const templateOf = (chars: readonly CharView[], o: Opponent): CharGm | undefined =>
  chars.find((c): c is CharGm => c.view === 'gm' && c.kind === 'npc' && !c.unique && c.attacks.length > 0 && sameName(c.name, o.name));

type Sender = Pick<Table, 'store' | 'toast' | 'upload'>;

async function make(table: Sender, o: Opponent): Promise<CharGm['id'] | null> {
  const bytes = await fetch(o.picture).then((r) => (r.ok ? r.blob() : null), () => null);
  const up = bytes ? await table.upload(new File([bytes], `${o.id}.webp`, { type: 'image/webp' }), 'image', LIMITS.imageSide.gm) : null;
  // without its picture the opponent still fights
  const portrait: AssetId | null = up?.ok ? up.id : null;
  const look = { ...normalizeLook({}, o.color), scale: o.scale };
  const made = await table.store.createChar({
    kind: 'npc', name: o.name,
    init: { subtitle: o.subtitle, portrait, look, stats: [...o.stats], speed: o.speed, nightSight: o.dark,
      gmNotes: { base: textTag(''), text: sensesNote(o) }, vitals: { hp: o.hp, hpMax: o.hp } },
  });
  if (!made.ok) {
    table.toast(t`Не получилось: ${errorText(made)}`);
    return null;
  }
  table.store.patchChar(made.id, { ops: sheetOps(o) });
  return made.id;
}

/** What the place mode gets: nothing is made before the click on the map, so Escape leaves nothing behind. */
export function opponentRequest(table: Sender, o: Opponent, count: number, hidden: () => boolean): PlaceRequest {
  const { store } = table;
  /** Being made: a second click before the server answers must not make a second template. */
  let making: Promise<string | null> | null = null;
  return {
    title: groupTitle(o.name, count),
    color: o.color,
    look: templateOf(store.chars(), o)?.look ?? { ...normalizeLook({}, o.color), scale: o.scale },
    count,
    hidden,
    async commit(points) {
      const unseen = hidden();
      const id = templateOf(store.chars(), o)?.id ?? await (making ??= make(table, o).finally(() => { making = null; }));
      if (id === null) return;
      const res = await store.addTokens({ char: id, at: points, hidden: unseen });
      if (!res.ok) table.toast(t`Не получилось: ${errorText(res)}`);
    },
  };
}

const COUNT_MAX = 12;

/** «Готовые противники»: folded until asked for. `hidden`: «Скрытно» of the form above, which these obey too; `box`: the same box once more, the form may be scrolled away. */
export function kitBlock(table: Table, hidden: () => boolean, box: (off: boolean) => Tpl, refresh: () => void): (off: boolean) => Tpl {
  let open = false;
  let count = 1;
  let query = '';
  const sorted = byChallenge(OPPONENTS);
  const step = (by: number): void => {
    count = Math.min(COUNT_MAX, Math.max(1, count + by));
    refresh();
  };
  const row = (o: Opponent, off: boolean): Tpl => html`<li class="gm-kit-row" title=${o.subtitle}>
    <img src=${o.picture} alt="" width="32" height="32" loading="lazy">
    <span class="gm-kit-name">${o.name}<small>${t`опасность ${o.cr} · хиты ${o.hp} · Защита ${o.defense}`}</small></span>
    <button class="btn" type="button" aria-label=${t`Поставить: ${o.name}`} ?disabled=${off}
      @click=${() => placeTokens(table, opponentRequest(table, o, count, hidden))}>${t('Поставить')}</button></li>`;
  const list = (off: boolean): Tpl => {
    const found = findOpponents(sorted, query);
    return html`<input class="inp gm-kit-find" type="search" autocomplete="off" placeholder=${t('Найти: имя или опасность')}
        aria-label=${t('Найти противника')} .value=${query} @input=${(e: Event) => {
          query = (e.currentTarget as HTMLInputElement).value;
          refresh();
        }}>
      ${found.length > 0 ? html`<ul class="gm-tlist gm-kit-list">${found.map((o) => row(o, off))}</ul>` : html`<p class="gm-empty">${t('Ничего не нашлось.')}</p>`}`;
  };
  return (off) => html`<section class="gm-kit" aria-label=${t('Готовые противники')}>
    <button class="btn link gm-kit-open" type="button" aria-expanded=${String(open)} @click=${() => {
      open = !open;
      refresh();
    }}>${t`${open ? '▾' : '▸'} Готовые противники`}</button>
    ${open ? html`<div class="gm-quick-row"><span class="gm-note">${t('Лист с атаками готов, правьте как угодно. Сколько ставить:')}</span>
        ${box(off)}
        <span class="stepper gm-count">
          <button type="button" class="icon-btn small" aria-label=${t('Убавить')} ?disabled=${off || count <= 1} @click=${() => step(-1)}>−</button>
          <b role="status">${count}</b>
          <button type="button" class="icon-btn small" aria-label=${t('Прибавить')} ?disabled=${off || count >= COUNT_MAX} @click=${() => step(1)}>+</button>
        </span></div>
      ${list(off)}` : nothing}
  </section>`;
}
