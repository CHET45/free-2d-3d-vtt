// `node tools/campaign.mjs migrate`, the objects part: every scene's objects file of an older version rewritten as the
// current one, the old bytes kept in backups as
// a .v1 copy, and a report per scene. A file is written only when it reads without a warning, keeps every object and
// journal step, and shows players the same of every object. The server migrates on read by itself (and keeps the same
// copy before its first write); the command does it ahead, with the report. Run it while the server is stopped: a
// running server holds the scene in memory and would put the rewritten file aside as an outside edit.

import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isId } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { migrate, SCHEMA } from '../shared/migrate.ts';
import type { ObjectsFile, SceneObject } from '../shared/model.ts';
import { hasV1Fields } from '../shared/objects/legacy.ts';
import { mechOf, publicState } from '../shared/objects/mech.ts';
import { stopsOf } from '../shared/objects/traits/read.ts';
import { wearOf } from '../shared/objects/rules.ts';
import { printObjects } from '../shared/stable-json.ts';
import { decodeJsonText, parseObjectsFile } from '../shared/validate.ts';
import { viewObject } from '../shared/view.ts';
import type { ObjectPublic } from '../shared/view.ts';
import type { CheckFile } from './check.ts';
import { readCapped, replaceGuarded, sha256 } from './store/atomic.ts';
import { openBackups } from './store/backups.ts';

export interface ObjectsRow {
  file: string;
  scene: string;
  /** The version the file had; equal to the current one when there was nothing to do. */
  from: number;
  objects: number;
  steps: number;
  /** How many records hold each behaviour after the move, by id. */
  traits: Record<string, number>;
  /** Records whose public view differs, by id (empty: players see the same). */
  differ: string[];
  written: boolean;
  /** The copy of the old bytes in backups. */
  backup: string | null;
}

export interface ObjectsResult { rows: ObjectsRow[]; failed: CheckFile[] }

type Raw = Record<string, unknown>;
const issue = (msg: string) => ({ path: '', code: 'invariant' as const, msg, level: 'error' as const });

/** What a player sees of a record of version 1, read off the raw file: name, place, whether it stops, door, wear. */
function seenBefore(o: Raw) {
  const mech = o.mech as { kind: string } | undefined;
  const state = o.state as { v: string } | undefined;
  return {
    name: o.name, p: o.p, ry: o.ry, solid: o.solid, walk: o.walk,
    state: mech !== undefined && state !== undefined ? publicState(state.v) : null,
    wear: wearOf((o.hp ?? o.hpMax ?? 0) as number, (o.hpMax ?? 0) as number),
    stops: (o.stops as unknown[] | undefined)?.length ?? 0,
  };
}
function seenAfter(o: SceneObject) {
  const v = viewObject(o, 1, 'public') as ObjectPublic;
  return { name: v.name, p: v.p, ry: v.ry, solid: v.solid, walk: v.walk, state: mechOf(v)?.state.v ?? null, wear: v.wear, stops: stopsOf(v)?.length ?? 0 };
}

