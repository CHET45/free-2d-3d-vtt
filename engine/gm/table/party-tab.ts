// The console's section «Партия» (the approved mockup's #g-party; spec «Экран ведущего»): the table
// of the party — character and player, hit points with «−» and «+» and a number typed after a press on them, Защита, passive Perception, cursed energy — a row per
// player character, then a row per player with no character (a name on the line). The numbers are the server's (`calc`
// of the GM's view, shared/sheet-calc.ts); the page computes none. Players act freely: no column of
// who may act, no permission out of turn. Under the table stands «Попросить бросок» (roll-asks.ts).

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { energyCounter } from '../../../shared/cursed-energy.ts';
import { sameName } from '../../../shared/ids.ts';
import { ofPlayers } from '../../../shared/model.ts';
import type { Counter, DeathSaves, Id } from '../../../shared/model.ts';
import { deathSavesShown } from '../../../shared/rest.ts';
import type { Hp } from '../../../shared/view.ts';
import { energyOn } from '../../table/state/magic.ts';
import { defenseOf, defenseTokens, hasSheet, hpPercent } from '../../table/state/read.ts';
import type { TableStore } from '../../table/state/store.ts';
import type { Table } from '../../table/table.ts';
import { deathEnd } from '../../table/ui/conditions.ts';
import { openHpPop } from '../../table/ui/hp-pop.ts';
import { hpStep } from '../../table/ui/parts.ts';
import { mountView } from '../../table/ui/view.ts';
import type { GmTab } from '../console.ts';
import { createRollAsks } from './roll-asks.ts';
import { joinOffer, lateOffer, rollOffer, sendTurn } from './turn-queue.ts';
import { t } from '../../../shared/i18n.ts';

export interface PartyRow {
  name: string;
  /** Has a screen open now. */
  online: boolean;
  /** The characters this name owns, with the figurine this page holds of each; null: none on the scene. */
  chars: Array<{ id: Id; name: string; token: Id | null }>;
}

