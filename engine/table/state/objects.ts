// What the rows of the objects and the public card of one object show, computed from the store and from the pieces
// the page's own build made. Pure: no DOM, no three.js.

import type { Id, ObjectBody } from '../../../shared/model.ts';
import { byOf, hpOf, roundsOf } from '../../../shared/objects/traits/read.ts';
import type { Traited } from '../../../shared/objects/traits/read.ts';
import type { ObjectGm, ObjectPublic, ObjectView } from '../../../shared/view.ts';
import type { TableStore } from './store.ts';
import { t } from '../../../shared/i18n.ts';

export type RowKind = 'placed' | 'zone' | 'thing' | 'wall' | 'floor';
export interface ObjectRow {
  /** The record's id; for a scene piece nobody touched, its key. */
  id: Id;
  /** false: a scene piece without a record. */
  stored: boolean;
  kind: RowKind;
  name: string;
  /** GM: hit points as stored, or as the sheet of gm.ts gives them for an untouched piece; null for a thing without any. */
  hp: { hp: number; hpMax: number } | null;
  tough: number;
  wear: 0 | 1 | 2;
  hidden: boolean; gone: boolean; destroyed: boolean;
  /** Its record names a key this build of the scene does not have, or a side that stands elsewhere now (`fits` false). */
  orphan: boolean;
}

type RowPiece = { key: string; kind: 'thing' | 'wall' | 'floor'; name: string; hp: number; tough: number; fits(body: ObjectBody): boolean };

/** Only a side of a room carries a frame, so a record whose side is gone from the build still reads as a wall. */
function kindOf(body: ObjectBody, piece: RowPiece | undefined): RowKind {
  switch (body.kind) {
    case 'shape': return 'placed';
    case 'zone': return 'zone';
    case 'piece': return piece?.kind ?? (body.frame ? 'wall' : 'thing');
  }
}

function recordRow(o: ObjectView, piece: RowPiece | undefined): ObjectRow {
  const orphan = o.body.kind === 'piece' && (piece === undefined || !piece.fits(o.body));
  const row = { id: o.id, stored: true, kind: kindOf(o.body, piece), orphan };
  switch (o.view) {
    case 'gm': {
      const h = hpOf(o);
      return {
        ...row, name: o.name, hp: h.hpMax > 0 ? { hp: h.hp, hpMax: h.hpMax } : null, tough: h.tough, wear: o.wear,
        hidden: o.hidden, gone: o.gone, destroyed: o.wreck !== null,
      };
    }
    case 'public':
      return {
        ...row, name: o.name, hp: null, tough: 0, wear: o.wear,
        hidden: false, gone: false, destroyed: o.wreck !== null,
      };
    case 'absent':
      // hidden or removed, the viewer may not tell which: either way it is not on this screen's scene
      return {
        ...row, name: piece?.name ?? o.id, hp: null, tough: 0, wear: 0,
        hidden: false, gone: true, destroyed: false,
      };
  }
}

function pieceRow(p: RowPiece): ObjectRow {
  return {
    id: p.key, stored: false, kind: p.kind, name: p.name, hp: p.hp > 0 ? { hp: p.hp, hpMax: p.hp } : null, tough: p.tough,
    wear: 0, hidden: false, gone: false, destroyed: false, orphan: false,
  };
}

/**
 * Records joined with the pieces the scene built. `pieces`: ctx.pieces.list() reduced to what a row needs, with the sheets
 * of gm.ts on the GM page; `fits`: whether the record with this body belongs to the piece (ctx.pieces.fits), false for none.
 * The records come first in the store's order, then the pieces without a record in the order given. A key with a record
 * that does not fit gives the record's row alone: the server keeps one record per key, so the piece cannot get another.
 */
export function objectRows(s: TableStore, pieces: ReadonlyArray<RowPiece>): ObjectRow[] {
  const byKey = new Map(pieces.map((p) => [p.key, p]));
  const records = s.objects();
  const recorded = new Set(records.map((o) => o.id));
  return [
    ...records.map((o) => recordRow(o, o.body.kind === 'piece' ? byKey.get(o.id) : undefined)),
    ...pieces.filter((p) => !recorded.has(p.key)).map((p) => pieceRow(p)),
  ];
}

/** '' for wear 0, «Повреждено», «Сильно повреждено»; «Разрушено» when destroyed. */
export function wearText(wear: 0 | 1 | 2, destroyed: boolean): string {
  if (destroyed) return t('Разрушено');
  return wear === 0 ? '' : wear === 1 ? t('Повреждено') : t('Сильно повреждено');
}

/** '' for no counter, «осталось раундов: 2». */
export function roundsText(o: Traited): string {
  const r = roundsOf(o);
  return r ? t`осталось раундов: ${r.left}` : '';
}

/**
 * What the public card shows for an object this page holds, or for a piece of its own build that has no record (`piece`:
 * its name and note); null for an absent or unknown one. `by` and `rounds` are lines ready to show, '' for anything but a
 * zone and when there is nothing to say.
 */
/** What a player reads inside a stash: the public view holds it only once shown; the GM's record says whether it is. */
function insideOf(o: ObjectPublic | ObjectGm): string {
  if (o.view === 'gm') {
    const c = o.traits.container;
    return c === undefined || c.shown !== true ? '' : c.inside;
  }
  return o.traits?.container?.inside ?? '';
}

export interface ObjectCard {
  title: string; kind: 'object' | 'zone'; note: string; state: string; by: string; rounds: string;
  /** «Тайник»: what lies inside, once the GM shows it to players; '' otherwise (the GM's own card shows it then too). */
  inside: string;
  /** «Картинка»: the picture of the card, an asset id; absent when the thing has none. */
  picture?: string;
}

export function cardOf(s: TableStore, id: Id, piece?: { name: string; note: string }): ObjectCard | null {
  const o = s.object(id);
  if (o === undefined) return piece ? { title: piece.name, kind: 'object', note: piece.note, state: '', by: '', rounds: '', inside: '' } : null;
  if (o.view === 'absent') return null;
  const zone = o.body.kind === 'zone';
  return {
    title: o.name,
    kind: zone ? 'zone' : 'object',
    note: o.note,
    state: wearText(o.wear, o.wreck !== null),
    by: zone && byOf(o) !== '' ? t`от: ${byOf(o)}` : '',
    rounds: zone ? roundsText(o) : '',
    inside: insideOf(o),
    ...(o.traits?.picture?.card ? { picture: o.traits.picture.card } : {}),
  };
}
