import * as THREE from 'three';
import { GM_COLORS, defineGm, glow, patch, pin, ring } from '../../engine/gm';
import { D, DOOR, FIREPLACE, TRAPDOOR } from './scene';
import { bothWords, t } from '../../shared/i18n.ts';
import './gm/words-en.ts';

/**
 * The GM layer of the example tavern. Nothing from this file reaches the players' page:
 * reveals travel to them only when the GM shows them, markers and cards never do.
 */
export default defineGm((g) => {
  const { m } = g.b;

  g.legend([[GM_COLORS.loot, t('находка')], [GM_COLORS.trap, t('ловушка')], [GM_COLORS.fall, t('проход')]]);
  g.rules([
    t('Пример общих правил. **Жирным** выделяйте числа и проверки.'),
    t('Заметить тайник: **пассивная Внимательность 13+** или **Анализ Сл 12**.'),
    t('Решётка в двери поднимается за **3 раунда**; поднять руками — **Атлетика Сл 18**.'),
  ]);
  g.tracker(t('Находки'), [[t('Т'), 1], [t('П'), 2]]);
  // the GM's buttons of the scene's rigs (rig/index.ts) and their names in the look editor
  g.rigs({
    puppet: {
      label: t('Кукла'),
      acts: [{ id: 'strike', label: t('Удар'), aim: 'any' }, { id: 'wave', label: t('Помахать') }],
      states: [{ id: 'held', label: t('Схвачен') }, { id: 'glow', label: t('Свечение'), values: [1, 2, 3] }],
    },
  });

  // Cards for public places: shown in the caption in GM mode
  g.card('bar', {
    tags: ['1'],
    rules: [t('Трактирщик Бруно знает про погреб, но молчит, пока не предложат **5 зм** или **Убеждение Сл 14**.')],
    tip: t('Если героев больше трёх, Бруно зовёт вышибалу.'),
  });
  g.card('fireplace', {
    tags: ['2'],
    rules: [t('Один камень над топкой вынимается: за ним **тайник** (подсвечен).')],
    solutions: t('осмотреть кладку, заметить следы сажи на полу.'),
  });
  g.card('trapdoor', {
    tags: ['3'],
    rules: [t('Люк заперт снизу на засов: **Атлетика Сл 15** или **Воровские инструменты Сл 13**.'), t('Под люком — погреб (место ведущего «Погреб»).')],
  });

  // Hit points and secrets of the objects of scene.ts live here: the players load scene.ts, never this file
  g.sheet('bar', { hp: 40, tough: 5, gmNotes: t('Под стойкой Бруно держит дубинку и ключ от погреба.') });
  g.sheet('chest', { hp: 12, tough: 3, gmNotes: t('Заперт, Воровские инструменты Сл 12. Внутри 30 зм и письмо контрабандистов.') });

  // Hidden thing: a pouch behind a loose stone of the fireplace
  const stash = g.reveal({ id: 'stash', tag: t('Т'), title: bothWords('Тайник за камнем камина'), view: { place: 'fireplace' } });
  const niche = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, 0.02), glow(0x0c0b0a, 1));
  niche.position.set(FIREPLACE.x + 0.9, 1.8, 0.905);
  const pouch = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10).scale(1, 0.8, 0.9), m.leather);
  pouch.position.set(FIREPLACE.x + 0.88, 1.77, 0.92);
  const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.012, 12).rotateX(Math.PI / 2), m.gold);
  coin.position.set(FIREPLACE.x + 1.0, 1.73, 0.93);
  stash.add(niche, pouch, coin);

  // Another reveal: soot footprints from the fireplace to the trapdoor
  const prints = g.reveal({ id: 'prints', title: bothWords('Следы сажи на полу'), view: { at: [5, 0, 5], offset: [2, 6, 5] } });
  const soot = glow(0x1a1a1a, 0.75);
  const from = new THREE.Vector3(FIREPLACE.x, 0.006, 1.6);
  const to = new THREE.Vector3(TRAPDOOR.x + 0.4, 0.006, TRAPDOOR.z - 0.7);
  for (let i = 0; i <= 12; i++) {
    const p = from.clone().lerp(to, i / 12);
    const step = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.26).rotateX(-Math.PI / 2), soot);
    step.position.set(p.x + (i % 2 ? 0.1 : -0.1), p.y, p.z);
    step.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
    prints.add(step);
  }

  // A trap that rises out of the floor in the doorway
  const bars = g.trap({
    id: 'door-bars', tag: t('Р'), name: t('Решётка в двери'), title: bothWords('В дверном проёме поднимается решётка'),
    height: 2.5, rise: 3, sink: 2, riseChoices: [3, 10, 0],
  });
  for (let i = 0; i <= 8; i++) {
    const x = DOOR.x - DOOR.width / 2 + (DOOR.width / 8) * i;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 2.4, 6), m.darkSteel);
    rod.position.set(x, 1.2, D - 0.45);
    bars.add(rod);
  }
  for (const y of [0.4, 1.4, 2.35]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(DOOR.width, 0.05, 0.05), m.darkSteel);
    rail.position.set(DOOR.x, y, D - 0.45);
    bars.add(rail);
  }

  // GM-only place with its own card
  g.place({
    id: 'gm-cellar', name: t('Погреб (под люком)'), note: '',
    at: [TRAPDOOR.x, 0.3, TRAPDOOR.z], view: [-2.5, 3, 3],
  }, {
    tags: [t('П')],
    rules: [t('Погреб 4 × 4 м, высота 2 м. Две бочки с контрабандой (**2 находки**).'), t('Крысиный рой: **CR 1/4**, нападает, если шуметь.')],
  });

  // Markers: GM eyes only, never sent to players
  const mk = g.marker();
  pin(mk, GM_COLORS.loot, FIREPLACE.x + 1, 1.5, 0.9);
  ring(mk, 0.75, GM_COLORS.fall, TRAPDOOR.x, 0.03, TRAPDOOR.z);
  patch(mk, DOOR.width, 0.4, GM_COLORS.trap, DOOR.x, 0.01, D - 0.45, 0.4);
});
