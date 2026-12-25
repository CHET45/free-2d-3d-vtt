// What the map editor of an English page writes into map.json: the GM's own words, and the file's words of an example scene.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STARTER_EN, STARTER_IDS, STARTER_TITLES } from '../../shared/lang/starter-en.ts';
import type { MapPlace, ScenePage } from '../../shared/map2d.ts';
import { starter } from '../../shared/starter.ts';
import { addPlace, draftBody, draftOf, editPlace } from './map-draft.ts';

starter.use(STARTER_EN, { ids: STARTER_IDS, titles: STARTER_TITLES });

const scene = (title: string, ground: string, places: MapPlace[], floor: { id: string; name: string }): ScenePage => ({
  id: 'inn', rev: 'a', size: { w: 30, h: 15 }, picture: { w: 2000, h: 1000 }, image: '/scene/picture/map.webp', meta: { title },
  map: { v: 1, image: 'map.webp', width: 30, grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places, ground, floors: [{ ...floor, y: 3, image: 'up.webp', places: [] }] },
});
type Body = { title: string; ground: string; places: MapPlace[]; floors: Array<{ name: string }> };

test('the GM’s own place, floor and title that are words of the starter content are neither shown nor saved in English', () => {
  const shown = starter.fill(scene('Склеп', 'Двор', [{ id: 'place-a1', name: 'Кладовая', note: 'Двор', at: [3, 3] }], { id: 'floor-b2', name: 'Коридор' }));
  assert.equal(shown.map.places[0].name, 'Кладовая');
  const body = draftBody(addPlace(draftOf(shown), 5, 5)) as Body;
  assert.deepEqual([body.title, body.ground, body.places[0].name, body.places[0].note, body.floors[0].name], ['Склеп', 'Двор', 'Кладовая', 'Двор', 'Коридор']);
});

test('a copy of an example scene is shown in English and saved in the words of its file; what the GM writes there is his', () => {
  const file = scene('Мой двор', 'Зал и двор', [{ id: 'store', name: 'Кладовая', note: 'Ящики и две бочки. Пахнет пылью и яблоками.', at: [3, 3] }], { id: 'upstairs', name: 'Комнаты наверху' });
  const shown = starter.fill(structuredClone(file));
  assert.deepEqual([shown.map.ground, shown.map.places[0].name, shown.map.floors?.[0].name], ['Hall and yard', 'Storeroom', 'Rooms upstairs']);
  let draft = addPlace(draftOf(shown), 5, 5);
  draft = editPlace(draft, draft.places[1].id, { name: 'Storeroom', note: 'Mine' });
  const body = draftBody(draft) as Body;
  assert.deepEqual([body.title, body.ground, body.places[0].name, body.places[0].note, body.floors[0].name], ['Мой двор', 'Зал и двор', 'Кладовая', file.map.places[0].note, 'Комнаты наверху']);
  assert.deepEqual([body.places[1].name, body.places[1].note], ['Storeroom', 'Mine'], 'an English word of his own is no translation');
});
