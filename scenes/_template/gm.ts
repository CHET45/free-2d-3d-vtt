import { defineGm } from '../../engine/gm';

/**
 * Secrets of this scene: GM cards, hidden things to reveal, traps, GM-only places and markers.
 * Nothing here reaches the players' page until the GM shows it. See scenes/example/gm.ts.
 */
export default defineGm((g) => {
  g.card('table', {
    tags: ['1'],
    rules: ['Под столешницей приклеен конверт: **Внимательность Сл 12**.'],
  });

  // const thing = g.reveal({ id: 'envelope', title: 'Конверт под столом', view: { place: 'table' } });
  // thing.add(someMesh);
});
