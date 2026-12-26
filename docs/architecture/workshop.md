# The character workshop

## How the workshop is put together

The character workshop (public, no server): `pages/workshop/` (entry, styles)

- `engine/workshop/` — the app, the ability editor, the draft and each character's sandbox in IndexedDB; the sandbox: `local-table.ts` runs the server's ops and fanout over `server/world-core.ts` in the page, `sandbox-world.ts` splits the world into the character's file and the kept sandbox — a GLB put on the arena becomes a thing of the file — `session.ts` binds them, `gm-mount.ts` mounts the GM's console and tools for the GM view; the build allows `engine/gm/**` and the server modules of `tools/workshop-boundary.mjs`
- `shared/zip.ts`
- `shared/portable*.ts` — the archive `<id>.character.zip`: `character.json`, `media/`, the guide; the old `.jjk.json` still reads; `portable-things.ts` is the things of «Созидание» in the file: the campaign's catalog for a character with the technique and the player's own, GLB models only (a thing of parts is refused); `collide` of a model shape is its hidden collision parts, the workshop measures one box from the model (`measuredCollide`); a changed catalog thing comes back as a draft of its own id (`submitter` names who sent it) that replaces it on accept, keeping the GM's members, `solid` and `walk` among them), `server/portable-import.ts` with `tools/portable.mjs` (export for players, reviewed import; things go to `campaign/library-drafts`, which the server never reads, until `accept-thing` moves one to `library/`; `LibraryItem.by` names the author character
- `tools/build-workshop.mjs` — the static build
- `engine/table/ui/info-tip.ts` is the «i» mark of the sheet and the workshop, its texts in `shared/help.ts` (a test checks every key used has a text); `shared/ai-guide.ts` writes the guide for the players' AI (`ИНСТРУКЦИЯ-ДЛЯ-ИИ.md`); its English rules are `shared/ai-guide-en.ts`, `guideFile(lang)` gives the name and the text for a language.
- The language: the page has no server to name one, so a script in `pages/workshop/index.html` takes `?lang=`, the browser's kept choice or the first language of the browser, by the rule of `tools/first-language.mjs` (`engine/workshop/lang.test.ts` compares the two); the start card has the switch. The words are in `engine/workshop/lang/` (`shared.md`, «The words of the interface»).
