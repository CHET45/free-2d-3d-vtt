import type { ResolvedCode } from '../../../shared/fx/types.ts';
import { mulberry32 } from '../../../shared/rng.ts';
import { TAU, at, clamp01, direction, emptyFrame, envelope, line, polar, pose, sampler, smooth } from './math.ts';
import type { CodeEnv2d, CodeFx2d } from './types.ts';

export function handgun(env: CodeEnv2d, p: ResolvedCode<'handgun'>): CodeFx2d {
  const rand = mulberry32(env.seed);
  const flights = Array.from({ length: p.shots }, () => Array.from({ length: 10 }, () => ({ a: rand() * TAU, speed: 2 + rand() * 3 })));
  return sampler(env, (t) => {
    const frame = emptyFrame();
    const on = env.place(p.on);
    const to = env.place(p.to);
    if (!on || !to) return frame;
    const who = env.figure?.(p.on);
    const dir = direction(on, to, who?.facing);
    const last = p.fire + (p.shots - 1) * p.every;
    const alpha = envelope(t, env.life, 0.15, 0.15) * (1 - smooth((t - last - 0.25) / 0.25));
    const reach = (who?.radius ?? 0.6) * 0.75;
    const local = (x: number, z: number) => at(on, dir.x * z - dir.z * x, dir.z * z + dir.x * x);
    frame.over.push({ kind: 'path', points: [local(-0.06 * p.size, reach), local(0.06 * p.size, reach),
      local(0.06 * p.size, reach + 0.3 * p.size), local(-0.06 * p.size, reach + 0.3 * p.size)],
      closed: true, fill: true, width: 0.02, color: p.body, alpha, tag: 'gun' });
    const muzzle = local(0, reach + 0.3 * p.size);
    const dist = Math.hypot(to.x - muzzle.x, to.z - muzzle.z);
    const shotDir = direction(muzzle, to, who?.facing);
    let kick = 0;
    for (let s = 0; s < p.shots; s++) {
      const dt = t - p.fire - s * p.every;
      if (dt < 0) continue;
      if (dt < 0.12) kick = Math.max(kick, Math.sin(Math.PI * dt / 0.12));
      if (dt < 0.07) {
        const r = 0.25 * p.size * (1 - dt / 0.1);
        frame.over.push({ kind: 'path', points: Array.from({ length: 16 }, (_, i) => polar(muzzle,
          r * (i % 2 ? 0.35 : 1), i * TAU / 16 + s * 0.7)), closed: true, fill: true,
          width: 0, color: p.color, alpha: 1 - dt / 0.07, glow: 0.2, blend: 'lighter', tag: 'muzzle' });
      }
      if (dt > 0 && dt < 0.1 && dist > 1e-5) {
        const head = env.reducedMotion ? dist : Math.min(dist, dist * dt / 0.06);
        const tail = env.reducedMotion ? 0 : Math.max(0, head - 1.6);
        frame.over.push({ ...line([at(muzzle, shotDir.x * tail, shotDir.z * tail), at(muzzle, shotDir.x * head, shotDir.z * head)],
          0.04, p.color, 1 - clamp01((dt - 0.06) / 0.04), 'tracer'), glow: 0.07, blend: 'lighter' });
      }
      const hit = dt - 0.06;
      if (hit >= 0 && hit < 0.3) {
        flights[s].forEach((f, i) => {
          if (env.quality === 'low' && i % 2) return;
          const travel = env.reducedMotion ? 0.12 : hit;
          const point = polar(to, f.speed * travel, f.a);
          frame.over.push({ ...line([point, polar(to, Math.max(0, f.speed * travel - 0.12), f.a)],
            0.035, p.color, (1 - hit / 0.3) ** 2, 'spark'), glow: 0.05, blend: 'lighter' });
        });
      }
    }
    if (who && kick > 0 && !env.reducedMotion) {
      const recoil = pose(who.id);
      recoil.offset = { x: -dir.x * 0.08 * p.size * kick, z: -dir.z * 0.08 * p.size * kick };
      frame.poses.push(recoil);
    }
    return frame;
  });
}