/** One row per player, by name key: every name on the line, every owner of a character, a ready one given to him too. */
export function partyRows(store: TableStore): PartyRow[] {
  const rows: PartyRow[] = [];
  const row = (name: string): PartyRow => {
    let r = rows.find((x) => sameName(x.name, name));
    if (!r) {
      r = { name, online: false, chars: [] };
      rows.push(r);
    }
    return r;
  };
  for (const r of store.roster()) if (r.screens > 0) row(r.name).online = true;
  for (const c of store.chars()) {
    if (c.owner) row(c.owner).chars.push({ id: c.id, name: c.name, token: store.tokensOf(c.id)[0]?.id ?? null });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/** A line of the table: a player character, or (`char` null) a player with none. */
export interface PartyLine {
  char: Id | null;
  name: string;
  /** The player; null for a character nobody owns. */
  owner: string | null;
  online: boolean;
  token: Id | null;
  hp: Hp | null;
  /** The marks of the death saves at 0 hit points and below; null above. */
  death: DeathSaves | null;
  defense: number | null;
  passive: number | null;
  /** «cur/max» of the counter of cursed energy, null when the sheet has none. */
  ce: string | null;
}

const counterText = (c: Counter): string => (c.max === null ? String(c.cur) : `${c.cur}/${c.max}`);

/** The table of «Партия»: the player characters by name, then the players with none, as partyRows orders them. */
export function partyLines(store: TableStore): PartyLine[] {
  const online = (name: string | null) => name !== null && store.roster().some((r) => r.screens > 0 && sameName(r.name, name));
  const lines: PartyLine[] = [];
  for (const c of store.chars()) {
    if (!ofPlayers(c)) continue;
    const token = store.tokensOf(c.id)[0]?.id ?? null;
    const sheet = hasSheet(c) ? c : null;
    const ce = sheet ? energyCounter(store.countersOf({ char: c.id, token: null })) : null;
    const hp = store.hpOf({ char: c.id, token: null });
    lines.push({
      char: c.id, name: c.name, owner: c.owner, online: online(c.owner), token, hp,
      death: sheet && hp && deathSavesShown(hp.hp) ? sheet.deathSaves ?? { ok: 0, fail: 0 } : null,
      defense: sheet ? defenseOf(sheet, defenseTokens(sheet, store.tokensOf(c.id), token)).value : null,
      passive: sheet?.calc?.passive.value ?? null,
      ce: ce ? counterText(ce) : null,
    });
  }
  lines.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  for (const r of partyRows(store)) {
    if (r.chars.length > 0) continue;
    lines.push({ char: null, name: r.name, owner: r.name, online: r.online, token: null, hp: null, death: null, defense: null, passive: null, ce: null });
  }
  return lines;
}

const NOTE = t('Игроки действуют свободно: бой идёт по раундам, длительные эффекты считаются кнопкой «Следующий раунд». Броски, лист, линейка и метка доступны всегда.');
const percent = (share: number) => `${(share * 100).toFixed(1)}%`;
const step = (e: MouseEvent): number => (e.shiftKey ? 5 : 1);

export function mountPartyTab(tab: GmTab, table: Table): { dispose(): void } {
  const { store } = table;
  let visible = false;

  /** A name opens the character's sheet (spec «Экран ведущего») and flies to its figurine when it has one (spec, camera). */
  const open = (char: Id, token: Id | null): void => {
    if (token !== null) {
      store.select(token);
      table.focusToken(token);
    }
    table.openSheet({ char, token });
  };

  const who = (l: PartyLine): string => {
    if (l.owner === null) return t('без игрока');
    const where = l.online ? t('на связи') : t('не в сети');
    return l.char === null ? t`персонажа нет · ${where}` : `${l.owner} · ${where}`;
  };

  const deathNote = (d: DeathSaves) => {
    const end = deathEnd(d);
    return html`<div class=${`pt-death${d.fail > d.ok && end ? ' pt-dead' : ''}`}>${t`Спасброски от смерти: успехи ${d.ok}, провалы ${d.fail}`}${end ? ` · ${end}` : ''}</div>`;
  };
  // the third mark of a kind is told to the GM wherever he looks; what it means is his to say
  const ended = new Map<Id, string>();
  const watchDeath = (told: boolean): void => {
    const now = partyLines(store).filter((l) => l.char !== null && l.death !== null);
    for (const l of now) {
      const end = deathEnd(l.death as DeathSaves);
      if (end && told && ended.get(l.char as Id) !== end) table.toast((l.death as DeathSaves).ok >= 3 ? t`${l.name}: третий успех, стабилен` : t`${l.name}: третий провал спасброска от смерти`);
      ended.set(l.char as Id, end);
    }
    for (const id of ended.keys()) if (!now.some((l) => l.char === id)) ended.delete(id);
  };
  let known = store.phase() === 'ready';
  if (known) watchDeath(false);
  const offDeath = store.on(['chars', 'phase'], () => {
    const ready = store.phase() === 'ready';
    if (ready) watchDeath(known);
    known = ready;
  });

  /** A press on the numbers: the same window as on the bottom panel, a number and then damage, healing or temporary points. */
  const typeHp = (who: { char: Id; token: null }) => (e: Event): void => {
    const at = e.currentTarget as Element;
    const { pop } = table.ctx.ui.shell;
    if (pop.isOpen(at)) pop.close();
    else openHpPop(table, at, who);
  };

  /** The mockup's .mini with its buttons: «−», the bar under «hp / max», «+». */
  const mini = (l: PartyLine, hp: Hp, off: boolean) => {
    const one = { char: l.char as Id, token: null };
    return html`<span class="pt-mini">
      <button type="button" aria-label=${t`Убавить хиты: ${l.name}`} title=${t('−1, с Shift −5')} ?disabled=${off} @click=${(e: MouseEvent) => hpStep(table, one, -step(e))}>−</button>
      <i style=${`width:${percent(hpPercent(hp))}`}></i><button type="button" class="pt-hp" aria-haspopup="dialog" aria-label=${t`Урон или лечение числом: ${l.name}`}
        title=${hp.hpTemp > 0 ? t`Урон или лечение числом. Временных хитов: ${hp.hpTemp}` : t('Урон или лечение числом')} ?disabled=${off} @click=${typeHp(one)}><span>${hp.hp} / ${hp.hpMax}</span></button>
      <button type="button" aria-label=${t`Прибавить хиты: ${l.name}`} title=${t('+1, с Shift +5')} ?disabled=${off} @click=${(e: MouseEvent) => hpStep(table, one, step(e))}>+</button>
    </span>`;
  };

  /** Where a fight by turns begins, the same as «Порядок ходов» of «Инструменты»; it ends on the round bar (fight-end.ts). */
  const turns = (off: boolean) => {
    const on = store.turn()?.queue !== undefined;
    return html`<div class="gm-item pt-turns"><p class="gm-note">${on
      ? t('Бой идёт по порядку ходов. На полосе раунда «Список» добавляет противников, «Закончить бой» его завершает.')
      : t('Начинается бой? Включите порядок ходов: фигурки игроков встанут в него сами, остальных, кроме скрытых, добавит одна кнопка.')}</p>
      ${on ? html`${joinOffer(table, 'btn')}${rollOffer(table, 'btn')}${lateOffer(table, 'btn')}` : html`<button class="btn" type="button" ?disabled=${off} @click=${() => void sendTurn(table, { kind: 'queue', on: true })}>${t('Включить порядок ходов')}</button>`}</div>`;
  };

  const asks = createRollAsks(table, () => partyRows(store), () => view.refresh());

  const view = mountView(tab.body, store, ['roster', 'chars', 'tokens', 'settings', 'campaign', 'phase', 'turn'], () => {
    const off = store.phase() !== 'ready';
    const lines = partyLines(store);
    if (lines.length === 0) return html`<p class="gm-empty">${t('Игроков пока нет: они появятся, когда зайдут по ссылке или получат персонажа')}</p>${turns(off)}`;
    const dash = html`<span class="mut">—</span>`;
    const energy = energyOn(store);
    return html`<table class="pt-table">
      <tr><th>${t('Персонаж')}</th><th>${t('Хиты')}</th><th>${t('Защ.')}</th><th>${t('Воспр.')}</th>${energy ? html`<th>${t('ПЭ')}</th>` : nothing}</tr>
      ${repeat(lines, (l) => l.char ?? `name:${l.name}`, (l) => html`<tr class="pt-row" data-char=${l.char ?? nothing} data-name=${l.owner ?? nothing}>
        <td>${l.char === null
          ? html`<b class="pt-name">${l.name}</b>`
          : html`<button class="pt-char" type="button" title=${l.token === null ? t('Открыть лист. Фигурки нет на сцене') : t('Открыть лист и навести камеру')}
              @click=${() => open(l.char as Id, l.token)}>${l.name}</button>`}<div class="mut pt-who">${who(l)}</div>${l.death ? deathNote(l.death) : nothing}</td>
        <td>${l.hp ? mini(l, l.hp, off) : dash}</td>
        <td>${l.defense ?? dash}</td>
        <td>${l.passive ?? dash}</td>
        ${energy ? html`<td>${l.ce ?? dash}</td>` : nothing}
      </tr>`)}
    </table>
    ${asks.block()}
    ${turns(off)}
    ${store.turn()?.queue === undefined ? html`<div class="mut sm pt-note">${NOTE}</div>` : nothing}`;
  }, () => visible);

  tab.onShow(() => {
    visible = true;
    view.refresh();
  });
  tab.onHide(() => {
    visible = false;
  });
  return {
    dispose() {
      offDeath();
      view.dispose();
    },
  };
}
