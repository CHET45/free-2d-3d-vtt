// docs/AUTHORING.md is the guide to the scene API: every member of SceneBuilder in engine/scene.ts has a section of its
// own there (b.<name> in a `###` heading) and every field of SceneDef a row of the fields' table, so a new one cannot
// land without a word for the author of a scene.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('./scene.ts', import.meta.url), 'utf8');
const guide = readFileSync(new URL('../docs/AUTHORING.md', import.meta.url), 'utf8');

/** The members of an exported interface of scene.ts: the names at its first level of indentation. */
function members(name) {
  const body = new RegExp(`export interface ${name} \\{\\r?\\n([\\s\\S]*?)\\r?\\n\\}`).exec(source)?.[1];
  assert.ok(body, `no interface ${name} in engine/scene.ts`);
  const names = [...body.matchAll(/^ {2}(?:readonly )?([A-Za-z]\w*)\??[(:]/gm)].map((m) => m[1]);
  assert.ok(names.length > 5, `${name}: too few members read (${names.join(', ')})`);
  return [...new Set(names)];
}

/** The `###` headings of the guide. */
const headings = [...guide.matchAll(/^### (.*)$/gm)].map((m) => m[1]);
/** The first cells of the guide's table rows. */
const rows = [...guide.matchAll(/^\| `([A-Za-z]\w*)` \|/gm)].map((m) => m[1]);

test('every member of SceneBuilder has a section in docs/AUTHORING.md, b.<name> in its heading', () => {
  const missing = members('SceneBuilder').filter((n) => !headings.some((h) => new RegExp(`\\bb\\.${n}\\b`).test(h)));
  assert.deepEqual(missing, [], `docs/AUTHORING.md has no section of b.${missing.join(', b.')}`);
});

test('every field of SceneDef has a row of its own in the fields\' table of docs/AUTHORING.md', () => {
  const missing = members('SceneDef').filter((n) => !rows.includes(n));
  assert.deepEqual(missing, [], `docs/AUTHORING.md has no row of ${missing.join(', ')}`);
});
