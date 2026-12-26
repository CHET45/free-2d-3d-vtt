// Vite's /@fs and /@id routes must not bypass the data/source boundary of the direct URL routes.

import { posix } from 'node:path';

/**
 * A request path as Vite may read it: backslashes as slashes, doubled slashes and dot segments resolved, and no names of
 * NTFS streams: Windows opens `campaign::$INDEX_ALLOCATION/x` as `campaign/x`, `x.json::$DATA` as `x.json`. A drive
 * letter keeps its colon.
 */
const plain = (path) => posix.normalize(path.replace(/\\/g, '/'))
  .split('/')
  .map((s) => (/^[a-z]:$/i.test(s) ? s : s.replace(/:.*$/s, '')))
  .join('/');

/**
 * The campaign files and the server's own folder: data, never sources, for anybody. A folder segment, also with the
 * trailing dots or spaces Windows drops (`campaign./`); a file of that name elsewhere (shared/validate/campaign.ts) is a
 * source.
 */
export const privateDevPath = (path) => {
  const p = plain(path);
  // a scene's layout of figurines (tools/campaign.mjs place) holds the GM's notes of its characters, its pictures the
  // looks of hidden figurines: no page loads them (players get figurines' pictures as campaign assets); layouts/ holds
  // the same files for the phases of an evening; a level.json has the names of the parts of its model
  return /(?:^|\/)(?:campaign|server)[. ]*(?:\/|$)/i.test(p)
    || /^(?:\/@(?:fs|id)\/(?:.*\/)?|\/)?layouts[. ]*(?:\/|$)/i.test(p)
    || /(?:^|\/)scenes[. ]*\/[^/]+\/(?:tokens(?:-[\w-]+)?\.json|gm\.json|level\.json)[. ]*$/i.test(p)
    || /(?:^|\/)scenes[. ]*\/[^/]+\/tokens[. ]*(?:\/|$)/i.test(p);
};

/**
 * A source of the GM layer (the GM page and engine/gm of either client, a scene's gm.ts or gm/ folder): served only with the GM key. Asked
 * for directly (`/engine/gm/net.ts`) or by an absolute file through Vite (`/@fs/<root>/engine/gm/net.ts`, `/@id/…`);
 * case-insensitive, as the file system of Windows is.
 */
export function gmDevPath(path) {
  const p = plain(path);
  const rest = /^\/@(?:fs|id)\//i.test(p) ? p.replace(/^\/@(?:fs|id)/i, '') : p;
  return /(?:^|\/)(?:pages\/gm(?:[23]d|level)?|engine(?:2d)?\/gm|scenes\/[^/]+\/gm)(?:[./]|$)/i.test(rest);
}
