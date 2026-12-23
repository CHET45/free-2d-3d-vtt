// Held items. The same recipe serves either hand: `c.hand` names it, and the item is drawn on that hand's frame,
// whose +Y runs along the grip and +Z forward. Poles stand on the floor beside the hand.

import type { PartId } from '../../../../shared/figure.ts';
import type { FrameName } from '../rig.ts';
import type { PartContext, PartEntry } from './types.ts';

const handOf = (c: PartContext): FrameName => (c.hand === 'left' ? 'handL' : 'handR');
const armOf = (c: PartContext): FrameName => (c.hand === 'left' ? 'armL' : 'armR');
/** Away from the body, along the X of the arm's frame. */
const outward = (c: PartContext) => (c.hand === 'left' ? 1 : -1);

/** The katana's blade bends back by this much at its middle. */
const KATANA_BEND = (6 * Math.PI) / 180;

export const HELD: Readonly<Record<PartId<'held'>, PartEntry>> = {
  none: { build() {} },
  sword: {
    build(pen, c) {
      pen.on(handOf(c)).paint('dark');
      pen.rod([0, -0.06, 0], [0, 0.08, 0], 0.02);
      pen.paint('accent').box(0.2, 0.04, 0.05).at(0, 0.1, 0);
      pen.paint('metal').box(0.06, 0.85, 0.02).at(0, 0.12 + 0.425, 0);
    },
  },
  katana: {
    build(pen, c) {
      pen.on(handOf(c)).paint('dark');
      pen.rod([0, -0.14, 0], [0, 0.1, 0], 0.018);
      pen.paint('accent').cylinder(0.045, 0.045, 0.012).at(0, 0.125, 0);
      pen.paint('metal');
      pen.box(0.035, 0.5, 0.012).at(0, 0.13 + 0.25, 0);
      const joint = 0.13 + 0.5;
      pen.box(0.035, 0.5, 0.012).at(0, joint + Math.cos(KATANA_BEND) * 0.25, -Math.sin(KATANA_BEND) * 0.25).turn(-KATANA_BEND, 0, 0);
    },
  },
  spear: {
    build(pen, c) {
      const [x, , z] = c.rig.frames[handOf(c)].p;
      pen.on('root').paint('wood');
      // the rounded butt end touches the floor
      pen.rod([x, 0.03, z], [x, 1.95, z], 0.03);
      pen.paint('metal').cone(0.045, 0.22).at(x, 1.95 + 0.12, z);
    },
  },
  staff: {
    build(pen, c) {
      const [x, , z] = c.rig.frames[handOf(c)].p;
      pen.on('root').paint('wood');
      pen.rod([x, 0.03, z], [x, 1.72, z], 0.03);
      pen.paint('accent').glow(0.3).sphere(0.075).at(x, 1.72 + 0.07, z);
    },
  },
  shield: {
    build(pen, c) {
      const g = c.rig;
      const out = outward(c);
      const x = out * (g.armR + 0.035);
      const y = -g.armLength * 0.68;
      pen.on(armOf(c)).paint('accent');
      pen.cylinder(0.3, 0.3, 0.045).turn(0, 0, Math.PI / 2).at(x, y, 0.02);
      pen.paint('metal');
      pen.torus(0.3, 0.02).turn(0, Math.PI / 2, 0).at(x, y, 0.02);
      pen.sphere(0.06).at(x + out * 0.03, y, 0.02);
    },
  },
  orb: {
    build(pen, c) {
      pen.on(handOf(c)).paint('accent').glow(0.8);
      pen.sphere(0.11).at(0, 0.08 + 0.11, 0.04);
    },
  },
};
