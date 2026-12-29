// The zones of a 2D map: the zone a cast left and the GM's zones, flat under the figurines — the outline of the
// common model (shared/objects/zones.ts `areaOutline`) filled and edged in the zone's colour; a wall is its outline
// drawn thick, a dome its circle with a second ring. The aura of an object is a soft ring round it. Each zone has its
// chip, the common one of engine/table/zone-chips.ts: «Барьер ∞», «Туман · ещё 2 р.», with «Снять» for the GM and the player
// whose cast left it. A zone fades in at the moment the server gives it and out when it goes, as on the 3D page.

import type { Table } from '../engine/table/table.ts';
import { createZoneChips, zoneChipLabel, zoneDetails, zoneSpecs, type ZoneSpec } from '../engine/table/zone-chips.ts';
import type { Id, Vec2 } from '../shared/model.ts';
import { areaOutline } from '../shared/objects/zones.ts';
import type { App2d, DrawFrame } from './app.ts';

export interface Zones2d {
  /** The outline of a zone on the map, metres; null when there is none. */
  outline(id: Id): Vec2[] | null;
  dispose(): void;
}

const FADE_MS = 400;
/** A zone players do not see, on the GM's page. */
const HIDDEN = 0.4;
/** The weakest a fill or an edge is drawn, so that a zone of fill 0 still shows where it is. */
const MIN_FILL = 0.08;
const MIN_EDGE = 0.35;

interface Shape {
  spec: ZoneSpec;
  /** The outline on the map, metres. */
  pts: Vec2[];
  /** Where its chip stands: the middle of the outline. */
  mid: Vec2;
}

/** The outline of a zone in map metres: scaled, turned by its facing (+Z forward at 0) and put at its place. */
export function zoneOutline(s: Pick<ZoneSpec, 'area' | 's' | 'p' | 'ry'>): Vec2[] {
  const c = Math.cos(s.ry);
  const n = Math.sin(s.ry);
  return areaOutline(s.area).map(([x, z]): Vec2 => [s.p[0] + (x * c + z * n) * s.s, s.p[2] + (-x * n + z * c) * s.s]);
}

function middle(pts: readonly Vec2[]): Vec2 {
  let x = 0;
  let z = 0;
  for (const p of pts) {
    x += p[0];
    z += p[1];
  }
  return pts.length ? [x / pts.length, z / pts.length] : [0, 0];
}

