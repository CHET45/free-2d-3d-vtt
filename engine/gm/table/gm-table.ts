// The GM's part of the table: the sections «Партия», «Фигурки» (the characters' list under the figurines), «Игроки»
// (the players with their characters, players-list.ts, and the sheets switch, beside what net.ts puts there), «Музыка» and
// «Настройки» (the file problems, the fog of war, the version line), and the GM's chip in the bottom panel and blocks in
// the sheet of the HUD.

import './gm-table.css';
import { PROTOCOL } from '../../../shared/protocol.ts';
import type { Table } from '../../table/table.ts';
import type { GmShell } from '../console.ts';
import { mountCastDamage } from './cast-damage.ts';
import { mountFallTold } from './fall-told.ts';
import { mountHitDamage } from './hit-damage.ts';
import { mountGiftBack } from './gift-back.ts';
import { gmFigurineRows, gmVitalsChip } from './card-gm.ts';
import { mountKeySheet } from './keys.ts';
import { mountCampaignTitle, mountDiagonal, mountEnergySwitch, mountLangPick, mountPlayerRights, mountStatLabels, mountTableLang, mountWealthTexts } from './campaign-rules.ts';
import { mountCampaignSession } from './campaign-session.ts';
import { watchListedPlayers } from './listed-players.ts';
import { mountPartyTab } from './party-tab.ts';
import { hideCode } from '../link-code.ts';
import { noteHelper } from './helper-notice.ts';
import { mountPlayersList } from './players-list.ts';
import { mountProblems } from './problems.ts';
import { defectsTab } from './defects-tab.ts';
import { mountNewVersion } from './new-version.ts';
import { mountServerLog } from './server-log.ts';
import { mountPictures, pictureChoice } from './pictures.ts';
import { mountShowPicture } from './show-picture.ts';
import { mountSoundTab } from './sound-tab.ts';
import { mountStorage } from './storage.ts';
import { mountWorkshopDesk, workshopRow } from './workshop-desk.ts';
import { gmSheetExtra } from './sheet-gm.ts';
import { mountPause, mountSwitches } from './switches.ts';
import { mountEncounters } from './encounters.ts';
import { mountFigurines } from './tokens-tab.ts';
import { mountTurnQueue } from './turn-queue.ts';
import { t } from '../../../shared/i18n.ts';

/** Where the GM page's network parts go (net.ts): they need the link, which the table does not hold. */
export interface GmTableHosts {
  /** In «Игроки», first: who is online and the players' link. */
  players: HTMLElement;
  /** In «Настройки», under the file problems: the network block. */
  settings: HTMLElement;
}

function div(cls: string, text = ''): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  if (text) d.textContent = text;
  return d;
}

/** The line at the foot of «Настройки»: which page this is and the protocol it speaks with the server. */
export const versionLine = (): string => t`Версия ведущего · протокол ${PROTOCOL}`;

/** Adds «Партия», «Фигурки», «Игроки», «Музыка» and «Настройки», fills vitalsChip and sheetExtra; no abilities section. */
export interface GmTableOptions {
  /** The block «Туман войны» of «Настройки» (3D: the fog by the characters' sight, engine/gm/fog.ts); left out without it. */
  fog?(host: HTMLElement, table: Table): void;
}

export function attachGmTable(table: Table, shell: GmShell, o: GmTableOptions = {}): GmTableHosts {
  watchListedPlayers(table);
  mountPartyTab(shell.addTab({ id: 'party', label: t('Партия'), title: t('Партия: хиты, Защита, пассивное Восприятие') }), table);
  const figurines = shell.addTab({ id: 'tokens', label: t('Фигурки') });
  mountFigurines(figurines, table, workshopRow);
  // here and not in mountFigurines: the workshop shows that part too, and it has no server to ask
  const archives = div('gm-part');
  figurines.body.insertBefore(archives, figurines.body.lastElementChild);
  mountWorkshopDesk(archives, table, figurines);
  const encounters = div('gm-part');
  figurines.body.insertBefore(encounters, figurines.body.querySelector('.gm-figs'));
  mountEncounters(encounters, table, shell);

  const players = shell.addTab({ id: 'players', label: t('Игроки') });
  const playersNet = div('gm-part gm-players-net');
  const list = div('gm-part gm-players-part');
  const sheets = div('gm-part gm-switches');
  const rights = div('gm-part');
  players.body.append(playersNet, list, sheets, rights);
  const playersList = mountPlayersList(list, table, (text) => players.setBadge(text, 'warn'));
  players.onHide(() => {
    hideCode();
    playersList.hidden();
  });
  mountSwitches(sheets, table);
  mountPause(table);
  mountPlayerRights(rights, table);

  mountSoundTab(shell.addTab({ id: 'sound', label: t('Музыка'), title: t('Музыка и фон для всех') }), table);

  const settings = shell.addTab({ id: 'settings', label: t('Настройки') });
  const session = div('gm-part gm-campaign-session');
  const problems = div('gm-part gm-problems');
  const fog = div('gm-part gm-fog-part');
  const settingsNet = div('gm-part gm-settings-net');
  const title = div('gm-part');
  const stats = div('gm-part');
  const wealth = div('gm-part');
  const energy = div('gm-part');
  const diagonal = div('gm-part');
  const tableLang = div('gm-part');
  const pictures = div('gm-part');
  const storage = div('gm-part');
  const log = div('gm-part');
  const [newVersion, foot] = [div('gm-part'), div('gm-version')];
  settings.body.append(newVersion, session, title, stats, wealth, energy, diagonal, tableLang, problems, fog, settingsNet, pictures, storage, log, foot);
  mountNewVersion(newVersion, foot, versionLine());
  mountCampaignSession(session, table);
  mountCampaignTitle(title, table);
  mountStatLabels(stats, table);
  mountWealthTexts(wealth, table);
  mountEnergySwitch(energy, table);
  mountDiagonal(diagonal, table);
  mountTableLang(tableLang, table);
  mountLangPick(table);
  mountPictures(pictures);
  mountStorage(storage);
  mountServerLog(log);
  mountProblems(settings, problems, table);
  o.fog?.(fog, table);

  table.slots.choosePicture = pictureChoice(table);
  mountShowPicture(table);
  mountCastDamage(table);
  mountHitDamage(table);
  mountFallTold(table);
  mountGiftBack(table);
  mountTurnQueue(table);
  noteHelper(table);
  mountKeySheet(table);
  table.slots.vitalsChip = gmVitalsChip(table);
  table.slots.figurineRows = gmFigurineRows(table);
  table.slots.sheetExtra = gmSheetExtra(table);
  table.slots.sheetGmTab = defectsTab(table);
  table.refresh();
  return { players: playersNet, settings: settingsNet };
}