export async function migrateObjects(dir: string, o: { dry?: boolean; clock?: () => number } = {}): Promise<ObjectsResult> {
  const root = path.resolve(dir);
  const folder = path.join(root, 'objects');
  const backups = openBackups(path.join(root, 'backups'), o.clock ?? Date.now);
  let names: string[] = [];
  try {
    names = (await readdir(folder, { withFileTypes: true })).filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.json')).map((e) => e.name).sort();
  } catch {
    // no folder of objects: nothing to migrate
  }
  const rows: ObjectsRow[] = [];
  const failed: CheckFile[] = [];
  for (const name of names) {
    const file = path.join(folder, name);
    const scene = name.slice(0, -'.json'.length);
    // the copies the server keeps beside a file (`.corrupt.json`) are not scenes
    if (!isId(scene)) continue;
    const r = await readCapped(file, LIMITS.fileBytes.objects);
    if (r.state !== 'ok') {
      if (r.state !== 'missing') failed.push({ file, issues: [issue(r.state === 'too-big' ? 'файл слишком большой' : 'файл не прочитать')] });
      continue;
    }
    const decoded = decodeJsonText(r.bytes, LIMITS.fileBytes.objects);
    if (!decoded.ok) {
      failed.push({ file, issues: decoded.issues });
      continue;
    }
    const raw = decoded.value;
    const m = migrate('objects', raw);
    if (!m.ok) {
      failed.push({ file, issues: [m.issue] });
      continue;
    }
    const after = parseObjectsFile(m.raw, scene);
    if (!after.ok) {
      failed.push({ file, issues: after.issues.filter((i) => i.level === 'error') });
      continue;
    }
    const f: ObjectsFile = after.value;
    const traits: Record<string, number> = {};
    for (const x of f.objects) for (const id of Object.keys(x.traits)) traits[id] = (traits[id] ?? 0) + 1;
    const row: ObjectsRow = {
      file, scene, from: m.from, objects: f.objects.length, steps: f.undo.length + f.redo.length, traits, differ: [], written: false, backup: null,
    };
    rows.push(row);
    if (m.from === SCHEMA.objects) continue;

    const problems: string[] = [];
    if (after.warnings.length > 0) problems.push(`прочитан с предупреждениями: ${after.warnings.slice(0, 3).map((i) => `${i.path} ${i.msg}`).join('; ')}`);
    const oldObjects = Array.isArray(raw.objects) ? (raw.objects as Raw[]) : [];
    if (oldObjects.length !== f.objects.length) problems.push(`объектов было ${oldObjects.length}, стало ${f.objects.length}`);
    for (const list of ['undo', 'redo'] as const) {
      const was = Array.isArray(raw[list]) ? (raw[list] as unknown[]).length : 0;
      if (was !== f[list].length) problems.push(`шагов ${list} было ${was}, стало ${f[list].length}`);
    }
    const records = [...f.objects, ...[...f.undo, ...f.redo].flatMap((s) => s.objects.map((x) => x.was).filter((w): w is SceneObject => w !== null))];
    const left = records.filter((x) => hasV1Fields(x as unknown as Raw)).map((x) => x.id);
    if (left.length > 0) problems.push(`остались поля версии 1: ${left.join(', ')}`);
    if (oldObjects.length === f.objects.length) {
      oldObjects.forEach((x, i) => {
        if (!isDeepStrictEqual(seenBefore(x), seenAfter(f.objects[i]))) row.differ.push(String(x.id));
      });
    }
    if (row.differ.length > 0) problems.push(`игроки увидят иначе: ${row.differ.join(', ')}`);
    const text = printObjects(f);
    const again = parseObjectsFile(JSON.parse(text), scene);
    if (!again.ok || !isDeepStrictEqual(again.value, f)) problems.push('записанный файл читается иначе');
    if (problems.length > 0) {
      failed.push({ file, issues: problems.map((p) => issue(`${p}: файл не переписан`)) });
      continue;
    }
    if (o.dry) continue;
    row.backup = await backups.keep('objects', scene, r.bytes, `v${m.from}`);
    const w = await replaceGuarded(file, Buffer.from(text, 'utf8'), sha256(r.bytes), { tmpDir: path.join(root, '.runtime', 'tmp') });
    if (w.state === 'written') row.written = true;
    else failed.push({ file, issues: [issue(w.state === 'busy' ? `файл не записан: ${w.error}` : 'файл изменился, пока его читали: запустите ещё раз')] });
  }
  return { rows, failed };
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** The report in Markdown: one row per scene whose file moved, then the files left alone. `say`: a phrase in the language of the reader. */
export function objectsReportText(r: ObjectsResult, say: (text: string) => string = (s) => s): string {
  const done = r.rows.filter((x) => x.from < SCHEMA.objects);
  const lines = [
    say(`# Перенос объектов сцен в версию ${SCHEMA.objects}`),
    '',
    say('Поведения объектов (хиты, двери, рычаги, маршруты, раунды, происхождение, аура, метки JJK) теперь лежат в `traits`.'),
    '',
    say('| Сцена | Объектов | Шагов журнала | Поведения | Игроки видят то же | Переписан |'),
    '|---|---|---|---|---|---|',
    ...done.map((x) => {
      const traits = Object.entries(x.traits).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, n]) => `${id} ${n}`).join(', ') || '—';
      return `| ${cell(x.scene)} | ${x.objects} | ${x.steps} | ${cell(traits)} | ${say(x.differ.length === 0 ? 'да' : `**нет**: ${cell(x.differ.join(', '))}`)} | ${say(x.written ? 'да' : 'нет')} |`;
    }),
  ];
  if (done.length === 0) lines.push('', say('Нет файлов старой версии.'));
  const already = r.rows.filter((x) => x.from >= SCHEMA.objects);
  if (already.length > 0) lines.push('', say(`Уже версии ${SCHEMA.objects}: ${already.map((x) => x.scene).join(', ')}.`));
  if (r.failed.length > 0) {
    lines.push('', say('## Не перенесены'), '');
    for (const f of r.failed) lines.push(`- ${path.basename(f.file)}: ${f.issues.map((i) => `${i.path} ${say(i.msg)}`.trim()).join('; ')}`);
  }
  lines.push('', say(`Переписано файлов: ${done.filter((x) => x.written).length}.`));
  return lines.join('\n') + '\n';
}
