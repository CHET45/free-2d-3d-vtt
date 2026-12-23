# Contributing to free-2d-3d-vtt

## Before you write code

- Read [how the code is put together](docs/architecture/overview.md) and the page of the part you change.
- For anything larger than a fix, open an issue first and say what you want to change and why.

## Rules of the code

- **The players' page never gets what only the game master knows.** The server sends each entity as its viewer's view
  (`shared/view.ts`). Public code never imports `engine/gm/`, `pages/gm/` or a scene's `gm.ts`.
- Code and comments are in English; the interface is in Russian.
- A comment says why the code is as it is. Who decided it and when belongs in the commit message.
- Files keep feet for speed and range, the world is in metres; `shared/units.ts` converts.
- Modules that Node runs directly (`shared/`, `server/`, whatever a test imports) use relative imports with the `.ts`
  extension and erasable TypeScript only: no enums, namespaces or parameter properties.
- A new module does one thing. When a function that joins parts grows past 300 lines, split it.

## Checks

```sh
npm run check          # types, tests, abilities, a build of the example with its leak checks
node --test            # the tests alone
```

A pull request runs the same checks on Linux and Windows. A fix comes with a test that fails without it.

## Abilities, objects and scenes

`docs/abilities.md`, `docs/objects.md` and `docs/AUTHORING.md` tell how to write them (in Russian). Describe rules in your own
words: text copied from a rulebook is not accepted. Pictures and models need a licence that allows sharing; name the author.

## Licence

What you contribute goes out under the GNU AGPL, version 3 or later, as the rest of the project.
