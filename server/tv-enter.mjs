// The page a television opens by hand, `/tv`: it shows a code of four figures and waits until the GM types it at his
// console (server/tv-door.ts). Then it is given the key of the television's link and goes to the link itself, which the
// browser remembers. Of the table it knows nothing but the language. The secret of the page and the key travel in the
// bodies of requests, so neither is in an address or in a log on the way.
// Both languages stand below (lang: the whole file as is).

import { createHash } from 'node:crypto';

export const TV_ENTER = '/tv';
/** A remote types capitals, and a browser may add the slash. */
export const isTvEnter = (path) => /^\/tv\/?$/i.test(path);

const WORDS = {
  ru: {
    title: 'Экран для телевизора',
    how: 'Ведущий вписывает код с этого экрана у себя: консоль, «Игроки» → «Экран для телевизора» → «Подключить телевизор». Код меняется сам: нужен тот, что виден сейчас.',
    wait: 'Жду ведущего…',
    full: 'Сейчас кода ждут другие экраны. Страница скоро попробует ещё раз сама.',
    failed: 'Стол не отвечает. Страница пробует ещё раз сама.',
    script: 'Экрану для телевизора нужен JavaScript: включите его для этой страницы.',
  },
  en: {
    title: 'Screen for a television',
    how: 'The game master types the code from this screen at the console: “Players” → “Screen for a television” → “Connect a television”. The code changes by itself: the one seen now is the right one.',
    wait: 'Waiting for the game master…',
    full: 'Other screens are waiting for their codes now. The page will soon try again by itself.',
    failed: 'The table does not answer. The page keeps trying by itself.',
    script: 'The screen for a television needs JavaScript: turn it on for this page.',
  },
};

const STYLE = `
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #1d2224; color: #e8e6e1; font: 3.4vh/1.4 system-ui, sans-serif; text-align: center; }
  main { max-width: 90vw; padding: 3vh; }
  h1 { margin: 0; font-size: 4.4vh; font-weight: 600; }
  #code { margin: 4vh 0; min-height: 26vh; font-size: 26vh; line-height: 1; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: .12em; text-indent: .12em; }
  p { margin: 0 auto 2vh; max-width: 40em; }
  #said { color: #b9b4a9; }
  @media (max-aspect-ratio: 1/1) { body { font-size: 2.4vh; } h1 { font-size: 3vh; } #code { font-size: 26vw; min-height: 26vw; } }
`;

// televisions have old browsers: no syntax newer than 2015. One request at a time, and the next is always set, so that a
// table started anew, a cut link or an answer of something in between leave the page asking, never still
const SCRIPT = `
  (function () {
    var said = document.getElementById('said');
    var code = document.getElementById('code');
    var secret = null;
    var say = function (what) { said.textContent = said.getAttribute('data-' + what); };
    var later = function (ms) { setTimeout(ask, ms); };
    function ask() {
      var status = 0;
      var over = false;
      // a television that slept may never hear of its request again
      var late = setTimeout(function () { failed(); }, 10000);
      function done() {
        if (over) return false;
        over = true;
        clearTimeout(late);
        return true;
      }
      function failed() {
        if (!done()) return;
        code.textContent = '';
        say('failed');
        later(3000);
      }
      fetch(location.pathname, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(secret === null ? {} : { secret: secret })
      }).then(function (r) { status = r.status; return r.json(); }).then(function (a) {
        if (status === 200 && typeof a.key === 'string') {
          if (done()) location.replace('/?tv#key=' + encodeURIComponent(a.key));
          return;
        }
        if (status === 200 && typeof a.code === 'string') {
          if (!done()) return;
          if (typeof a.secret === 'string') secret = a.secret;
          if (code.textContent !== a.code) code.textContent = a.code;
          say('wait');
          return later(2000);
        }
        if (status !== 410 && status !== 429) return failed();
        if (!done()) return;
        secret = null;
        code.textContent = '';
        if (status === 429) say('full');
        later(status === 429 ? 10000 : 300);
      }).catch(failed);
    }
    say('wait');
    ask();
  })();
`;

const hash = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

/** Nothing on it comes from elsewhere, and it speaks to this server alone. */
export const TV_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': `default-src 'none'; img-src data:; script-src ${hash(SCRIPT)}; style-src ${hash(STYLE)}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
};

/** @param {'ru' | 'en'} lang the language of the table */
export function tvPage(lang) {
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
<div id="code" role="status"></div>
<p>${w.how}</p>
<p id="said" data-wait="${w.wait}" data-full="${w.full}" data-failed="${w.failed}"></p>
<noscript><p>${w.script}</p></noscript>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
