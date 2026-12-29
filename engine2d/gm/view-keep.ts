// What the GM looks at outlives the reload that follows «Сохранить» of «Настроить карту» (map-editor.ts): the page starts
// anew on the map as saved, and shows the same part of it. In shares of the map's width, since the save may change its size.
// The whole map stays the whole map: a change of the window fits it again.

import type { App2d } from '../app.ts';
import { tabStore, type TabStore } from './draft-keep.ts';

type Page = Pick<App2d, 'aim' | 'setView' | 'whole' | 'fit' | 'size' | 'floors'>;
interface Kept { scene: string; x: number; z: number; scale: number; whole: boolean; floor: string | null }

const KEY = 'dnd3d-map-view';

export function keepView(scene: string, { aim, whole, size, floors }: Page, tab: TabStore = tabStore): void {
  const { x, z, scale } = aim();
  tab.set(KEY, JSON.stringify({ scene, x: x / size.w, z: z / size.w, scale: scale * size.w, whole: whole(), floor: floors.now().id } satisfies Kept));
}

/** Once: the page after it opens as any other. */
export function backToView(scene: string, page: Page, tab: TabStore = tabStore): void {
  const text = tab.get(KEY);
  if (text === null) return;
  tab.set(KEY, null);
  let kept: Partial<Kept>;
  try {
    kept = JSON.parse(text) as Partial<Kept>;
  } catch {
    return;
  }
  const { x, z, scale, floor } = kept;
  if (kept.scene !== scene || ![x, z, scale].every((n) => Number.isFinite(n))) return;
  const { size, floors } = page;
  if (kept.whole === true) page.fit();
  else page.setView({ x: x! * size.w, z: z! * size.w, scale: scale! / size.w });
  if (typeof floor !== 'string') return;
  // the server tells of the floors a moment later
  const there = (): boolean => {
    const i = floors.list().findIndex((f) => f.id === floor);
    if (i >= 0) floors.show(i);
    return i >= 0;
  };
  if (there()) return;
  const off = floors.onChange(() => {
    if (floors.list().length === 1) return;
    off();
    there();
  });
}
