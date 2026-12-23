// «Готовые противники» under the quick NPC: ten sheets with a portrait, attacks and a feature or two, for the evening when
// a fight begins that nobody prepared. The numbers are based on the creatures of the SRD 5.1 (CREDITS.md), the words are our own. An
// opponent becomes a template of the campaign when the GM puts the first figurine down; from then on the sheet is his, and
// the next figurines come from it. The pictures are drawn by publish/draw-opponents.py.

import { html, nothing } from 'lit-html';
import { LIMITS } from '../../../shared/limits.ts';
import type { AssetId, Attack, FeatureWhen } from '../../../shared/model.ts';
import type { SheetOp } from '../../../shared/protocol.ts';
import { normalizeLook } from '../../../shared/figure.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import type { CharGm, CharView } from '../../../shared/view.ts';
import { sameName } from '../../../shared/ids.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { groupTitle, placeTokens } from './place.ts';
import type { PlaceRequest } from './place.ts';

/** Name, stat (0 strength, 1 dexterity), damage, range. */
type Hit = readonly [name: string, stat: number, damage: string, range: string, note?: string];
export interface Opponent {
  id: string; name: string; subtitle: string; color: string; scale: number;
  hp: number; defense: number; speed: number; stats: readonly number[];
  hits: readonly Hit[];
  features: ReadonlyArray<readonly [name: string, when: FeatureWhen, text: string]>;
  picture: string;
}

export const OPPONENTS: readonly Opponent[] = [
  { id: 'bandit', name: 'Разбойник', subtitle: 'Лицо закрыто красным платком, рука на ножнах.', color: '#c8644a', scale: 1, picture: new URL('./kit/bandit.webp', import.meta.url).href,
    hp: 12, defense: 12, speed: 30, stats: [12, 14, 12, 10, 9, 10],
    hits: [['Короткий меч', 1, '1d6+2', '5 фт'], ['Арбалет', 1, '1d8+2', '80/320 фт']],
    features: [['Не за медяки', 'passive', 'Когда падает половина шайки, остальные бегут или торгуются.']] },
  { id: 'archer', name: 'Лучник', subtitle: 'Зелёный капюшон, колчан за плечом.', color: '#5aa34a', scale: 1, picture: new URL('./kit/archer.webp', import.meta.url).href,
    hp: 13, defense: 14, speed: 30, stats: [11, 16, 11, 11, 13, 10],
    hits: [['Длинный лук', 1, '1d8+3', '150/600 фт'], ['Нож', 1, '1d4+3', '5 фт']],
    features: [['Отход', 'bonus', 'Отходит на половину скорости, и противник рядом не успевает ударить вслед.']] },
  { id: 'guard', name: 'Стражник', subtitle: 'Стальной шлем, копьё и служебный знак.', color: '#3d7dd6', scale: 1, picture: new URL('./kit/guard.webp', import.meta.url).href,
    hp: 16, defense: 16, speed: 30, stats: [14, 11, 13, 10, 11, 10],
    hits: [['Копьё', 0, '1d6+2', '5 фт', 'Можно метнуть на 20/60 фт.']],
    features: [['Плечом к плечу', 'passive', 'Пока рядом стоит другой стражник, у обоих Защита на 1 выше. Прибавьте сами.']] },
  { id: 'cultist', name: 'Культист', subtitle: 'Из-под капюшона видны только глаза.', color: '#8a5cd6', scale: 1, picture: new URL('./kit/cultist.webp', import.meta.url).href,
    hp: 10, defense: 12, speed: 30, stats: [10, 13, 10, 10, 12, 13],
    hits: [['Кривой кинжал', 1, '1d4+1', '5 фт'], ['Тёмный шёпот', 5, '1d8', '60 фт', 'Урон психический.']],
    features: [['Фанатик', 'passive', 'Преимущество на спасброски от страха и очарования.']] },
  { id: 'wolf', name: 'Волк', subtitle: 'Серый, поджарый, с жёлтыми глазами.', color: '#8a8378', scale: 0.8, picture: new URL('./kit/wolf.webp', import.meta.url).href,
    hp: 12, defense: 13, speed: 40, stats: [13, 15, 12, 3, 13, 6],
    hits: [['Укус', 1, '1d6+2', '5 фт', 'Цель спасается Силой со Сл 11 или падает.']],
    features: [['Стая', 'passive', 'Преимущество на атаку, если рядом с целью стоит другой волк.'], ['Чутьё', 'passive', 'Преимущество на проверки Восприятия по слуху и запаху.']] },
  { id: 'rat', name: 'Гигантская крыса', subtitle: 'Величиной с собаку, усы дрожат.', color: '#e0a030', scale: 0.6, picture: new URL('./kit/rat.webp', import.meta.url).href,
    hp: 7, defense: 12, speed: 30, stats: [7, 15, 11, 3, 11, 4],
    hits: [['Укус', 1, '1d4+2', '5 фт']],
    features: [['Гниль на зубах', 'passive', 'Укушенный спасается Телосложением со Сл 10 после боя: при провале до отдыха его мутит.']] },
  { id: 'spider', name: 'Паук-великан', subtitle: 'На спине красный знак, лапы в палец толщиной.', color: '#d64545', scale: 1.4, picture: new URL('./kit/spider.webp', import.meta.url).href,
    hp: 27, defense: 14, speed: 30, stats: [14, 16, 12, 2, 11, 4],
    hits: [['Ядовитый укус', 1, '1d8+3', '5 фт', 'И ещё 2d6 ядом; спасбросок Телосложения со Сл 11 — половина.']],
    features: [['Паутина', 'action', 'Раз в несколько раундов: цель до 30 фт спасается Ловкостью со Сл 12 или опутана, пока не вырвется.'], ['По стенам', 'passive', 'Лазает по стенам и потолку.']] },
  { id: 'skeleton', name: 'Скелет', subtitle: 'В глазницах горят голубые огоньки.', color: '#2fa5a0', scale: 1, picture: new URL('./kit/skeleton.webp', import.meta.url).href,
    hp: 14, defense: 13, speed: 30, stats: [11, 15, 14, 6, 8, 5],
    hits: [['Ржавый меч', 1, '1d6+2', '5 фт'], ['Короткий лук', 1, '1d6+2', '80/320 фт']],
    features: [['Кости', 'passive', 'Дробящее оружие бьёт вдвое сильнее, яд и усталость не берут.']] },
  { id: 'ghoul', name: 'Упырь', subtitle: 'Бледный, острозубый, пахнет сырой землёй.', color: '#5aa34a', scale: 1, picture: new URL('./kit/ghoul.webp', import.meta.url).href,
    hp: 24, defense: 12, speed: 30, stats: [14, 15, 11, 7, 10, 6],
    hits: [['Когти', 1, '2d4+2', '5 фт', 'Цель спасается Телосложением со Сл 10 или парализована до конца своего хода.'], ['Укус', 1, '2d6+2', '5 фт']],
    features: [['Голод', 'passive', 'Бросается на того, кто уже лежит, если его не отвлечь.']] },
  { id: 'ogre', name: 'Огр', subtitle: 'Вдвое выше человека, с клыками и дубиной.', color: '#c8644a', scale: 1.8, picture: new URL('./kit/ogre.webp', import.meta.url).href,
    hp: 56, defense: 11, speed: 40, stats: [19, 8, 16, 5, 7, 7],
    hits: [['Дубина', 0, '2d8+4', '10 фт'], ['Бросок камня', 0, '2d6+4', '30/120 фт']],
    features: [['Туго соображает', 'passive', 'Помеха на спасброски Интеллекта и на проверки против обмана.']] },
];

