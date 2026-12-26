// The server of the next scene, for tools/run.mjs: a change of scene has the next server read its program while the one before
// still plays, so the table is away only while the campaign changes hands, however slow the disk is. The process that waits
// touches nothing of the campaign, its lock or the port before it is told the scene, and it lives from the end of the build to
// the change: a change called off, a server that fell and the end of tools/run.mjs end it too.

import { fork } from 'node:child_process';

/** The longest a change of scene waits for the program to be read; the table plays on, and the next server then starts as at any other time. */
const AHEAD_MS = 60_000;

/** Whether the environment allows it: VTT_AHEAD=0 is for a computer with little memory, where a process more may cost the one that plays. */
export const aheadAllowed = (env = process.env) => env.VTT_AHEAD?.trim() !== '0';

/** @param {{ script: string, waitMs?: number, on?: boolean }} o `script`: the program of the child, tools/run.mjs; `on`: false starts nothing ahead */
export function nextServer({ script, waitMs = AHEAD_MS, on = true }) {
  /** @type {{ kid: import('node:child_process').ChildProcess, id: number } | null} */
  let ahead = null;

  /** Nobody goes to another scene after all. `id`: only the one made for that ask. */
  function drop(id = ahead?.id) {
    if (ahead === null || ahead.id !== id) return;
    ahead.kid.kill();
    ahead = null;
  }

  return {
    drop,
    /** Starts the process that waits, for the ask `id`; there is one at most. Resolves when it is ready, gone or too slow; never rejects. */
    ready(id, args, env) {
      drop();
      if (!on) return Promise.resolve();
      const kid = fork(script, args, { env: { ...process.env, ...env, DND3D_AHEAD: '1' }, stdio: 'inherit' });
      ahead = { kid, id };
      return new Promise((done) => {
        const timer = setTimeout(() => {
          // one that has not read it by now would only be in the way of the next
          if (ahead?.kid === kid) drop();
          done();
        }, waitMs);
        const over = () => {
          clearTimeout(timer);
          done();
        };
        const gone = () => {
          if (ahead?.kid === kid) ahead = null;
          over();
        };
        kid.once('message', over);
        kid.once('error', gone);
        kid.once('exit', gone);
      });
    },
    /** The process of a scene's server: the one that waits when it takes the scene, else a new one. */
    async take(scene, args, env) {
      const kid = ahead?.kid;
      if (kid?.connected) {
        const took = await new Promise((done) => {
          kid.once('message', () => done(true));
          kid.once('exit', () => done(false));
          kid.send({ go: scene, env }, () => {});
        });
        if (ahead?.kid === kid) ahead = null;
        if (took) return kid;
      }
      return fork(script, [scene, ...args], { env: { ...process.env, ...env }, stdio: 'inherit' });
    },
  };
}

/** In the process that waits: reads the program by `read`, then waits for its scene. It goes when nobody is left to tell it one. */
export async function waitForScene(read) {
  const alone = () => process.exit(0);
  process.once('disconnect', alone);
  const told = new Promise((resolve) => process.once('message', resolve));
  await read();
  process.send({ ahead: true });
  const { go, env } = await told;
  process.send({ took: true });
  process.off('disconnect', alone);
  delete process.env.DND3D_AHEAD;
  Object.assign(process.env, env);
  return go;
}
