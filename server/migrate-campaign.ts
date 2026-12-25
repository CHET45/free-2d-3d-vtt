// `node tools/campaign.mjs migrate`: every character file of an older version rewritten as the current one, the old
// bytes kept in backups, and a report of what moved where with every number before and after. A file is written only
// when all its numbers came through equal. Writes like any outside editor, so it works while the server runs.

import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { SchemaHooks } from '../shared/hooks.ts';
import { isId } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { levelOfSubtitle, migrate, NOTES_PAGE, SCHEMA } from '../shared/migrate.ts';
import type { Character } from '../shared/model.ts';
import { withFinalDefense } from '../shared/sheet-calc.ts';
import { printCharacter } from '../shared/stable-json.ts';
import { decodeJsonText, parseCharacterFile } from '../shared/validate.ts';
import type { CheckFile } from './check.ts';
import { readCapped, replaceGuarded, sha256 } from './store/atomic.ts';
import { openBackups } from './store/backups.ts';

export interface MigratedNumber { what: string; before: number | null; after: number | null }

export interface MigrateRow {
  file: string;
  id: string;
  name: string;
  /** The version the file had; equal to the current one when there was nothing to do. */
  from: number;
  /** Russian lines: what went where. */
  moved: string[];
  numbers: MigratedNumber[];
  equal: boolean;
  written: boolean;
  /** The copy of the old bytes in backups. */
  backup: string | null;
}

export interface MigrateResult { rows: MigrateRow[]; failed: CheckFile[] }

/** Every number a sheet of version 1 holds; `v2`: Защита as the sheet of version 2 shows it, the final number (withFinalDefense). */
function numbersOf(c: Character, labels: readonly string[], v2: boolean): Array<[string, number | null]> {
  const out: Array<[string, number | null]> = c.stats.map((n, i) => [labels[i] ?? `Характеристика ${i + 1}`, n]);
  out.push(['Защита', v2 ? withFinalDefense(c).defense : c.defense]);
  out.push(['Скорость', c.speed], ['Хиты', c.vitals.hp], ['Максимум хитов', c.vitals.hpMax], ['Временные хиты', c.vitals.hpTemp]);
  for (const k of c.vitals.counters) out.push([`${k.name}: сейчас`, k.cur], [`${k.name}: максимум`, k.max]);
  return out;
}

const issue = (msg: string) => ({ path: '', code: 'invariant' as const, msg, level: 'error' as const });

