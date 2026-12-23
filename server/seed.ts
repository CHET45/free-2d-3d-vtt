// Characters from a folder of pictures: one sub-folder per character, named as the character is; the first picture
// inside becomes the portrait. Files are written the way any outside editor writes them, so a running server picks
// them up and adopts the picture on its first request; a character that is there already is left alone.

import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { normalizeLook } from '../shared/figure.ts';
import type { SchemaHooks } from '../shared/hooks.ts';
import { freeId, isId, nameKey, newId, slugify } from '../shared/ids.ts';
import type { Issue } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import { defaultCharacter } from '../shared/model.ts';
import type { AssetId, Id, Look } from '../shared/model.ts';
import { sniffImage, sniffKind } from '../shared/sniff.ts';
import { printCharacter } from '../shared/stable-json.ts';
import { asString, decodeJsonText, parseCharacterFile } from '../shared/validate.ts';
import { readCapped, replaceGuarded, sha256 } from './store/atomic.ts';

const PICTURE = /\.(png|jpe?g|webp)$/i;
const natural = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

async function entries(dir: string): Promise<Array<{ name: string; folder: boolean }>> {
  return (await readdir(dir, { withFileTypes: true })).map((e) => ({ name: e.name, folder: e.isDirectory() }));
}

export type Picture = { ok: true; id: AssetId; bytes: Buffer } | { ok: false; msg: string };

/** A picture under the GM's caps, as the upload would take it: typed by its bytes, named by their hash. */
export async function picture(file: string): Promise<Picture> {
  const cap = LIMITS.upload.gm.image;
  const r = await readCapped(file, cap);
  if (r.state === 'too-big') return { ok: false, msg: `картинка больше ${cap} байт` };
  if (r.state !== 'ok') return { ok: false, msg: r.state === 'busy' ? `картинка не читается: ${r.error}` : 'картинки нет' };
  const kind = sniffKind(r.bytes.subarray(0, 12));
  if (kind === null || kind === 'glb') return { ok: false, msg: 'это не картинка png, jpg или webp' };
  const info = sniffImage(r.bytes, LIMITS.imageSide.gm);
  if (!info.ok) return { ok: false, msg: info.issues[0]?.msg ?? 'картинка не читается' };
  return { ok: true, id: `${sha256(r.bytes).slice(0, 20)}.${info.value.ext}`, bytes: r.bytes };
}

/** The look of a new NPC as the hooks would make it from { kind: 'standee' }. */
export function standee(hooks: SchemaHooks): Look {
  try {
    return hooks.look({ kind: 'standee' }, '/look', []) ?? normalizeLook({ kind: 'standee' });
  } catch {
    return normalizeLook({ kind: 'standee' });
  }
}

export async function seedCharacters(o: {
  from: string; dir: string; kind: 'pc' | 'npc'; owner: string | null; dry: boolean; hooks: SchemaHooks; log(line: string): void;
}): Promise<{ created: Id[]; skipped: string[]; failed: string[] }> {
  const created: Id[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  const dir = path.resolve(o.dir);
  const charsDir = path.join(dir, 'characters');
  const tmpDir = path.join(dir, '.runtime', 'tmp');

  // who is there already, by the key of their name, and which ids are taken
  const taken = new Set<Id>();
  const byName = new Map<string, Id>();
  for (const e of await entries(charsDir).catch(() => [])) {
    const id = e.name.endsWith('.json') ? e.name.slice(0, -5) : '';
    if (e.folder || !isId(id)) continue;
    taken.add(id);
    const r = await readCapped(path.join(charsDir, e.name), LIMITS.fileBytes.characters);
    const decoded = r.state === 'ok' ? decodeJsonText(r.bytes, LIMITS.fileBytes.characters) : null;
    if (decoded?.ok && typeof decoded.value.name === 'string') byName.set(nameKey(decoded.value.name), id);
  }

  const folders = (await entries(o.from)).filter((e) => e.folder).map((e) => e.name).sort(natural.compare);
  for (const folder of folders) {
    const issues: Issue[] = [];
    const name = asString(folder, LIMITS.charName, '', issues, { min: 1 });
    if (name === null) {
      failed.push(folder);
      o.log(`ошибка: «${folder}»: ${issues[0].msg}`);
      continue;
    }
    const have = byName.get(nameKey(name));
    if (have !== undefined) {
      skipped.push(folder);
      o.log(`пропущен: «${name}» уже есть (characters/${have}.json)`);
      continue;
    }
    const pictures = (await entries(path.join(o.from, folder))).filter((e) => !e.folder && PICTURE.test(e.name)).map((e) => e.name).sort(natural.compare);
    let portrait: Picture | null = null;
    if (pictures.length > 0) {
      portrait = await picture(path.join(o.from, folder, pictures[0]));
      if (!portrait.ok) {
        failed.push(folder);
        o.log(`ошибка: «${name}»: ${pictures[0]}: ${portrait.msg}`);
        continue;
      }
    }
    const id = freeId(slugify(name), (x) => taken.has(x), () => {
      let x = newId();
      while (taken.has(x)) x = newId();
      return x;
    });
    const character = { ...defaultCharacter(id, o.kind, name, o.owner, standee(o.hooks)), portrait: portrait?.ok ? portrait.id : null };
    const text = printCharacter(character);
    const sound = parseCharacterFile(JSON.parse(text), id, o.hooks);
    if (!sound.ok) {
      failed.push(folder);
      o.log(`ошибка: «${name}»: ${sound.issues[0].path} ${sound.issues[0].msg}`);
      continue;
    }
    taken.add(id);
    byName.set(nameKey(name), id);
    const what = `«${name}» → characters/${id}.json${portrait?.ok ? `, портрет ${portrait.id}` : ''}`;
    if (o.dry) {
      created.push(id);
      o.log(`будет создан: ${what}`);
      continue;
    }
    if (portrait?.ok) {
      // content-addressed: a file of that name holds these very bytes, whoever put it there
      const copy = await replaceGuarded(path.join(dir, 'assets', portrait.id), portrait.bytes, null, { tmpDir });
      if (copy.state === 'busy') {
        failed.push(folder);
        o.log(`ошибка: «${name}»: портрет не скопирован: ${copy.error}`);
        continue;
      }
    }
    const w = await replaceGuarded(path.join(charsDir, `${id}.json`), Buffer.from(text, 'utf8'), null, { tmpDir });
    if (w.state === 'written') {
      created.push(id);
      o.log(`создан: ${what}`);
    } else if (w.state === 'changed') {
      skipped.push(folder);
      o.log(`пропущен: «${name}»: файл characters/${id}.json появился, пока шла работа`);
    } else {
      failed.push(folder);
      o.log(`ошибка: «${name}»: файл не записан: ${w.error}`);
    }
  }
  return { created, skipped, failed };
}
