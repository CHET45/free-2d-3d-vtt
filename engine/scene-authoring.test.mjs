// docs/AUTHORING.md and its English twin docs/en/authoring.md are the guide to the scene API: every member of SceneBuilder
// in engine/scene.ts has a section of its own in each (b.<name> in a `###` heading) and every field of SceneDef a row of
// the fields' table, so a new one cannot land without a word for the author of a scene. The fields of what a member takes
// (a level, a place, a thing, a lamp…) are named in its section, and every example of the guides builds.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { metricPlane } from './core/kit.ts';
import { runGm } from './gm/define.ts';
import { room } from './room.ts';
import { createBuilder } from './scene.ts';

const source = readFileSync(new URL('./scene.ts', import.meta.url), 'utf8');
const guides = ['../docs/AUTHORING.md', '../docs/en/authoring.md'].map((f) => [f.slice(3), readFileSync(new URL(f, import.meta.url), 'utf8')]);

/** The members of an exported interface of scene.ts (or of `text`): the names at its first level of indentation. */
function members(name, text = source, least = 5) {
  const body = new RegExp(`export interface ${name} \\{\\r?\\n([\\s\\S]*?)\\r?\\n\\}`).exec(text)?.[1];
  assert.ok(body, `no interface ${name}`);
  const names = [...body.matchAll(/^ {2}(?:readonly )?([A-Za-z]\w*)\??[(:]/gm)].map((m) => m[1]);
  assert.ok(names.length > least, `${name}: too few members read (${names.join(', ')})`);
  return [...new Set(names)];
}

for (const [file, guide] of guides) {
  /** The `###` headings of the guide. */
  const headings = [...guide.matchAll(/^### (.*)$/gm)].map((m) => m[1]);
  /** The first cells of the guide's table rows. */
  const rows = [...guide.matchAll(/^\| `([A-Za-z]\w*)` \|/gm)].map((m) => m[1]);

  test(`every member of SceneBuilder has a section in ${file}, b.<name> in its heading`, () => {
    const missing = members('SceneBuilder').filter((n) => !headings.some((h) => new RegExp(`\\bb\\.${n}\\b`).test(h)));
    assert.deepEqual(missing, [], `${file} has no section of b.${missing.join(', b.')}`);
  });

  test(`every field of SceneDef has a row of its own in the fields' table of ${file}`, () => {
    const missing = members('SceneDef').filter((n) => !rows.includes(n));
    assert.deepEqual(missing, [], `${file} has no row of ${missing.join(', ')}`);
  });

  test(`every field of what a member takes is named in its section of ${file}`, () => {
    const rowOf = (name) => guide.split(/\r?\n/).find((l) => l.startsWith(`| \`${name}\` |`));
    const section = (heading) => guide.split(/^(?=###? )/m).find((s) => heading.test(s.split('\n')[0]));
    const helper = (name) => guide.split(/\r?\n/).find((l) => new RegExp(`^(\\*\\*)?\`${name}\\(`).test(l));
    const roomSource = readFileSync(new URL('./room.ts', import.meta.url), 'utf8');
    const stairsSource = readFileSync(new URL('./stairs.ts', import.meta.url), 'utf8');
    for (const [name, where, text] of [
      ['LevelDef', rowOf('levels')], ['ViewDef', rowOf('views')], ['PlaceDef', section(/b\.place\b/)], ['ActionDef', section(/b\.action\b/)],
      ['WallDef', section(/b\.wall\b/)], ['LampLook', section(/b\.lamp\b/)], ['PlaceSoundOptions', section(/b\.sound\b/)],
      ['AnimateOptions', section(/b\.animate\b/)], ['ObjectDef', section(/b\.object\b/)],
      ['RoomDef', helper('room'), roomSource], ['Opening', helper('room'), roomSource], ['StairsDef', helper('stairs'), stairsSource],
    ]) {
      assert.ok(where, `${file} says nothing of ${name}`);
      const code = [...where.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`]+)`/g)].map((m) => m[1]).join(' ');
      const missing = members(name, text, 1).filter((n) => !new RegExp(`(?<![\\w.])${n}\\b`).test(code));
      assert.deepEqual(missing, [], `${file}: ${name} has fields its section does not name`);
    }
  });

  test(`every example of ${file} builds`, () => {
    const examples = [...guide.replace(/\r\n/g, '\n').matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]);
    assert.ok(examples.length >= 15, `${examples.length} examples`);
    for (const example of examples) builds(example);
  });
}

const OBJECT_GUIDES = ['../docs/objects.md', '../docs/en/objects-format.md'].map((f) => [f.slice(3), readFileSync(new URL(f, import.meta.url), 'utf8')]);
for (const [file, guide] of OBJECT_GUIDES) {
  test(`every scene and gm.ts example of ${file} builds`, () => {
    const examples = [...guide.replace(/\r\n/g, '\n').matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]);
    assert.ok(examples.length >= 5, `${examples.length} examples`);
    for (const example of examples) builds(example);
  });
}

/** The materials there are, each a plain one: a name the library does not have throws. */
function materials() {
  const known = new Set([...readFileSync(new URL('./core/materials.ts', import.meta.url), 'utf8').matchAll(/^ {4}([a-z]\w*):/gm)].map((m) => m[1]));
  const made = {};
  return new Proxy(made, {
    get(_t, k) {
      if (typeof k === 'string') assert.ok(known.has(k), `no material m.${k}`);
      return (made[k] ??= new THREE.MeshStandardMaterial({ normalMap: new THREE.Texture() }));
    },
  });
}

/** Runs one example as a scene file, a piece of its build or a piece of its gm.ts, with the names the text around it gives. */
function builds(example) {
  const code = example
    .replace(/^import .*$/gm, '').replace('export default', 'return').replaceAll('import.meta.url', "'https://table.test/scene.ts'")
    .replace(/\{ … \}/g, '{ k.block(1, 1, 1, m.darkWood, 0, 0, 0); }');
  const run = (names) => new Function(...Object.keys(names), `{ ${code}\n }`)(...Object.values(names));
  const model = () => new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
  const build = (def, work) => {
    const m = materials();
    const made = createBuilder({ title: 't', views: [], build() {}, ...def }, new THREE.Scene(), m);
    const b = made.builder;
    b.asset = model;
    work(b, m);
    made.finish();
    return b;
  };
  try {
    if (/export default/.test(example)) {
      const def = run({ defineScene: (d) => d, metricPlane, room, THREE });
      build(def, (b) => def.build(b));
    } else if (/\bg\.sheet/.test(example)) {
      const b = build({}, (it, m) => { for (const id of ['chest', 'door-hub']) it.object({ id, name: 'Сундук' }, (k) => k.block(1, 1, 1, m.darkWood, 0, 0, 0)); });
      runGm((g) => run({ g }), b);
    } else {
      build({ levels: [{ id: 'ground', name: 'Двор', y: 0 }, { id: 'gallery', name: 'Галерея', y: 3 }] }, (b, m) => run({
        THREE, metricPlane, room, b, m, GALLERY_Y: 3, outline: [[0, 0], [6, 0], [6, 4], [0, 4]],
        sign: new THREE.Group(), lamp: new THREE.PointLight(), hinge: new THREE.Group(), trusses: new THREE.Group(),
      }));
    }
  } catch (e) {
    assert.fail(`${e.message}\n${example}`);
  }
}
