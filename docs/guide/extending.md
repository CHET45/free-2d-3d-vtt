# Как добавлять функции

In English: [en/extending.md](../en/extending.md).

| Что | Где |
|---|---|
| API сцены (ярусы, места, анимации) | `engine/scene.ts`, сборка всего вместе — `engine/app.ts` |
| Стены и комнаты | `engine/room.ts` |
| Материалы и текстуры | `engine/core/materials.ts`, `engine/core/textures.ts` |
| Камера, свет, линейка | `engine/world/` |
| Кому достаются щелчки и клавиши (камера, фигурки, линейка, метки) | `engine/input-core.ts`, `engine/input.ts` |
| Интерфейс и стили | `engine/ui.ts`, `engine/style.css`; области экрана, док и окна — `engine/shell/` |
| Стол: состояние, фигурки, карточка, лист, выбор персонажа | `engine/table/` |
| Фигурки: детали, картинки на подставке, модели GLB, редактор вида | `engine/table/figure/`, `engine/table/look-editor.ts`; каталог деталей — `shared/figure.ts` |
| Анимации способностей: блоки, примитивы, эффекты в коде, лаборатория | `engine/fx/`; реестр блоков, проверка и тайминг — `shared/fx/` |
| Прицеливание и применение способностей | `engine/table/aiming.ts`, `engine/table/casts.ts`, сборка вместе — `engine/table/abilities.ts` |
| Бой по раундам | счётчик — `shared/turn.ts`, длительности — `shared/lasting.ts`; полоса раунда — `engine/table/turns.ts` и `engine/table/ui/turn-bar.ts`, фишки под фигурками — `engine/table/lasting-chips.ts`; кнопки ведущего — `engine/gm/table/turn-tab.ts` |
| Кто может действовать и что видят игроки | правило действий — `shared/permissions.ts` (`mayAct`), правило видимости — `shared/view.ts` (`seenLevel`); раздел «Партия» — `engine/gm/table/party-tab.ts` |
| Слой ведущего и его консоль | `engine/gm/` (консоль — `engine/gm/console.ts`), `engine/gm/table/`; раздел «Способности» — `engine/gm/table/abilities/` |
| Связь со своей страницы: часы сервера, метки, ловушки | `engine/net/`, у ведущего — `engine/gm/net.ts` |
| Общие типы, проверка файлов, права | `shared/` |
| Сервер: стол, файлы кампании, загрузки | `server/`, запуск — `server/server.mjs` |
| Сборка, запуск, новая сцена, кампания | `tools/` |

Проверить всё разом: `node tools/check.mjs [сцена]` — типы страниц и сервера, граница 2D и 3D, переводы, тесты, способности, которые идут со столом, и сборка сцены (по умолчанию `example`); первый шаг, который не прошёл, останавливает проверку. По отдельности: `node node_modules/typescript/bin/tsc --noEmit -p .`, `node node_modules/typescript/bin/tsc -p tsconfig.server.json`, `node --test`, `node tools/build.mjs имя-сцены`.

Замер фигурок: откройте страницу с `?debug` в адресе и в консоли браузера вызовите `__tokens.stress(40, 'mix')` (16 собранных фигурок, 16 картинок и 8 моделей, видны только на этом экране), затем `await __tokens.bench()`: камера сделает оборот, и придут время кадра (среднее и 95-й процентиль), вызовы отрисовки и треугольники. `__tokens.clear()` убирает толпу. Там же `__fx` играет и останавливает анимации способностей только на этом экране (`__fx.list()`, `__fx.shot(id, t)`, `__fx.stats()`; подробно — в [docs/abilities.md](../abilities.md)).

В `package.json` есть скрипты `start`, `dev`, `check`, `test`, `build` и `new-scene` — те же `node tools/…` и `node --test`. Если в пути к папке есть `&` (как `D&D`) и `npm run` на Windows ломается (так бывает со старыми версиями npm), запускайте `node` напрямую или файлы `.cmd` и `.sh`.

## Ресурсы

Модели и текстуры сцен, которые идут со столом, и собранные фигурки процедурные: строятся в браузере кодом (своя сцена может взять и модель GLB из своей папки, `b.asset`). Используются [three.js](https://threejs.org), [Socket.IO](https://socket.io) (MIT) и [lit-html](https://lit.dev) (BSD-3-Clause). Модели GLB читают загрузчики из поставки three.js с декодерами [Draco](https://google.github.io/draco/) (Apache-2.0) и [meshoptimizer](https://github.com/zeux/meshoptimizer) (MIT).

Модели GLB в репозиторий не входят: вещь библиотеки с моделью ждёт свой файл в папке `assets/` кампании (`campaign/assets/`, когда кампания лежит в папке программы). Берите модели под лицензией, которая разрешает распространение, и записывайте автора, источник и лицензию каждой.
