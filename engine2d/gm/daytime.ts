// «Время суток» of the GM's «Сцена» on a 2D map set to be dark at night («Настроить карту», «Темнота»): the same setting
// as on the 3D page (`Settings.light`, engine/gm/net.ts). The server darkens the map by it (server/walls.ts).

import { el } from '../../engine/net/ui.ts';
import type { Table } from '../../engine/table/table.ts';
import { t } from '../../shared/i18n.ts';
import type { SceneTime } from '../../shared/model.ts';
import type { App2d } from '../app.ts';
import './camera.css';

export function mountDaytime2d({ store }: Table<App2d>, host: HTMLElement): void {
  const sec = el('details', 'gm-sec');
  sec.open = true;
  const body = el('div', 'gm-sec-body');
  const times = el('span', 'sh-seg gm-times');
  times.setAttribute('role', 'group');
  times.setAttribute('aria-label', t('Время суток'));
  const TIMES: ReadonlyArray<[SceneTime, string]> = [['scene', t('Как в сцене')], ['day', t('День')], ['dusk', t('Сумерки')], ['night', t('Ночь')]];
  const buttons = TIMES.map(([light, label]) => {
    const b = el('button', '', label);
    b.type = 'button';
    b.addEventListener('click', () => store.setSettings({ light }));
    times.append(b);
    return b;
  });
  body.append(times, el('p', 'gm-note', t('На этой карте темно ночью: так вы её настроили. В объёмном виде меняется и свет.')));
  sec.append(el('summary', '', t('Время суток')), body);
  host.appendChild(sec);
  const show = (): void => TIMES.forEach(([light], i) => buttons[i].setAttribute('aria-pressed', String(light === (store.settings().light ?? 'scene'))));
  store.on('settings', show);
  show();
}
