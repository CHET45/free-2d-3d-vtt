// «Открыть кампанию из архива» of «Настройки» (`/gm/api/campaign/open`): the archive comes as the body of a request, is checked
// and unpacked beside the campaign while the table plays on (campaign-restore.ts `checkArchive`), and waits for the GM's
// word. What it would bring and leave out is said before that word. tools/run.mjs opens it at the next start of the
// table, which the GM may ask for from the page; without the word that start throws it away.

import { open } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import type { OpenArchive } from '../shared/protocol.ts';
import { ARCHIVE_MAX } from './campaign-archive.ts';
import { checkArchive, clearAside, clearUpload, lookArchive, refuseFull, sayGo, uploadFile } from './campaign-restore.ts';
import type { RestoreTo } from './campaign-restore.ts';
import { codeOf } from './campaign-moves.ts';
import { WHY } from './scenes.ts';
import type { SceneAnswer } from './scenes.ts';

/** An upload that brings nothing for so long is given up. */
const IDLE_MS = 60_000;
/** The archive's own headers over what it holds. */
const UPLOAD_MAX = ARCHIVE_MAX + 100_000_000;

export interface OpenerOptions extends RestoreTo {
  /** Whether the table can start itself anew (tools/run.mjs runs it). */
  restarts: boolean;
  /** Why nothing may begin now: the table is going to another scene. */
  leaving(): string | null;
  /** Saves the table and ends this server, for the next one to open the archive; else why not. */
  restart(): Promise<string | null>;
  log(line: string): void;
}

const refuse = (code: number, error: string): SceneAnswer => ({ code, body: { error } });

/** The body of `req` into `file`; null once it is whole, else why not. */
async function receive(req: IncomingMessage, file: string, most: number): Promise<SceneAnswer | null> {
  const tooBig = refuse(413, 'Архив больше 4 ГБ: стол такой не откроет. Перенесите кампанию папкой.');
  const declared = Number(req.headers['content-length'] ?? NaN);
  if (declared > most) return tooBig;
  const out = await open(file, 'wx');
  const idle = setTimeout(() => req.destroy(), IDLE_MS);
  let size = 0;
  try {
    // the rest of a body too long is read past by Node, so that the answer still finds its way
    for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      idle.refresh();
      size += chunk.length;
      if (size > most) return tooBig;
      await out.write(chunk);
    }
  } catch (e) {
    if (!req.destroyed || req.complete) throw e;
  } finally {
    clearTimeout(idle);
    await out.close();
  }
  return req.complete && !(size < declared) ? null : refuse(400, 'Архив пришёл не целиком. Откройте его ещё раз.');
}

export interface Opener {
  /** A request of the GM's page under `/gm/api/campaign/open`; null: no such one. `mine`: the word to open, and the archive is of this campaign and this table. */
  handle(req: IncomingMessage, what: string): Promise<SceneAnswer | null>;
}

export function openOpener(o: OpenerOptions, { most = UPLOAD_MAX } = {}): Opener {
  /** One thing at a time with the folder of the unpacked. */
  let busy = false;
  const state = async (): Promise<SceneAnswer> => {
    const now = await lookArchive(o);
    return { code: 200, body: { look: now?.look ?? null, go: now?.go ?? false, restarts: o.restarts } satisfies OpenArchive };
  };
  const plain = (e: unknown) => (e instanceof Error ? e.message : String(e));

  async function take(req: IncomingMessage): Promise<SceneAnswer> {
    const said = String(req.headers['x-file-name'] ?? '');
    let name = '';
    try { name = decodeURIComponent(said).replace(/\s+/g, ' ').trim().slice(0, 200); } catch { /* the archive opens without a name */ }
    try {
      const size = Number(req.headers['content-length']);
      if (size > 0) await refuseFull(o.base, size);
      const file = await uploadFile(o.base);
      const broken = await receive(req, file, most);
      if (broken !== null) {
        await clearUpload(o.base);
        return broken;
      }
      await checkArchive(o, name);
    } catch (e) {
      o.log(`Архив «${name}» не открыт: ${plain(e)}`);
      // a refusal is a sentence; what the disk says is for the log
      return codeOf(e) ? refuse(500, `Не получилось. ${WHY}`) : refuse(400, plain(e));
    }
    o.log(`Архив «${name}» проверен и ждёт решения ведущего`);
    return state();
  }

  return {
    async handle(req, what) {
      if (req.method === 'GET') return what === '' ? (busy ? refuse(409, 'Другой архив ещё проверяется. Подождите.') : state()) : null;
      if (req.method !== 'POST' || !['', 'yes', 'mine', 'no', 'restart'].includes(what)) return null;
      const leaving = o.leaving();
      if (leaving) return refuse(409, leaving);
      if (busy) return refuse(409, 'Другой архив ещё проверяется. Подождите.');
      busy = true;
      try {
        if (what === '') return await take(req);
        const seen = req.headers['x-archive'];
        if (seen !== undefined && seen !== (await lookArchive(o))?.look.id) return refuse(409, 'Здесь ждёт уже другой архив: его выбрали на другой странице ведущего. Посмотрите, что в нём.');
        if (what === 'no') {
          await clearAside(o.base);
          return await state();
        }
        if (what === 'mine' && (await lookArchive(o))?.look.whose === 'other') return refuse(409, 'Это архив другой кампании: личное и ссылки игроков этой к нему не подходят.');
        if (what === 'yes' || what === 'mine') return await sayGo(o.base, true, what === 'mine') ? await state() : refuse(409, 'Этого архива здесь больше нет. Выберите файл ещё раз.');
        if (!o.restarts) return refuse(409, 'Этот стол сам не перезапускается: остановите его и запустите снова.');
        if (!(await lookArchive(o))?.go) return refuse(409, 'Этого архива здесь больше нет. Выберите файл ещё раз.');
        const no = await o.restart();
        return no === null ? { code: 200, body: { ok: true } } : refuse(409, no);
      } finally {
        busy = false;
      }
    },
  };
}
