# Contributing to free-2d-3d-vtt

## Before you write code

- Read [how the code is put together](docs/architecture/overview.md) and the page of the part you change.
- A hole in the security goes to the maintainers privately: [SECURITY.md](SECURITY.md).
- For anything larger than a fix, open an issue first and say what you want to change and why.

## Rules of the code

- **The players' page never gets what only the game master knows.** The server sends each entity as its viewer's view
  (`shared/view.ts`). Public code never imports `engine/gm/`, `pages/gm/` or a scene's `gm.ts`.
- Code and comments are in English. The texts of the interface are Russian in the code and go through `t()` of
  `shared/i18n.ts`; add the English to `shared/lang/en.ts`, or to `engine/gm/lang/en.ts` when only the game master sees it.
  A message of a check of files or of a command stays a plain Russian template; its English is `shared/lang/checks-en.ts` or
  `tools/lang/en.ts`.
  `node tools/lang.mjs <file>` lists what a file lacks. A new ability, thing or example scene that comes with the table gets
  its English in `shared/lang/starter-en.ts`.
- The pages of `docs/en/` are short on purpose and are not a translation of the Russian guide. A change of the start, the
  entry or a button they quote changes them too; `tools/docs-en.test.mjs` finds a label that is gone.
- A comment says why the code is as it is. Who decided it and when belongs in the commit message.
- Files keep feet for speed and range, the world is in metres; `shared/units.ts` converts.
- Modules that Node runs directly (`shared/`, `server/`, whatever a test imports) use relative imports with the `.ts`
  extension and erasable TypeScript only: no enums, namespaces or parameter properties.
- A new module does one thing. When a function that joins parts grows past 300 lines, split it.

## Checks

```sh
npm run check          # types, tests, abilities, a build of the example with its leak checks
node --test            # the tests alone
node tools/smoke.mjs   # a short game on the example scenes and on a level from a file in a Chrome with no window, in Russian and in English, a few minutes; --lang ru or en plays one
```

On Windows, a test of files can be run as Linux and macOS would answer it:
`NODE_OPTIONS="--import file:///C:/path/to/tools/like-linux.mjs" node --test server/half-done.test.ts`.

A pull request runs the same checks on Linux and Windows, on the oldest Node.js the table supports and on a current one, on macOS
in a workflow of its own (it waits long for a machine at times),
and the game in the browser on Linux, in English and in Russian. Run it yourself after a change of what the pages do (`node tools/check.mjs --smoke` ends with
it): any error in the console of a page fails it. A fix comes with a test that fails without it.
What the people at the table will notice gets a line in [CHANGELOG.md](CHANGELOG.md), under `## Next`.

A new version is one commit and a tag: the number in `package.json` grows, `## Next` takes that number, and the tag is `v` and
the number. The tables of others compare their number with the one on `main` and say that a newer version is out, so the
number never grows before the rest is there.

## Releases

`node tools/pack.mjs` makes the archive that needs nothing installed for the system it runs on, `node tools/pack.mjs --try`
unpacks it and starts it with no Node in `PATH`. The workflow `release.yml` does both on every system and builds the image. Started
by hand it only builds and tries. A tag `v` + the version of `package.json` also puts the archives into a draft of a release, which
a person looks through and publishes, and sends the image to `ghcr.io`.

## Abilities, objects and scenes

`docs/en/abilities.md`, `docs/en/objects-format.md` and `docs/en/authoring.md` tell how to write them; in Russian they are
`docs/abilities.md`, `docs/objects.md` and `docs/AUTHORING.md`. A change to one page goes into its twin too. Describe rules in
your own words: text copied from a rulebook is not accepted. Pictures and models need a licence that allows sharing; name the author.

## Licence

What you contribute goes out under the GNU AGPL, version 3 or later, as the rest of the project.
