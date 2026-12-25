// The page the GM's link opens, `/gm/enter#key=<key>`. What stands after `#` is sent to no server, so the key is in no log
// of a tunnel or a proxy on the way: the page takes it off the address bar and sends it in the body of a request of its own
// origin, which answers with the cookie (server/server.mjs). The older link `/gm/?key=` works as before.
// Both languages stand below (lang: the whole file as is).

import { createHash } from 'node:crypto';

export const GM_ENTER = '/gm/enter';
/** The GM's link. `site`: an origin. */
export const gmLink = (site, key) => `${site}${GM_ENTER}#key=${encodeURIComponent(key)}`;

const WORDS = {
  ru: {
    title: 'Вход ведущего',
    wait: 'Проверяю ключ…',
    none: 'В адресе нет ключа. Скопируйте ссылку ведущего из окна сервера целиком, вместе с тем, что стоит после #.',
    wrong: 'Ключ не подходит. Возьмите ссылку из того окна сервера, которое открыто сейчас.',
    failed: 'Стол не ответил. Проверьте, что сервер запущен, и откройте ссылку ведущего ещё раз.',
    script: 'Для входа ведущего нужен JavaScript: включите его для этой страницы.',
  },
  en: {
    title: 'Game master’s entrance',
    wait: 'Checking the key…',
    none: 'There is no key in the address. Copy the whole game master’s link from the server’s window, with what stands after #.',
    wrong: 'The key does not fit. Take the link from the server’s window that is open now.',
    failed: 'The table did not answer. Check that the server is running and open the game master’s link again.',
    script: 'The game master’s entrance needs JavaScript: turn it on for this page.',
  },
};

const STYLE = `
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #1d2224; color: #e8e6e1; font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 30rem; padding: 1.5rem; }
  h1 { margin: 0 0 .5rem; font-size: 1.25rem; }
  p { margin: 0; }
`;

// a link opened in a tab that has this page already changes only what stands after `#`: the page hears of it and tries again
const SCRIPT = `
  const said = document.getElementById('said');
  const say = (what) => { said.textContent = said.dataset[what]; };
  async function enter() {
    const key = new URLSearchParams(location.hash.slice(1)).get('key');
    history.replaceState(null, '', location.pathname);
    if (!key) return say('none');
    say('wait');
    try {
      const r = await fetch(location.pathname, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
      });
      if (r.ok) return location.replace('/gm/');
      say(r.status === 403 ? 'wrong' : 'failed');
    } catch {
      say('failed');
    }
  }
  addEventListener('hashchange', () => { if (location.hash) enter(); });
  enter();
`;

const hash = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

/** Nothing on it comes from elsewhere, and it speaks to this server alone. */
export const ENTER_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': `default-src 'none'; img-src data:; script-src ${hash(SCRIPT)}; style-src ${hash(STYLE)}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
};

/** @param {'ru' | 'en'} lang the language of the table */
export function enterPage(lang) {
  const w = WORDS[lang] ?? WORDS.ru;
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<link rel="icon" href="data:,">
<title>${w.title}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${w.title}</h1>
<p id="said" role="status" data-wait="${w.wait}" data-none="${w.none}" data-wrong="${w.wrong}" data-failed="${w.failed}"></p>
<noscript><p>${w.script}</p></noscript>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
