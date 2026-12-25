// What a phone asks for to put the table on its home screen: the manifest of the players' page and its icons (pages/app/,
// drawn by publish/draw-app-icon.py). From there the page opens without the address bar.
// Both languages stand below (lang: the whole file as is).

import { join } from 'node:path';

type Lang = 'ru' | 'en';
const NAMES: Record<Lang, { name: string; short: string }> = {
  ru: { name: 'Игровой стол', short: 'Стол' },
  en: { name: 'Game table', short: 'Table' },
};
const ICONS = new Set(['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-512-safe.png']);

export const MANIFEST_PATH = '/app.webmanifest';
const ICON_PATH = '/app/';

/** The manifest in the language new players meet. The personal key is not in it: the page asks for the link again. */
export function manifest(lang: Lang): string {
  const { name, short } = NAMES[lang];
  const icon = (file: string, sizes: string, purpose = 'any') => ({ src: `${ICON_PATH}${file}`, sizes, type: 'image/png', purpose });
  return JSON.stringify({
    id: '/', start_url: '/', scope: '/', display: 'standalone', lang, name, short_name: short,
    background_color: '#1d2224', theme_color: '#1d2224',
    icons: [icon('icon-192.png', '192x192'), icon('icon-512.png', '512x512'), icon('icon-512-safe.png', '512x512', 'maskable')],
  });
}

/** The file of an icon's address, null for any other name. */
export function iconFile(root: string, path: string): string | null {
  const name = path.startsWith(ICON_PATH) ? path.slice(ICON_PATH.length) : '';
  return ICONS.has(name) ? join(root, 'pages', 'app', name) : null;
}
