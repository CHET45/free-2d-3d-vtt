// The GM's block «Камеры и метки» of «Сцена» on a 2D map, as on the 3D page: «Смотрите сюда» brings every player's
// view to what the GM sees now, «Запретить игрокам двигать карту» holds their views (`Settings.camLock`), «Метка
// наводит камеры игроков» makes the GM's marks bring the players' views to them. The GM's tool «Метка» and the marks
// of everyone on the GM's map.

import type { GmLink } from '../../engine/gm/link.ts';
import type { MarkSwitch } from '../../engine/net/mark-switch.ts';
import type { SessionSocket } from '../../engine/net/protocol.ts';
import { el } from '../../engine/net/ui.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d } from '../app.ts';
import { createMarks2d, mountMarkTool2d } from '../marks.ts';
import { viewToLook } from '../view.ts';
import './camera.css';
import { t } from '../../shared/i18n.ts';

function checkbox(label: string, title = ''): [HTMLLabelElement, HTMLInputElement] {
  const lab = el('label', 'gm-fly');
  const box = el('input');
  box.type = 'checkbox';
  lab.append(box, document.createTextNode(label));
  if (title) lab.title = title;
  return [lab, box];
}

export function mountGmCamera2d(table: Table<App2d>, socket: SessionSocket, link: GmLink, host: HTMLElement): MarkSwitch {
  const { ctx } = table;
  const sec = el('details', 'gm-sec cam2d');
  sec.open = true;
  const body = el('div', 'gm-sec-body');
  sec.append(el('summary', '', t('Камеры и метки')), body);

  const lookBtn = el('button', 'btn accent', t('Смотрите сюда'));
  lookBtn.title = t('Перевести карту всех игроков на то, что сейчас видите вы');
  lookBtn.addEventListener('click', () => {
    socket.emit('look', viewToLook(ctx.view(), ctx.screen(), ctx.floors.now().y));
    const { id } = ctx.floors.now();
    table.toast(id === null || ctx.floors.open(id) ? t('Карты игроков едут к вашему виду') : t('К вашему виду едут карты тех, кто знает этот этаж'));
  });
  const [lockLabel, lockBox] = checkbox(t('Запретить игрокам двигать карту'), t('Пока включено, карту игроков двигаете только вы'));
  lockBox.addEventListener('change', () => socket.emit('settings', { camLock: lockBox.checked }));
  const [markLookLabel, markLook] = checkbox(t('Метка наводит камеры игроков'));
  body.append(lookBtn, lockLabel, markLookLabel);
  host.appendChild(sec);

  const marks = createMarks2d(ctx);
  const marker = mountMarkTool2d(table, (p) => socket.emit('mark', { p, look: markLook.checked }), () => link.live());
  socket.on('mark', (m) => marks.show(m));
  socket.on('settings', (s) => {
    lockBox.checked = s.camLock;
  });
  const setHead = (): void => {
    const live = link.live();
    lookBtn.disabled = !live;
    for (const c of [lockBox, markLook]) c.disabled = !live;
  };
  link.onChange(setHead);
  setHead();
  return marker;
}
