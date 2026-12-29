import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { completeLicences, demandLicences } from './licences.mjs';
import { ROOT } from './paths.mjs';

test('a package without the text of its licence gets the one of its authors, or is named', () => {
  const root = mkdtempSync(join(tmpdir(), 'licences-'));
  const put = (name, licence) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{}');
    if (licence) writeFileSync(join(dir, licence), `text of ${name}`);
  };
  try {
    put('rolldown', 'LICENSE');
    put('@rolldown/binding-linux-x64-gnu');
    put('ms', 'license.md');
    put('typescript', 'LICENSE.txt');
    mkdirSync(join(root, '.bin'));
    assert.deepEqual(completeLicences(root), []);
    assert.equal(readFileSync(join(root, '@rolldown/binding-linux-x64-gnu/LICENSE'), 'utf8'), 'text of rolldown');
    put('ms/node_modules/inner');
    put('@one/bare');
    assert.deepEqual(completeLicences(root).sort(), ['@one/bare', 'inner']);
    assert.throws(() => demandLicences(root), /@one\/bare/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the licence of the model decoder is whole, and the list of credits leads to it', () => {
  // the text published at apache.org/licenses/LICENSE-2.0.txt
  const text = readFileSync(join(ROOT, 'licenses/Apache-2.0.txt'), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(createHash('sha256').update(text).digest('hex'), 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30');
  // the public list lies at the root of the public copy
  const credits = [join(ROOT, 'publish/files/CREDITS.md'), join(ROOT, 'CREDITS.md')].find(existsSync);
  assert.ok(readFileSync(credits, 'utf8').includes('(licenses/Apache-2.0.txt)'));
});
