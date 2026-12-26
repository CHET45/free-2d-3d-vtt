import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { effectiveStatus } from '../approval.ts';
import { LIMITS } from '../limits.ts';
import { migrate, SCHEMA } from '../migrate.ts';
import type { Ability } from '../model.ts';
import { HOOKS } from '../schema.ts';
import { decodeJsonText, parseAbilityFile } from '../validate.ts';
import { BLOCKS } from './catalog.ts';
import { CODE_IDS } from './code-catalog.ts';
import { compileFx, maxTargets } from './compile.ts';
import { formatAbility } from './format.ts';
import { FX_LIMITS } from './limits.ts';

// Copies of examples of the guide, kept with the tests so that they hold whatever a campaign holds: together
// they use every block type and every kind of aim. The campaign's own files are checked by node tools/abilities.mjs check.
const DIR = fileURLToPath(new URL('../../fixtures/campaign/abilities/', import.meta.url));
const STARTERS = [
  'barrier', 'blade-web', 'closing-dome', 'cursed-bolt', 'cursed-strike', 'cursed-wave', 'dark-flash', 'fireball',
  'flash-step', 'flying-cut', 'ground-slam', 'lightning-line', 'mending-touch', 'pull-sphere', 'rush-strike',
  'shadow-beast', 'shard-rain',
];

interface Starter { id: string; text: string; bytes: Buffer; ability: Ability }

/** Every file as the server reads it: decoding, migration, the parser with the real hooks. No problem is tolerated. */
function load(): Starter[] {
  const names = readdirSync(DIR).filter((n) => n.endsWith('.json')).sort();
  return names.map((name) => {
    const id = name.slice(0, -'.json'.length);
    const bytes = readFileSync(join(DIR, name));
    const decoded = decodeJsonText(bytes, LIMITS.fileBytes.abilities);
    assert.ok(decoded.ok, `${name}: ${JSON.stringify(decoded.ok ? [] : decoded.issues)}`);
    assert.deepEqual(decoded.warnings, [], name);
    const migrated = migrate('abilities', decoded.value);
    assert.ok(migrated.ok, name);
    assert.equal(migrated.from, SCHEMA.abilities, `${name}: written in the current version`);
    const parsed = parseAbilityFile(migrated.raw, id, HOOKS);
    assert.ok(parsed.ok, `${name}: ${JSON.stringify(parsed.ok ? [] : parsed.issues)}`);
    assert.deepEqual(parsed.warnings, [], `${name}: no warning`);
    return { id, text: bytes.toString('utf8'), bytes, ability: parsed.value };
  });
}

const starters = load();

test('the example files are all there and nothing else', () => {
  assert.deepEqual(starters.map((s) => s.id), STARTERS);
});

test('every starter file is in the canonical form of the writer, byte for byte', () => {
  for (const s of starters) {
    assert.equal(formatAbility(s.ability), s.text, s.id);
    assert.equal(s.bytes[0] === 0xef, false, `${s.id}: no byte order mark`);
    assert.equal(s.text.includes('\r'), false, `${s.id}: line feeds only`);
  }
});

test('every starter comes checked, as those of the kits do: nothing for the GM to approve, no remarks, no notes', () => {
  for (const { id, ability } of starters) {
    assert.equal(effectiveStatus(ability), 'approved', id);
    assert.equal(ability.approvedTag, undefined, id);
    assert.deepEqual(ability.remarks, [], id);
    assert.equal(ability.gmNotes, '', id);
  }
});

test('no starter takes the id of a code effect, and every one has a description', () => {
  const codes = new Set<string>(CODE_IDS);
  for (const { id, ability } of starters) {
    assert.equal(codes.has(id), false, id);
    assert.ok(ability.description.length > 0, id);
  }
});

test('every starter stays under every limit in the worst case', () => {
  for (const { id, bytes, ability } of starters) {
    assert.ok(bytes.length <= LIMITS.fileBytes.abilities, `${id}: file size`);
    assert.ok(Buffer.byteLength(JSON.stringify(ability.fx)) <= LIMITS.fxBytes, `${id}: fx size`);
    assert.ok(ability.fx.blocks.length <= FX_LIMITS.blocks, `${id}: blocks`);
    const t = compileFx(ability.fx, { target: ability.target, main: ability.icon.color, targets: maxTargets(ability.target), seed: 0 });
    assert.deepEqual(t.skipped, [], `${id}: every block compiles`);
    assert.ok(t.instances.length <= FX_LIMITS.instances, `${id}: instances`);
    assert.ok(t.duration > 0 && t.duration <= FX_LIMITS.duration, `${id}: duration`);
    assert.ok(t.peak.draws <= FX_LIMITS.peakDraws, `${id}: draws`);
    assert.ok(t.peak.particles <= FX_LIMITS.peakParticles, `${id}: particles`);
    assert.ok(t.peak.lights <= FX_LIMITS.peakLights, `${id}: lights`);
    assert.ok(t.peak.voices <= FX_LIMITS.peakVoices, `${id}: voices`);
  }
});

test('together the starters use every block type of the catalogue', () => {
  const used = new Set<string>(starters.flatMap((s) => s.ability.fx.blocks.map((b) => b.type)));
  assert.deepEqual(Object.keys(BLOCKS).filter((type) => !used.has(type)), []);
});

test('the starters cover every kind of aim, every area shape the kinds allow, and both ways of moving the caster', () => {
  const targets = starters.map((s) => s.ability.target);
  assert.deepEqual([...new Set(targets.map((t) => t.kind))].sort(), ['direction', 'point', 'self', 'token']);
  assert.deepEqual([...new Set(targets.flatMap((t) => (t.area ? [t.area.shape] : [])))].sort(), ['circle', 'cone', 'line']);
  const relocating = starters.filter((s) => s.ability.target.relocate === 'caster').map((s) => s.ability.target.kind).sort();
  assert.deepEqual(relocating, ['point', 'token']);
});