export function attachZones2d(table: Table<App2d>, o: { select?(id: Id): void } = {}): Zones2d {
  const { ctx, store } = table;
  let shapes: Shape[] = [];
  let fading: (() => void) | null = null;
  const chips = createZoneChips(table, ctx.ui.labelLayer, { select: (id) => o.select?.(id), changed: () => sync() });

  const fadeOf = (s: ZoneSpec, now: number): number => {
    if (now < s.since) return 0;
    const appear = Math.min(1, (now - s.since) / FADE_MS);
    // an end set ahead (a wreck with the cast's lead) is not past yet: no more than whole
    return s.end === null ? appear : appear * Math.min(1, Math.max(0, 1 - (now - s.end) / FADE_MS));
  };
  /** It still comes in or goes out. */
  const moving = (s: ZoneSpec, now: number): boolean => now < s.since + FADE_MS || (s.end !== null && now < s.end + FADE_MS);

  function sync(): void {
    const now = table.clock.now();
    const round = store.turn()?.round ?? 1;
    const keep = new Set<string>();
    shapes = [];
    let busy = false;
    for (const spec of zoneSpecs(table)) {
      if (spec.end !== null && now - spec.end >= FADE_MS) continue;
      if (!ctx.floors.here(spec.p[1])) continue;
      const pts = zoneOutline(spec);
      shapes.push({ spec, pts, mid: middle(pts) });
      if (moving(spec, now)) busy = true;
      if (!spec.zone) continue;
      keep.add(spec.key);
      chips.show({
        key: spec.key, id: spec.id, label: zoneChipLabel(spec.name, spec.rounds, spec.lasting), color: spec.color, hidden: spec.hidden,
        lasting: spec.lasting, canDrop: spec.canDrop, details: spec.lasting ? zoneDetails(round, spec) : [],
      });
    }
    chips.keep(keep);
    ctx.markDirty('under');
    if (busy && !fading) {
      // frames only while a zone comes or goes; then one sync drops what has gone
      fading = ctx.addFrame(() => {
        ctx.markDirty('under');
        const t = table.clock.now();
        if (shapes.some((s) => moving(s.spec, t))) return true;
        fading?.();
        fading = null;
        sync();
        return false;
      });
    }
  }

  const trace = (g: CanvasRenderingContext2D, f: DrawFrame, pts: readonly Vec2[]): void => {
    g.beginPath();
    pts.forEach(([x, z], i) => {
      const [sx, sy] = f.toScreen(x, z);
      if (i === 0) g.moveTo(sx, sy);
      else g.lineTo(sx, sy);
    });
    g.closePath();
  };

  const offDraw = ctx.addDraw('under', (g, f) => {
    const now = table.clock.now();
    for (const { spec: s, pts } of shapes) {
      const k = fadeOf(s, now) * (s.hidden ? HIDDEN : 1);
      if (k <= 0 || pts.length < 2) continue;
      g.save();
      trace(g, f, pts);
      g.fillStyle = s.color;
      g.strokeStyle = s.color;
      const look = s.look;
      if (!s.zone) {
        // an aura: a soft glow inside its ring
        g.globalAlpha = k * Math.max(MIN_FILL, look.fill) * 0.6;
        g.fill();
        g.globalAlpha = k * Math.max(MIN_EDGE, look.edge) * 0.7;
        g.lineWidth = 2;
        g.stroke();
        g.restore();
        continue;
      }
      if (look.body !== 'wall') {
        g.globalAlpha = k * Math.max(MIN_FILL, look.fill) * (look.body === 'haze' ? 0.8 : 0.6);
        g.fill();
      }
      g.globalAlpha = k * Math.max(MIN_EDGE, look.edge);
      g.lineWidth = look.body === 'wall' ? Math.max(4, 0.3 * f.view.scale) : 2.5;
      if (s.hidden) g.setLineDash([10, 6]);
      g.stroke();
      if (look.body === 'dome' && s.area.shape === 'circle') {
        // a dome from above: its rim, and a ring inside where it rises
        const [cx, cy] = f.toScreen(s.p[0], s.p[2]);
        g.globalAlpha = k * Math.max(MIN_EDGE, look.edge) * 0.5;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(cx, cy, s.area.r * s.s * 0.62 * f.view.scale, 0, Math.PI * 2);
        g.stroke();
      }
      g.restore();
    }
    for (const { spec: s, mid } of shapes) {
      if (!s.zone) continue;
      const [x, y] = f.toScreen(mid[0], mid[1]);
      const on = now >= s.since && s.end === null && x > -40 - f.pad && y > -40 - f.pad && x < f.screen.w + 40 + f.pad && y < f.screen.h + 40 + f.pad;
      chips.place(s.key, x, y, on);
    }
  }, 10);

  const offStore = store.on(['objects', 'env'], () => sync());
  const offTurn = store.on('turn', () => sync());
  const offFloors = ctx.floors.onChange(() => sync());
  // the labels' switch turns the chips into dots and back
  const offToggle = ctx.onToggle((id) => {
    if (id === 'labels') sync();
  });
  sync();

  return {
    outline: (id) => shapes.find((s) => s.spec.id === id && s.spec.zone)?.pts ?? null,
    dispose() {
      offDraw();
      offStore();
      offTurn();
      offFloors();
      offToggle();
      fading?.();
      chips.dispose();
    },
  };
}
