// Whether this Node can run the table: the code is TypeScript that Node runs as it is from 22.18 on. This file imports
// nothing: an older Node stops at the first import of a .ts file with an error that says nothing to a game master, so
// tools/run.mjs asks here before it loads any (tools/node-version.test.mjs). The launchers run it as a program before they
// install anything: exit code 1 with the word why.

/** Why this Node cannot run the table, or null when it can. */
export function nodeVersionProblem(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  if (major > 22 || (major === 22 && minor >= 18)) return null;
  return `Нужен Node.js 22.18 или новее (сейчас ${version}). Скачайте его с https://nodejs.org и запустите снова.\nNode.js 22.18 or newer is needed (this is ${version}). Get it from https://nodejs.org and start again.`;
}

// `isMain` of tools/main.mjs would be an import
if (/[\\/]node-version\.mjs$/.test(process.argv[1] || '')) {
  const problem = nodeVersionProblem();
  if (problem) {
    console.error(problem);
    process.exitCode = 1;
  }
}
