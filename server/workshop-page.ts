// The character workshop at the GM's address, `/gm/workshop/`: its page is built beforehand in an archive of the program
// and in the container; a copy started from the sources builds it when the GM first opens it, and again once the sources
// have changed, in a process of its own (tools/build-workshop.mjs --table). Meanwhile the tab says so and looks again.
//
// The page reads files people send each other, so its headers let it do little: it runs and loads nothing but its own files,
// and of the GM's requests it reaches the four that take a character and give one back.
// Both languages of the waiting page stand below (lang: the whole file as is).

import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { isId } from '../shared/ids.ts';

export const WORKSHOP_PATH = '/gm/workshop/';
/** The address of the page while it is built: a failure is told to whoever waited for it, a new visit tries again. */
const WAIT = 'wait';
const LOOK_AGAIN_S = 2;

const REQUESTS = ['/gm/api/workshop/file/', '/gm/api/workshop/read', '/gm/api/workshop/accept'];
/** A policy has names and ports in it; an IPv6 address in brackets has no place there, whatever browser reads it. */
const HOST = /^[a-z0-9.-]+(?::\d{1,5})?$/i;

/**
 * They go with every answer of the folder: a worker started from a file of it is held by the headers of that file.
 *
 * @param hosts the names this table is asked by: the Host of the request and the GM's own site before a proxy
 */
export function workshopHeaders(hosts: readonly (string | undefined)[]): Record<string, string> {
  const known = [...new Set(hosts)].filter((h): h is string => h !== undefined && HOST.test(h));
  const at = (paths: readonly string[]): string[] => known.flatMap((h) => paths.map((p) => h + p));
  // a table opened by a bare IPv6 address: the page starts by the files of the whole origin, but it may not ask that origin for
  // anything, for that would open every request of the GM. It says that the table does not answer; files still open and save
  const own = [...at([WORKSHOP_PATH]), ...(hosts.some((h) => h !== undefined && !HOST.test(h)) || !known.length ? ["'self'"] : [])].join(' ');
  return {
    'X-Frame-Options': 'DENY',
    // the GM's page opened from this one is no window of its own to it
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': [
      "default-src 'none'", `script-src ${own} 'wasm-unsafe-eval'`, `worker-src ${own} blob:`, `style-src ${own} 'unsafe-inline'`,
      `img-src ${own} blob: data:`, `media-src ${own} blob: data:`, `font-src ${own} data:`,
      `connect-src ${[...at([WORKSHOP_PATH, ...REQUESTS]), 'blob:', 'data:'].join(' ')}`,
      "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
    ].join('; '),
  };
}

/**
 * Whether `rel` is a file of the build, letter for letter. The disk of Windows also finds one by other letters, by a name with a
 * dot, a slash or `::$DATA` more: what is asked for is compared with the names there are, not looked up.
 */
export async function isBuilt(dir: string, rel: string): Promise<boolean> {
  const all = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return all.some((e) => e.isFile() && relative(dir, join(e.parentPath, e.name)).split(sep).join('/') === rel);
}

const WORDS = {
  ru: {
    title: 'Мастерская персонажа',
    wait: 'Собираю мастерскую… Это нужно один раз после установки или обновления программы. Обычно хватает минуты, на занятом компьютере дольше; страница откроется сама. Стол тем временем работает как обычно.',
    failed: 'Мастерская не собралась. Стол работает как обычно, а архивы персонажей можно передавать файлами: «Фигурки» → «Архивы мастерской».',
    again: 'Попробовать ещё раз',
  },
  en: {
    title: 'Character workshop',
    wait: 'Building the workshop… This is needed once after the program is installed or updated. A minute is usually enough, a busy computer takes longer; the page opens by itself. The table works as usual meanwhile.',
    failed: 'The workshop could not be built. The table works as usual, and characters can still be passed as files: “Figures” → “Workshop archives”.',
    again: 'Try again',
  },
};

const STYLE = `
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #1d2224; color: #e8e6e1; font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 34rem; padding: 1.5rem; }
  h1 { margin: 0 0 .5rem; font-size: 1.25rem; }
  p { margin: 0 0 1rem; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; color: #ffb7a9; font: 13px/1.4 ui-monospace, monospace; }
  a { color: #e6b79c; }
`;

const text = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type WorkshopAnswer = { page: true } | { page: false; html: string; headers: Record<string, string> };

/**
 * @param o.fresh whether the page is built, and out of the sources as they are
 * @param o.build builds it; answers why it could not, or null
 */
export function openWorkshopPage(o: { fresh(): Promise<boolean>; build(): Promise<string | null> }) {
  let building = false;
  let failed: string | null = null;

  const answer = (lang: 'ru' | 'en', search: URLSearchParams, error: string | null): WorkshopAnswer => {
    const w = WORDS[lang];
    const char = search.get('char');
    // the character the GM asked for is opened when the page is ready
    const of = isId(char) ? `?char=${char}` : '';
    const next = `${WORKSHOP_PATH}${of}${of ? '&' : '?'}${WAIT}=1`;
    const body = error === null ? `<p role="status">${w.wait}</p>` : `<p role="alert">${w.failed}</p><pre>${text(error)}</pre><p><a href="${WORKSHOP_PATH}${of}">${w.again}</a></p>`;
    return {
      page: false,
      html: `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">
${error === null ? `<meta http-equiv="refresh" content="${LOOK_AGAIN_S};url=${next}">` : ''}<title>${w.title}</title><style>${STYLE}</style></head>
<body><main><h1>${w.title}</h1>${body}</main></body></html>`,
      headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
        'Content-Security-Policy': `default-src 'none'; img-src data:; style-src 'sha256-${createHash('sha256').update(STYLE, 'utf8').digest('base64')}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      },
    };
  };

  return async function ask(lang: 'ru' | 'en', search: URLSearchParams): Promise<WorkshopAnswer> {
    if (building) return answer(lang, search, null);
    if (await o.fresh()) return { page: true };
    // two tabs opened at once: the other one has begun meanwhile
    if (!building) {
      if (failed !== null && search.has(WAIT)) return answer(lang, search, failed);
      building = true;
      failed = null;
      void o.build().then((error) => { failed = error; }, (e: unknown) => { failed = e instanceof Error ? e.message : String(e); }).finally(() => { building = false; });
    }
    return answer(lang, search, null);
  };
}
