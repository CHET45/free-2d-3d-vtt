// One call that puts the 3D dice on either page: the page's own roll (`roll:throw`) is thrown in the dice strip, the
// landing is reported to the server (`roll:landed`), and the server's reveal (`roll`) stops dice still rolling.

import { LIMITS } from '../../shared/limits.ts';
import type { RollEvent, RollRequest } from '../../shared/protocol.ts';
import type { AppContext } from '../app.ts';
import { DOCK_MARGIN } from '../shell/layout.ts';
import { panelBox, uiScale } from '../shell/ui-scale.ts';
import type { Table3D as Table } from '../table/stage3d.ts';
import { createDiceLayer, type DiceLayer } from './layer.ts';
import { lookOf } from './look.ts';
import type { Quality } from './sim.ts';
import { createDiceView } from './view.ts';
import './dice.css';

export interface DiceOptions {
  /** The roller's dice look (`dice` of the character file); the default look when absent. */
  look?: () => unknown;
}

/** The dice preset from the page's quality: today the «Качество» switch; the quality settings feed it later. */
export function diceQuality(ctx: Pick<AppContext, 'state'>): Quality {
  return ctx.state.quality === false ? 'low' : 'high';
}

/** The roller's dice look: the selected character when it is the viewer's own, else the first own character. */
export function rollerLook(store: Pick<Table['store'], 'selection' | 'charOf' | 'myChars'>): unknown {
  const sel = store.selection();
  const mine = store.myChars();
  const picked = sel ? store.charOf(sel) : undefined;
  const c = picked && mine.some((m) => m.id === picked.id) ? picked : mine[0];
  return c && 'dice' in c ? c.dice : undefined;
}

export function attachDice(table: Table, o: DiceOptions = {}): DiceLayer {
  const { ctx } = table;
  const wire = table.store.wire;
  const layer = createDiceLayer({
    host: ctx.ui.hud,
    now: () => table.now(),
    addFrame: (hooks) => ctx.addFrame(hooks),
    quality: () => diceQuality(ctx),
    look: () => lookOf(o.look ? o.look() : rollerLook(table.store)),
    view: () => createDiceView({ antialias: !ctx.device.weak }),
    maxMs: LIMITS.rollMaxMs,
    // the table's label over the bottom panel tells the number (engine/table/ui/roll-toast.ts)
    readout: false,
    // the free stage: left of an open dock, over the bottom panel where it stands
    room: () => {
      const host = ctx.ui.hud;
      const shell = ctx.ui.shell;
      const stage = host.clientWidth || window.innerWidth / uiScale();
      const docked = shell.dock.width();
      const dock = docked > 0 ? docked + DOCK_MARGIN : 0;
      const p = panelBox(shell.hud.root);
      const centre = p.width > 0 ? p.left + p.width / 2 - panelBox(host).left : (stage - dock) / 2;
      return { stage, dock, centre };
    },
  });
  wire.on('roll:throw', (ev: RollEvent) => layer.throw(ev));
  wire.on('roll', (ev: RollEvent) => layer.reveal(ev.id));
  // A reset/reconnect snapshot is authoritative: old dice must neither land nor acknowledge a discarded roll later.
  wire.on('snapshot', () => layer.clear());
  // a landing that is lost on the way is harmless: the server shows the roll at its deadline anyway
  layer.onLanded((ev) => void wire.request('roll:landed', { id: ev.id }));

  if (new URLSearchParams(location.search).has('debug')) {
    Object.assign(window, {
      __dice: {
        layer,
        /** A real roll through the server, seen by this screen only unless `vis` says otherwise. */
        roll: (formula: string, label = '', vis: RollRequest['vis'] = 'me') => wire.request('roll', { formula, label, vis }),
        /** The page's rolls (`table.rolls`): the tray's choice, a roll as the tray or the sheet makes it. */
        rolls: table.rolls,
        /** This page's journal lines, to check where a roll landed. */
        journal: () => table.journal.entries(),
      },
    });
  }
  return layer;
}
