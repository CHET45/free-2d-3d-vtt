// the words of the page's language, before any module of the page makes a text of its own
import '../../engine/workshop/lang/use.ts';
import { startApp } from '../../engine/app.ts';
import { metricPlane } from '../../engine/core/kit.ts';
import { defineScene } from '../../engine/scene.ts';
import { mountWorkshop } from '../../engine/workshop/app.ts';
import { t } from '../../shared/i18n.ts';
// the rigs of the scenes that lend them (WORKSHOP_RIGS of tools/config.mjs)
import { rigs } from '@workshop/rigs';
import './workshop.css';

document.title = t('Мастерская персонажа');
const arena = defineScene({
  title: t('Полигон'), lighting: 'day', sky: 0x92979c, fog: [24, 55],
  rigs: { rigs },
  views: [{ id: 'overview', label: t('Общий план'), position: [1, 7, 11], target: [0, 0.6, -0.5] }],
  bounds: { min: [-12, 0, -12], max: [12, 6, 12] }, shadow: { radius: 16 },
  build(b) {
    b.scenery.add(metricPlane(36, 36), b.m.floor, 0, 0, 0);
    b.spawn(-2, 0, 0);
  },
});
startApp(arena, { extend: mountWorkshop, toggles: [{ id: 'sound', label: t('Звук'), tip: t('Звуки способностей'), on: true }] });