export async function migrateCampaign(
  dir: string, hooks: SchemaHooks, o: { dry?: boolean; clock?: () => number; labels?: readonly string[] } = {},
): Promise<MigrateResult> {
  const root = path.resolve(dir);
  const folder = path.join(root, 'characters');
  const labels = o.labels ?? ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'];
  const backups = openBackups(path.join(root, 'backups'), o.clock ?? Date.now);
  let names: string[] = [];
  try {
    names = (await readdir(folder, { withFileTypes: true })).filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.json')).map((e) => e.name).sort();
  } catch {
    // no folder of characters: nothing to migrate
  }
  const rows: MigrateRow[] = [];
  const failed: CheckFile[] = [];
  for (const name of names) {
    const file = path.join(folder, name);
    const id = name.slice(0, -'.json'.length);
    if (!isId(id)) {
      failed.push({ file, issues: [issue('имя файла должно быть id')] });
      continue;
    }
    const r = await readCapped(file, LIMITS.fileBytes.characters);
    if (r.state !== 'ok') {
      failed.push({ file, issues: [issue(r.state === 'too-big' ? 'файл слишком большой' : 'файл не прочитать')] });
      continue;
    }
    const decoded = decodeJsonText(r.bytes, LIMITS.fileBytes.characters);
    if (!decoded.ok) {
      failed.push({ file, issues: decoded.issues });
      continue;
    }
    const raw = decoded.value;
    const m = migrate('characters', raw);
    if (!m.ok) {
      failed.push({ file, issues: [m.issue] });
      continue;
    }
    const after = parseCharacterFile(m.raw, id, hooks);
    if (!after.ok) {
      failed.push({ file, issues: after.issues.filter((i) => i.level === 'error') });
      continue;
    }
    const c = after.value;
    const row: MigrateRow = { file, id, name: c.name, from: m.from, moved: [], numbers: [], equal: true, written: false, backup: null };
    rows.push(row);
    if (m.from === SCHEMA.characters) continue;

    // the numbers of the old file as the old file means them: the same reader, no migration
    const old = parseCharacterFile(raw, id, hooks);
    if (!old.ok) {
      failed.push({ file, issues: old.issues.filter((i) => i.level === 'error') });
      continue;
    }
    const was = numbersOf(old.value, labels, false);
    const now = numbersOf(c, labels, true);
    row.numbers = was.map(([what, before], i) => ({ what, before, after: now[i]?.[1] ?? null }));
    row.equal = was.length === now.length && row.numbers.every((n) => n.before === n.after);

    row.moved.push(c.overrides.defense === undefined
      ? `Защита ${withFinalDefense(c).defense} считается: 10 + Ловкость, ручной замены нет`
      : `Защита ${c.overrides.defense} осталась итоговым числом и стала ручной заменой`);
    const notes = typeof raw.notes === 'string' ? raw.notes : '';
    if (notes !== '') row.moved.push(`заметки (${notes.length} знаков) → страница «${NOTES_PAGE.title}», видят владелец и ведущий`);
    row.moved.push(`способности → ячейки панели: ${c.bar.cells.length} (${c.bar.rows} × ${c.bar.cols})`);
    if (c.vitals.counters.length > 0) {
      row.moved.push(`счётчики «на панели», без сброса: ${c.vitals.counters.filter((k) => k.reset === 'none').length}`);
      for (const [reset, label] of [['short', 'короткого'], ['long', 'длинного']] as const) {
        const names = c.vitals.counters.filter((k) => k.reset === reset).map((k) => k.name);
        if (names.length > 0) row.moved.push(`сброс после ${label} отдыха: ${names.join(', ')}`);
      }
    }
    const level = levelOfSubtitle(raw.subtitle);
    row.moved.push(level === null ? 'уровень 1: в подзаголовке не указан' : `уровень ${level} из подзаголовка`);

    if (!row.equal) {
      failed.push({ file, issues: [issue('числа после переноса не совпали: файл не переписан')] });
      continue;
    }
    if (o.dry) continue;
    row.backup = await backups.keep('characters', id, r.bytes, `v${m.from}`);
    const w = await replaceGuarded(file, Buffer.from(printCharacter(c), 'utf8'), sha256(r.bytes), { tmpDir: path.join(root, '.runtime', 'tmp') });
    if (w.state === 'written') row.written = true;
    else failed.push({ file, issues: [issue(w.state === 'busy' ? `файл не записан: ${w.error}` : 'файл изменился, пока его читали: запустите ещё раз')] });
  }
  return { rows, failed };
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const numbersText = (list: MigratedNumber[], side: 'before' | 'after', say: (text: string) => string) =>
  list.map((n) => `${say(n.what)} ${n[side] === null ? '—' : n[side]}`).join(' · ');

/** The report in Markdown: one row per character. `say`: a phrase in the language of the reader (server/window.mjs). */
export function reportText(r: MigrateResult, say: (text: string) => string = (s) => s): string {
  const done = r.rows.filter((x) => x.from < SCHEMA.characters);
  const lines = [
    say(`# Перенос персонажей в версию ${SCHEMA.characters}`),
    '',
    say('| Персонаж | Что перенесено | Числа до | Числа после | Равны |'),
    '|---|---|---|---|---|',
    ...done.map((x) => `| ${cell(x.name)} (${x.id}) | ${cell(x.moved.map(say).join('; '))} | ${cell(numbersText(x.numbers, 'before', say))} | ${cell(numbersText(x.numbers, 'after', say))} | ${say(x.equal ? 'да' : '**нет**')} |`),
    '',
    say(`Все числа равны: ${done.every((x) => x.equal) ? 'да' : 'нет'}.`),
  ];
  const already = r.rows.filter((x) => x.from >= SCHEMA.characters);
  if (already.length > 0) lines.push(say(`Уже версии ${SCHEMA.characters}: ${already.map((x) => x.id).join(', ')}.`));
  if (r.failed.length > 0) {
    lines.push('', say('## Не перенесены'), '');
    for (const f of r.failed) lines.push(`- ${path.basename(f.file)}: ${f.issues.map((i) => `${i.path} ${say(i.msg)}`.trim()).join('; ')}`);
  }
  lines.push('', say(`Переписано файлов: ${done.filter((x) => x.written).length}.`));
  return lines.join('\n') + '\n';
}