/** What of the sheet a creation does not take: the attacks, the features and the Defense where it is not 10 + Dexterity. */
export function sheetOps(o: Opponent): SheetOp[] {
  const attack = ([name, stat, damage, range, note = '']: Hit): Omit<Attack, 'id'> => ({ name, stat, prof: true, hit: 0, damage, range, note, bonuses: [] });
  const bare = 10 + Math.floor((o.stats[1] - 10) / 2);
  return [
    ...o.hits.map((h): SheetOp => ({ op: 'add', list: 'attacks', item: attack(h) })),
    ...o.features.map(([name, when, text]): SheetOp => ({ op: 'add', list: 'features', item: { name, when, text, source: 'other', counter: null, bonuses: [] } })),
    ...(o.defense === bare ? [] : [{ op: 'override', key: 'defense', value: o.defense } as const]),
  ];
}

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
    init: { subtitle: o.subtitle, portrait, look, stats: [...o.stats], speed: o.speed, vitals: { hp: o.hp, hpMax: o.hp } },
  });
  if (!made.ok) {
    table.toast(`Не получилось: ${errorText(made)}`);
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
    async commit(points) {
      const id = templateOf(store.chars(), o)?.id ?? await (making ??= make(table, o).finally(() => { making = null; }));
      if (id === null) return;
      const res = await store.addTokens({ char: id, at: points, hidden: hidden() });
      if (!res.ok) table.toast(`Не получилось: ${errorText(res)}`);
    },
  };
}

const COUNT_MAX = 12;

/** «Готовые противники»: folded until asked for. `hidden`: «Скрытно» of the form above, which these obey too. */
export function kitBlock(table: Table, hidden: () => boolean, refresh: () => void): (off: boolean) => Tpl {
  let open = false;
  let count = 1;
  const step = (by: number): void => {
    count = Math.min(COUNT_MAX, Math.max(1, count + by));
    refresh();
  };
  const row = (o: Opponent, off: boolean): Tpl => html`<li class="gm-kit-row" title=${o.subtitle}>
    <img src=${o.picture} alt="" width="32" height="32">
    <span class="gm-kit-name">${o.name}<small>хиты ${o.hp} · Защита ${o.defense}</small></span>
    <button class="btn" type="button" aria-label=${`Поставить: ${o.name}`} ?disabled=${off}
      @click=${() => placeTokens(table, opponentRequest(table, o, count, hidden))}>Поставить</button></li>`;
  return (off) => html`<section class="gm-kit" aria-label="Готовые противники">
    <button class="btn link gm-kit-open" type="button" aria-expanded=${String(open)} @click=${() => {
      open = !open;
      refresh();
    }}>${open ? '▾' : '▸'} Готовые противники</button>
    ${open ? html`<div class="gm-quick-row"><span class="gm-note">Лист с атаками готов, правьте как угодно. Сколько ставить:</span>
        <span class="stepper gm-count">
          <button type="button" class="icon-btn small" aria-label="Убавить" ?disabled=${off || count <= 1} @click=${() => step(-1)}>−</button>
          <b role="status">${count}</b>
          <button type="button" class="icon-btn small" aria-label="Прибавить" ?disabled=${off || count >= COUNT_MAX} @click=${() => step(1)}>+</button>
        </span></div>
      <ul class="gm-tlist">${OPPONENTS.map((o) => row(o, off))}</ul>` : nothing}
  </section>`;
}
