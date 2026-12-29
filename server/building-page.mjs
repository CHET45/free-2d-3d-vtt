// What a browser gets instead of a page while a build writes it anew (tools/build.mjs): some seconds in which the folder is
// empty or half full. It asks again by itself until the page is there.
// Both languages stand below (lang: the whole file as is).

const WORDS = {
  ru: { title: 'Страницы собираются', said: 'Стол обновляет свои страницы. Эта откроется сама через несколько секунд.' },
  en: { title: 'Building the pages', said: 'The table is updating its pages. This one will open by itself in a few seconds.' },
};

export function buildingPage(res, lang) {
  const w = WORDS[lang === 'en' ? 'en' : 'ru'];
  res.writeHead(503, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Retry-After': '3',
    'Refresh': '3',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'",
  });
  res.end(`<!doctype html><html lang="${lang === 'en' ? 'en' : 'ru'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${w.title}</title><style>
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #1d2224; color: #e8e6e1; font: 16px/1.5 system-ui, sans-serif; }
  p { max-width: 30rem; padding: 1.5rem; margin: 0; }
</style></head><body><p>${w.said}</p></body></html>`);
}
