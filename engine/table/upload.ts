// The upload transport: a ticket over the socket, then the bytes over HTTP. The only code that knows it.

import { assetKind, isAssetId } from '../../shared/ids.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { AssetId, AssetKind } from '../../shared/model.ts';
import type { Wire } from './state/store.ts';

const UPLOAD_PATH = '/upload';

/** Which check refused, when the answer carries no JSON: a refused length closes the connection unread. */
const BY_STATUS: Record<number, string> = { 401: 'auth', 411: 'length', 413: 'too-big', 415: 'type', 422: 'dims', 429: 'busy', 507: 'full' };

/** Lone surrogates make encodeURIComponent throw, and control characters are nobody's file name. */
const UNNAMEABLE = /[\p{Cc}\p{Cs}]/gu;

/** A name as a header may carry it. */
export function headerName(name: string): string {
  return encodeURIComponent([...name.replace(UNNAMEABLE, '')].slice(0, LIMITS.assetName).join(''));
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

type Outcome = { ok: true; id: AssetId } | { ok: false; code: string };

function outcome(body: unknown, status: number, kind: AssetKind): Outcome {
  if (isObject(body) && body.ok === true) {
    const id = isObject(body.asset) ? body.asset.id : undefined;
    if (!isAssetId(id)) return { ok: false, code: 'io' };
    // the server sniffs the bytes; what it stored must be what the caller is about to put into a look or a portrait
    return assetKind(id) === kind ? { ok: true, id } : { ok: false, code: 'type' };
  }
  if (isObject(body) && body.ok === false && typeof body.code === 'string') return { ok: false, code: body.code };
  return { ok: false, code: Object.hasOwn(BY_STATUS, status) ? BY_STATUS[status] : 'io' };
}

/**
 * `asset:ticket { kind, bytes }`, then `POST /upload` with the ticket and the original name. Codes: the ticket's
 * (a refusal by the campaign's rules is 'policy'), the server's answer, the HTTP status, or 'offline'.
 */
export async function uploadAsset(wire: Wire, data: Blob, kind: AssetKind, name: string): Promise<Outcome> {
  const ticket = await wire.request<{ ticket: string; max: number }>('asset:ticket', { kind, bytes: data.size });
  if (!ticket.ok) return { ok: false, code: ticket.code === 'forbidden' ? 'policy' : ticket.code };
  if (typeof ticket.ticket !== 'string' || ticket.ticket === '') return { ok: false, code: 'internal' };
  if (typeof ticket.max === 'number' && data.size > ticket.max) return { ok: false, code: 'too-big' };

  const headers: Record<string, string> = { 'X-Ticket': ticket.ticket };
  const label = headerName(name);
  if (label) headers['X-Asset-Name'] = label;
  let res: Response;
  try {
    res = await fetch(UPLOAD_PATH, { method: 'POST', headers, body: data });
  } catch {
    return { ok: false, code: 'offline' };
  }
  const body: unknown = await res.json().catch(() => undefined);
  return outcome(body, res.status, kind);
}
