// Marks on a 2D map: «here», a pulsing set of rings in its author's colour (the GM's red) with the author's name, gone
// by itself after a few seconds; a new mark of the same person replaces the old one. The tool «Метка» (key M, or
// Alt+click) is the common mark switch (engine/net/mark-switch.ts); a mark the GM sends with «Метка наводит камеры
// игроков» brings the players' view to it.

import { markHue, markSwitch, type MarkSwitch } from '../engine/net/mark-switch.ts';
import type { Mark } from '../engine/net/protocol.ts';
import type { Table } from '../engine/table/table.ts';
import type { Vec3 } from '../shared/model.ts';
import type { App2d } from './app.ts';
import { t } from '../shared/i18n.ts';

/** A mark lives this long, seconds, and fades over the last FADE of them. */
const LIFE = 6;
const FADE = 1.2;
const GM_COLOR = '#ff4d3d';
/** The rings grow from this radius to RING_MAX, CSS pixels. */
const RING_MIN = 10;
const RING_MAX = 46;

export function markColor(m: Pick<Mark, 'gm' | 'name'>): string {
  return m.gm ? GM_COLOR : `hsl(${markHue(m.name)} 85% 60%)`;
}

export interface Marks2d {
  show(m: Mark): void;
  dispose(): void;
}

interface Live { x: number; y: number; z: number; color: string; name: string; who: string; t: number }

export function createMarks2d(ctx: App2d): Marks2d {
  const live: Live[] = [];
  let ticking = false;

  const offDraw = ctx.addDraw('over', (g, f) => {
    for (const m of live) {
      if (!ctx.floors.here(m.y)) continue;
      const [sx, sy] = f.toScreen(m.x, m.z);
      const out = Math.min(1, (LIFE - m.t) / FADE);
      g.strokeStyle = m.color;
      g.lineWidth = 3;
      for (let j = 0; j < 3; j++) {
        const p = (m.t * 0.9 + j / 3) % 1;
        g.globalAlpha = (1 - p) * 0.95 * out;
        g.beginPath();
        g.arc(sx, sy, RING_MIN + p * (RING_MAX - RING_MIN), 0, Math.PI * 2);
        g.stroke();
      }
      // the pin over the spot
      const bob = Math.sin(m.t * 4) * 3;
      g.globalAlpha = out;
      g.fillStyle = m.color;
      g.beginPath();
      g.arc(sx, sy - 22 + bob, 7, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.moveTo(sx - 5, sy - 18 + bob);
      g.lineTo(sx + 5, sy - 18 + bob);
      g.lineTo(sx, sy - 6 + bob);
      g.closePath();
      g.fill();
      g.beginPath();
      g.arc(sx, sy, 3, 0, Math.PI * 2);
      g.fill();
      if (m.name) {
        g.font = '600 13px system-ui, sans-serif';
        const w = g.measureText(m.name).width + 22;
        const tx = sx - w / 2;
        const ty = sy - 58 + bob;
        g.fillStyle = 'rgba(14,16,17,0.88)';
        g.beginPath();
        g.roundRect(tx, ty, w, 22, 7);
        g.fill();
        g.fillStyle = m.color;
        g.fillRect(tx, ty, 4, 22);
        g.fillStyle = '#fff';
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillText(m.name, tx + 12, ty + 11.5);
      }
      g.globalAlpha = 1;
    }
  });

  const tick = (dt: number): boolean => {
    for (let i = live.length - 1; i >= 0; i--) {
      live[i].t += dt;
      if (live[i].t > LIFE) live.splice(i, 1);
    }
    ctx.markDirty('over');
    ticking = live.length > 0;
    return ticking;
  };

  return {
    show(mark) {
      const who = mark.gm ? '#gm' : mark.name;
      // a new mark from the same person replaces their previous one
      for (const m of live) if (m.who === who) m.t = Math.max(m.t, LIFE - 0.4);
      live.push({ x: mark.p[0], y: mark.p[1], z: mark.p[2], color: markColor(mark), name: mark.gm ? '' : mark.name, who, t: 0 });
      ctx.floorButtons.hint(ctx.floors.of(mark.p[1]));
      ctx.markDirty('over');
      if (!ticking) {
        ticking = true;
        const off = ctx.addFrame((dt) => {
          const more = tick(dt);
          if (!more) off();
          return more;
        });
      }
    },
    dispose() {
      offDraw();
      live.length = 0;
    },
  };
}

/**
 * The row «Метка» of «Инструменты» and the key M: while armed every click on the map is a mark at that spot,
 * otherwise Alt+click while no other tool is on. `allowed`: whether a mark can go now (the link is up).
 */
export function mountMarkTool2d(table: Table<App2d>, send: (p: Vec3) => void, allowed: () => boolean): MarkSwitch {
  const { ctx } = table;
  const pick = (x: number, y: number): Vec3 | null => {
    const [mx, mz] = ctx.toMap(x, y);
    return mx < 0 || mz < 0 || mx > ctx.size.w || mz > ctx.size.h ? null : [mx, ctx.floors.now().y, mz];
  };
  // Alt+click inside the ruler or placing is a point off the grid, not a mark
  const marker = markSwitch(ctx.input, pick, send, allowed, { toolsFirst: true });
  // Escape and another tool end the mark tool too, without a click on its row
  marker.onChange(() => table.hudButtons.refresh());
  const toggle = (): void => marker.setArmed(!marker.isArmed());
  table.hudButtons.addTool({ id: 'mark', label: t('Метка'), key: 'M', icon: 'pin', active: () => marker.isArmed(), toggle });
  ctx.input.bindKey('KeyM', (k) => {
    // a key held down repeats: the tool would blink
    if (k.repeat) return true;
    toggle();
    table.hudButtons.refresh();
    return true;
  });
  return marker;
}
