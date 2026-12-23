// engine/shell/shell.typecheck.ts
// Compile-time checks of the shell's options, read by the client types (tsc -p .); nothing imports this file.
// The dock lies over the scene, so the shell takes no camera inset any more (remark 3 of the approved mockup).

import type { ShellOptions } from './shell.ts';

const prefs = { get: () => null, set() {} };
export const plain: ShellOptions = { prefs };
// @ts-expect-error createShell has no inset option: nothing the dock does moves the camera
export const withInset: ShellOptions = { prefs, inset: (_px: number) => {} };
export const noInsetKey: 'inset' extends keyof ShellOptions ? never : true = true;
