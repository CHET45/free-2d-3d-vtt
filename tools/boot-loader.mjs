// tools/boot-loader.mjs
// A Vite plugin that writes the loading screen (engine/loading/markup.ts) into a page's HTML: its styles into the
// head, its markup first in the body. The screen shows on the first paint, before the page's scripts arrive.

import { BOOT_CSS, BOOT_HTML, BOOT_ID } from '../engine/loading/markup.ts';

export function withBootLoader(html) {
  if (html.includes(`id="${BOOT_ID}"`)) return html;
  return html
    .replace('</head>', `<style id="${BOOT_ID}-css">${BOOT_CSS}</style></head>`)
    .replace(/<body[^>]*>/, (open) => `${open}${BOOT_HTML}`);
}

export function bootLoaderPlugin() {
  return { name: 'boot-loader', transformIndexHtml: (html) => withBootLoader(html) };
}
