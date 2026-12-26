// What the GM does from the card of a place of a 3D scene: the players' cameras are called to it, and the party is brought
// there, each on a spot of the floor round it (the rule of the entrance, engine/net/party.ts).

import type { Id } from '../../shared/model.ts';
import { t } from '../../shared/i18n.ts';
import { groundOf, spotsRound, type Ground } from '../net/party.ts';
import type { Place } from '../scene.ts';
import type { Table3D } from '../table/stage3d.ts';
import { el } from '../ui.ts';

/** The figurines that go: one of each player's character, as with the table to another scene (server/party.ts); the hidden ones last. */
export function partyHere({ store }: Pick<Table3D, 'store'>): Id[] {
  const of = new Map<Id, { id: Id; hidden: boolean }>();
  const hidden = (x: { hidden?: boolean }): boolean => x.hidden === true;
  for (const k of [...store.tokens()].sort((a, b) => Number(hidden(a)) - Number(hidden(b)))) {
    const c = store.charOf(k.id);
    if (c?.view === 'gm' && c.unique && c.owner && k.summon === undefined && !of.has(c.id)) of.set(c.id, { id: k.id, hidden: hidden(k) });
  }
  return [...of.values()].map((x) => x.id);
}

/** The buttons under what is told of a place. */
export function placeActions(table: Table3D, place: Place, o: { look(): void; toast(text: string): void; ground?: Ground }): HTMLElement {
  const { ctx, store } = table;
  const box = el('div', 'gm-tools');
  const look = el('button', 'btn', t('Показать игрокам'));
  look.title = t('Перевести камеры всех игроков на это место');
  look.addEventListener('click', o.look);
  const bring = el('button', 'btn', t('Перенести отряд сюда'));
  bring.title = t('Фигурки персонажей игроков встанут вокруг этого места');
  bring.addEventListener('click', () => {
    const ids = partyHere(table);
    if (ids.length === 0) return o.toast(t('На сцене нет фигурок игроков'));
    const home = ctx.groundBelow(place.target, undefined, { feet: true });
    if (!home) return o.toast(t`Под местом «${place.name}» нет пола`);
    const size = (id: Id): number => store.charOf(id)?.look?.scale ?? 1;
    const there = store.tokens().filter((k) => !k.hidden && !ids.includes(k.id)).map((k) => ({ p: k.p, size: size(k.id) }));
    const spots = spotsRound([home.x, home.y, home.z], ids.map(size), there, o.ground ?? groundOf(ctx));
    store.asStep(() => ids.forEach((id, i) => store.drop(id, spots[i], store.token(id)!.ry, [0, 1, 0])));
    o.toast(t`Отряд перенесён: «${place.name}»`);
  });
  box.append(look, bring);
  return box;
}
