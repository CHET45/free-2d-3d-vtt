// engine2d/gm/small-copy.ts
// A large picture laid into the scene's folder by hand comes without a smaller copy, and a player's phone would take it
// whole (an 8000-point map is some 190 MB of its memory). The GM's page makes the copy when it opens such a map and
// gives it to the server as an upload does (`/gm/api/scenes/small`, server/scenes.ts `smallCopy`); from then on the
// players get the copy. The server is asked first: for a scene of the project's folder nothing is drawn or uploaded.
// A copy that is lost or damaged later is wanted again, so nothing is remembered but the drawings that did not end and the
// copies the server did not take.

import { LIMITS } from '../../shared/limits.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import type { AssetId } from '../../shared/model.ts';

/** The pictures of the map (its own, then the floors') longer than a phone takes and without a copy: their names and addresses. */
export function wantCopies(scene: Pick<ScenePage, 'map' | 'picture' | 'image' | 'small' | 'floors'>): Array<{ image: string; url: string }> {
  const big = (p: { w: number; h: number }): boolean => Math.max(p.w, p.h) > LIMITS.imageSide.gm;
  const out: Array<{ image: string; url: string }> = [];
  if (scene.small === undefined && big(scene.picture)) out.push({ image: scene.map.image, url: scene.image });
  (scene.floors ?? []).forEach((f, i) => {
    const image = scene.map.floors?.[i]?.image;
    if (image !== undefined && f.small === undefined && big(f.picture)) out.push({ image, url: f.image });
  });
  return out;
}

export interface CopyDeps {
  /** The picture's bytes by its address. */
  load(url: string): Promise<Blob>;
  /** The copy of a picture, `side` points at most along its longer side (engine/table/ui/image.ts `prepareImage`). */
  shrink(file: Blob, side: number): Promise<{ blob: Blob; ext: 'webp' | 'png' }>;
  upload(file: Blob): Promise<{ ok: true; id: AssetId } | { ok: false; error: string }>;
  /**
   * Without `small` it only asks whether the server would take one (`wanted: false`: never for this scene). `had`: the copy is
   * there already; `at`: its address. `later`: not taken for a cause that passes (the map was changed, the disk is full).
   */
  post(body: { id: string; rev: string; image: string; small?: AssetId }): Promise<{ ok: boolean; had?: boolean; wanted?: boolean; at?: string; later?: boolean }>;
  /** The picture at `url` has its copy at `small` now: this page may be a phone too. */
  have?(url: string, small: string): void;
  /** What this browser remembers between the visits of the page. */
  tried: { get(key: string): string | null; set(key: string, value: string): void };
}

/** So many drawings of one picture may end with the page: the first may be a reload, the second is a tablet out of memory. */
const DRAWINGS = 2;

/** The drawings that did not end or came to nothing, by the address of the picture (it changes with the file). */
function unended(text: string | null): Record<string, number> {
  try {
    const v: unknown = JSON.parse(text ?? '');
    return typeof v === 'object' && v !== null ? { ...v as Record<string, number> } : {};
  } catch {
    return {};
  }
}

/** Makes and gives every copy the map wants; answers how many the server took anew. Nothing it fails at is the GM's to fix. */
export async function makeCopies(scene: ScenePage, d: CopyDeps): Promise<number> {
  const key = `vtt-small-copy:${scene.id}`;
  const want = wantCopies(scene);
  if (want.length === 0) return 0;
  const was = unended(d.tried.get(key));
  const now = Object.fromEntries(want.flatMap(({ url }) => (was[url] > 0 ? [[url, was[url]]] : [])));
  const keep = (url: string, n: number): void => {
    now[url] = n;
    d.tried.set(key, JSON.stringify(now));
  };
  let made = 0;
  for (const { image, url } of want) {
    const before = now[url] ?? 0;
    if (before >= DRAWINGS) continue;
    const at = { id: scene.id, rev: scene.rev, image };
    try {
      const wanted = await d.post(at);
      if (wanted.ok && wanted.at !== undefined) d.have?.(url, wanted.at);
      if (!wanted.ok || wanted.had || wanted.wanted === false) continue;
      const file = await d.load(url);
      keep(url, before + 1);
      const copy = await d.shrink(file, LIMITS.imageSide.gm).catch(() => null);
      // a browser that cannot draw it will not the next time either
      keep(url, copy === null ? DRAWINGS : 0);
      if (copy === null) continue;
      const up = await d.upload(new File([copy.blob], `${image.replace(/\.\w+$/, '')}-${LIMITS.imageSide.gm}.${copy.ext}`, { type: copy.blob.type }));
      if (!up.ok) continue;
      const answer = await d.post({ ...at, small: up.id });
      if (answer.ok && answer.at !== undefined) d.have?.(url, answer.at);
      if (answer.ok && !answer.had) made++;
      // the same picture drawn again would be refused again
      if (!answer.ok && !answer.later) keep(url, DRAWINGS);
    } catch {
      // the players get the picture whole for now, and the next opening tries again
    }
  }
  return made;
}
