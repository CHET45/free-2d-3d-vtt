// The modules of the server the character workshop runs in the page (engine/workshop/local-table.ts): the operations
// of the table over a world in memory, nothing that reads or writes files. tools/build-workshop.mjs allows exactly these
// of server/, and server/browser-safe.test.ts checks that none of them reaches Node, the store or another server module.
export const BROWSER_SERVER = [
  'server/world-core.ts', 'server/ops.ts', 'server/object-ops.ts', 'server/objects.ts', 'server/fanout.ts', 'server/casts.ts', 'server/cast-deals.ts',
  'server/effects.ts', 'server/does.ts', 'server/conditions.ts', 'server/step-counters.ts', 'server/open-hp.ts',
];
