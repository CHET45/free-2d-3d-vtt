// What every page shows of a thing that remembers its holders (the Core): who holds it (or that it flies, or hangs
// nobody's with no floor under it, as over the pit), its marks and the figurines it remembers, as one line in the top bar. Public: the server sends `memo` and the carrier to every viewer; a remembered figurine he does not get is «кто-то».

import * as THREE from 'three';
import type { Id } from '../../../../../shared/model.ts';
import { MEMO } from '../../../../../shared/objects/traits/jjk/memo.ts';
import { motionRuns, poseAt } from '../../../../../shared/objects/motion.ts';
import type { ObjectView } from '../../../../../shared/view.ts';
import type { Table3D as Table } from '../../../stage3d.ts';
import { t } from '../../../../../shared/i18n.ts';

/** The name a page shows for a figurine: its label, else its character's name. */
function figureName(table: Table, id: Id): string {
  const tok = table.store.token(id);
  if (tok === undefined) return t('фигурка не на сцене');
  return tok.label ?? table.store.char(tok.char)?.name ?? t('фигурка');
}

/** A floor further below a resting thing than this, metres, and it hangs. */
const HANGS = 0.3;

/** Where a thing nobody holds is: in flight, hanging (no floor right under its bottom), or simply nobody's. */
export function memoWhere(flying: boolean, hanging: boolean): string {
  return flying ? t('в полёте') : hanging ? t('висит, ничьё') : t('ничьё');
}

/** Mounts the line; returns its removal. */
export function mountMemoChip(table: Table): () => void {
  const host = document.createElement('div');
  host.className = 'memo-chip';
  host.hidden = true;
  table.ctx.ui.shell.top.appendChild(host);
  const below = new THREE.Vector3();
  /** True when nothing stands right under the bottom of the scene piece `o` where it rests now. */
  const hangs = (o: Extract<ObjectView, { view: 'gm' | 'public' }>): boolean => {
    const pivot = table.ctx.pieces.get(o.id)?.pivot;
    if (pivot === undefined) return false;
    const p = poseAt(o, table.clock.now()).p;
    below.set(pivot.x + p[0], pivot.y + p[1], pivot.z + p[2]);
    const ground = table.ctx.groundBelow(below, 0.05);
    return ground === null || ground.y < below.y - HANGS;
  };
  const render = () => {
    const lines: string[] = [];
    for (const o of table.store.objects()) {
      const memo = o.view === 'absent' ? undefined : o.traits?.['jjk.memo'];
      if (o.view === 'absent' || memo === undefined) continue;
      const c = o.carrier;
      const flying = motionRuns(o.motion, table.clock.now());
      if (flying && o.motion !== undefined) setTimeout(render, Math.max(50, o.motion.t0 + o.motion.dur - table.clock.now() + 50));
      const where = c === undefined ? memoWhere(flying, !flying && hangs(o)) : c.kind === 'token' ? t`у ${figureName(table, c.id)}` : t('ничьё');
      const marks = '●'.repeat(memo.marks) + '○'.repeat(Math.max(0, MEMO.MARKS - memo.marks));
      const past = memo.past.length === 0 ? t('никого') : memo.past.map((id) => (id === null ? t('кто-то') : figureName(table, id))).join(', ');
      lines.push(t`${o.name}: ${where} · отметки ${marks} · помнит: ${past}`);
    }
    host.hidden = lines.length === 0;
    host.textContent = lines.join('  |  ');
    host.title = t('Отметки владельца и двое прошлых владельцев');
  };
  const offs = [table.store.on(['objects', 'tokens', 'chars'], render)];
  render();
  return () => {
    for (const off of offs) off();
    host.remove();
  };
}
