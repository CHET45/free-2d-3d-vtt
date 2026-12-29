// The packages of a copy that goes out must each carry the text of its licence. One is published without it, though the
// package it belongs to has the text: it is put beside. Any other without a text stops the archive or the image, by name.
//
//   node tools/licences.mjs    the packages of this copy (the Dockerfile; tools/pack.mjs does it for the archive)

import { copyFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from './main.mjs';
import { ROOT } from './paths.mjs';

const TEXT = /^(licen[sc]e|copying)/i;
/** A program for one system, and the package of the same authors that brings it. */
const PART_OF = [[/^@rolldown\/binding-/, 'rolldown']];

const folders = (dir) => readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);

/** Every package under a node_modules, those inside others too: `{ name, dir }`. */
function* packages(modules) {
  for (const top of folders(modules)) {
    for (const name of top.startsWith('@') ? folders(join(modules, top)).map((n) => `${top}/${n}`) : [top]) {
      const dir = join(modules, name);
      if (existsSync(join(dir, 'package.json'))) yield { name, dir };
      if (existsSync(join(dir, 'node_modules'))) yield* packages(join(dir, 'node_modules'));
    }
  }
}

/** Puts the missing texts in; the names of the packages that still have none. */
export function completeLicences(modules) {
  const without = [];
  for (const { name, dir } of packages(modules)) {
    if (readdirSync(dir).some((f) => TEXT.test(f))) continue;
    const whole = PART_OF.find(([part]) => part.test(name))?.[1];
    const text = whole && join(modules, whole, 'LICENSE');
    if (text && existsSync(text)) copyFileSync(text, join(dir, 'LICENSE'));
    else without.push(name);
  }
  return without;
}

/** @throws when a package has no text of its licence */
export function demandLicences(modules) {
  const without = completeLicences(modules);
  if (without.length) throw new Error(`No text of the licence in: ${without.join(', ')}. Add it, or say in tools/licences.mjs where it lies.`);
}

if (isMain(import.meta.url)) {
  try {
    demandLicences(join(ROOT, 'node_modules'));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
