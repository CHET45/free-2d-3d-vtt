// The guide for a player's AI (ChatGPT, Claude and the like) that edits `character.json` of a character archive
// `.character.zip` of the workshop: the rules of the file written by hand, then the reference of the animation blocks written
// from the registry, the same source as docs/fx-reference.md, so that it cannot drift from the checker.
// tools/build-workshop.mjs writes it next to the workshop, tools/portable.mjs export into and next to the archives, and
// the workshop's button «Инструкция для ИИ» copies it. Public: the players' AI reads all of it. The rules in English are in
// ai-guide-en.ts: a change here goes there too (lang: the whole file as is).

import { KINDS } from './objects/traits/jjk/construct.ts';
import { LIMITS } from './limits.ts';
import { PORTABLE_LIMITS, sizeText } from './portable-assets.ts';
import { THING_TIER_NAMES, THINGS_MAX } from './portable-things.ts';
import { renderReference } from './fx/reference.ts';
import { SKILLS } from './sheet.ts';

import { rulesEn } from './ai-guide-en.ts';
import type { Lang } from './i18n.ts';
import { AI_GUIDE_NAME, AI_GUIDE_NAME_EN } from './portable.ts';
import { WORKSHOP_URL } from './workshop-url.ts';

export { AI_GUIDE_NAME };
export { WORKSHOP_URL };


function rules(): string {
  return `# Инструкция для ИИ: как править персонажа из архива .character.zip

Этот текст для ИИ (ChatGPT, Claude и других), которого игрок просит поправить своего персонажа для настольной игры
для этого стола. Персонаж хранится в архиве \`<id>.character.zip\`. Игрок даст тебе из него файл \`character.json\` (или весь архив)
и скажет, что поменять. Твоя задача — вернуть \`character.json\` целиком, с этой правкой и без лишних изменений.

## Главные правила

1. Верни \`character.json\` целиком, строгим JSON в UTF-8. Без комментариев, без висячих запятых, без сокращений вроде «...остальное без изменений».
2. Меняй только то, о чём просили. Порядок и значения остальных полей не трогай.
3. Не меняй \`format\`, \`version\`, \`character.id\`, \`character.owner\`, \`character.kind\`, \`character.unique\`.
4. Картинки и модели лежат в архиве отдельными файлами в папке \`media/\`. Их не трогай и не пересоздавай.
   Не меняй список \`media\` и id картинок и моделей (\`portrait\`, \`look.model\`, \`look.image\`, \`things[].model\`
   и другие ссылки на \`media\`). Новую картинку или модель игрок добавит сам в мастерской.
5. Не меняй \`id\` существующих способностей, вещей и элементов листа. Новому элементу дай новый id: латиница в нижнем регистре,
   цифры и дефис, до 40 знаков, например \`atk-katana\`. Внутри одного списка id не повторяются.
6. Если поле непонятно — оставь его как есть.
7. Если не уверен, что правка пройдёт проверку, скажи об этом игроку. Игрок откроет файл в мастерской${WORKSHOP_URL && `
   (${WORKSHOP_URL})`}: она примет и весь архив, и один \`character.json\` поверх открытого
   персонажа, и покажет ошибки, если они есть.

## Устройство архива

\`\`\`
character.json            лист, способности, вещи
media/<id>                картинки (png, jpg, webp) и модели (glb); имя файла — id из списка media
ИНСТРУКЦИЯ-ДЛЯ-ИИ.md      этот текст
\`\`\`

\`character.json\`:

\`\`\`json
{
  "format": "jjk-character",
  "version": 2,
  "character": { … лист персонажа … },
  "abilities": [ { … способность … } ],
  "media": [ { "id": "29f1280f86439ee5416b.png", "name": "портрет.png" } ],
  "statLabels": ["Сила", "Ловкость", "Телосложение", "Интеллект", "Мудрость", "Харизма"],
  "things": [ { … вещь для Созидания … } ]
}
\`\`\`

Пределы: архив до ${sizeText(PORTABLE_LIMITS.file)}, все файлы \`media/\` вместе до ${sizeText(PORTABLE_LIMITS.assets)}, одна картинка
до ${sizeText(PORTABLE_LIMITS.image)}, одна модель GLB до ${sizeText(PORTABLE_LIMITS.model)}.

## Лист: \`character\`

- \`name\`, \`subtitle\` — имя и строка под ним.
- \`level\` (1–20), \`class\`, \`origin\`, \`profession\` — уровень, класс, происхождение, профессия (строки).
- \`stats\` — ровно шесть целых чисел в порядке \`statLabels\`. Индекс характеристики везде: 0 Сила, 1 Ловкость,
  2 Телосложение, 3 Интеллект, 4 Мудрость, 5 Харизма.
- \`ceAbility\` — индекс характеристики проклятой энергии (0–5) или \`null\`.
- \`speed\` — скорость в футах.
- \`nightSight\` — на сколько футов персонаж сам видит в темноте; нет поля — как все.
- \`vitals\` — \`hp\`, \`hpMax\`, \`hpTemp\` и \`counters\` (счётчики: \`id\`, \`name\`, \`cur\`, \`max\` или \`null\`,
  \`reset\`: \`"none"\`, \`"short"\` или \`"long"\`, \`pinned\`: показывать на панели).
- \`saves\` — шесть чисел владения спасбросками: 0 нет, 1 владение, 2 компетентность.
- \`skills\` — владение навыками, \`{ "<id навыка>": 1 }\`. Id навыков: ${SKILLS.map((s) => `\`${s.id}\``).join(', ')}.
- \`customSkills\` — свои навыки: \`id\`, \`name\`, \`stat\` (индекс), \`prof\` (0–2).
- \`attacks\` — атаки: \`id\`, \`name\`, \`stat\` (индекс или \`null\`), \`prof\` (true/false), \`hit\` (добавка к попаданию),
  \`damage\` (формула вроде \`"1d8+3"\`), \`range\` (текст вроде \`"30/120 фт"\`), \`note\`, \`bonuses\`.
- \`features\` — особенности: \`id\`, \`name\`, \`source\` (\`class\`, \`origin\`, \`feat\`, \`profession\`, \`oath\`, \`other\`),
  \`when\` (\`passive\`, \`action\`, \`bonus\`, \`reaction\`), \`text\`, \`counter\` (id счётчика или \`null\`), \`bonuses\`.
- Бонус: \`{ "to": "<цель>", "ref": null, "n": 1, "stat": null }\`. Цели: \`defense\`, \`hpMax\`, \`speed\`, \`initiative\`,
  \`save\`, \`skill\`, \`passive\`, \`ceDc\`, \`ceAttack\`, \`hit\`. \`ref\` уточняет только \`save\` (индекс \`"0"\`–\`"5"\`),
  \`skill\` (id навыка или \`custom.<id>\`) и \`hit\` (id атаки); у остальных \`null\`. \`stat\` — индекс характеристики,
  чей модификатор прибавить, или \`null\`.
- \`overrides\` — числа, заданные вручную вместо расчёта. Не добавляй их без просьбы игрока: лист всё считает сам.
- \`wealth\` — уровень достатка 0–6 или \`null\`.
- \`bio\` — блоки «О себе»: \`id\`, \`title\`, \`text\`, \`vis\` (\`"me"\` только владелец, \`"gm"\` владелец и ведущий, \`"party"\` все).
- \`sections\` — свои разделы листа.
- \`records\` — записи: инвентарь, страницы. У каждой записи своя видимость; не делай её шире без просьбы игрока.
- \`abilities\` — порядок id способностей на панели. Каждый id должен быть в массиве \`abilities\` файла. Там же лежат способности, которые дают предметы (\`ability\` у предмета).
- \`defense\` — итоговая Защита (10 + модификатор Ловкости + бонусы); стол пересчитает её сам, менять не нужно.

## Способность: элемент \`abilities\`

Карточка: \`id\`, \`name\`, \`icon\` (\`glyph\` — один-два знака, \`color\` — \`#rrggbb\`; по желанию \`frame\` — рамка: technique,
attack, reaction, domain, curse, state или support — и \`svg\` — рисунок из фигур SVG в квадрате 64×64 без обёртки \`<svg>\`,
главное в середине 14…50, \`currentColor\` — цвет значка, атрибуты в одинарных кавычках, без текста, \`style\`, ссылок и картинок),
\`description\` (своими словами,
без чисел урона), \`cost\` (подпись цены, например \`"2 заряда, действие"\`), \`range\` (футы или \`null\`), \`target\`.

\`target.kind\` и область \`target.area\`:

| kind | area | что выбирают | range |
|---|---|---|---|
| \`self\` | нет или \`circle\` | ничего | \`null\` |
| \`token\` | нет или \`circle\` | фигурку | футы |
| \`point\` | нет, \`circle\` или \`rect\` | точку на земле | футы |
| \`direction\` | обязательно \`cone\` или \`line\` | направление | \`null\` |

Область: \`{ "shape": "circle", "radius": 10 }\`, \`{ "shape": "cone", "length": 15, "angle": 60 }\`,
\`{ "shape": "line", "length": 30, "width": 5 }\`, \`{ "shape": "rect", "length": 10, "width": 10 }\`.
\`"relocate": "caster"\` в \`target\` переносит персонажа к цели; тогда в анимации нужен ровно один блок \`dash\`.

Необязательные поля:
- \`roll\` — броски при применении: \`hit\` (формула или \`"ce"\` — Атака ПЭ листа), \`damage\` (формула;
  \`"heals": true\` рядом с ней — эти кубики лечат),
  \`attack\` (список id атак листа), \`doubles\`, \`near\` (обычная дистанция в футах; дальше — с помехой),
  \`save\`: \`{ "stat": 1, "half": true }\` — спасбросок целей (индекс характеристики) и остаётся ли при успехе половина урона.
  Сл берётся из листа, здесь её не пишут.
- \`choice\` — сколько потратить перед прицелом: \`{ "kind": "energy", "counter": "<id счётчика>", "name": "Заряды", "min": 1, "max": "ce" }\`
  (\`counter\` — название счётчика на листе латиницей через дефис: «Заряды» — \`zaryady\`; \`name\` — само название),
  можно \`area\`, \`height\`, \`hp\` — прирост за очко.
- \`does\` — что меняется на столе: \`{ "kind": "swap", "at": 0.2 }\`, \`{ "kind": "charge" }\`,
  \`{ "kind": "extend", "of": "<id>", "turns": 2 }\`, \`{ "kind": "end", "of": "<id>" }\`,
  \`{ "kind": "state", "state": "<id>", "n": "up", "max": 3 }\`, \`{ "kind": "summon", "char": "<id>", "at": 0.5 }\`
  (фигурка спутника того же владельца выходит на сцену), \`{ "kind": "dismiss", "char": "<id>" }\` (уходит со сцены).

Поля, которые ставит ведущий (\`status\`, \`approvedTag\`, \`remarks\`, \`castBy\` и другие), не трогай.

## Вещи для Созидания: \`things\`

Вещи, которые персонаж с техникой Созидания может создавать: весь каталог кампании и свои вещи игрока. Ведущий
проверяет каждую новую или изменённую вещь. Изменённая вещь каталога после проверки заменяет прежнюю у всех, новая
появляется в каталоге. Вещей не больше ${THINGS_MAX}. Вещь, которую ты не менял, оставь в файле как есть.

\`\`\`json
{ "id": "lom", "name": "Лом", "kind": "Инструменты", "note": "Тяжёлый стальной лом.",
  "model": "6048395204955a4a2567.glb", "height": 1.1, "yaw": 0,
  "collide": [ { "kind": "box", "size": [0.12, 1.1, 0.04], "at": [0, 0, 0], "color": "#8a8a8a" } ],
  "hp": 10, "tough": 2, "tier": 2 }
\`\`\`

- \`kind\` — раздел каталога, одно из: ${KINDS.join(', ')}.
- \`tier\` — сложность (к цене в проклятой энергии стол сам прибавляет надбавку за размер, 0–3): ${THING_TIER_NAMES.map((name, i) => `${i + 1} ${name}`).join(', ')}.
- Каждая вещь — модель GLB. Вещей из простых фигур (\`shape\`) больше нет: с таким полем файл не примут.
- \`model\` — id модели GLB из списка \`media\`. Модель загружает игрок в мастерской; ты её не меняй.
- \`height\` — высота модели в метрах (от 0.05 до ${LIMITS.shapeSize}); \`yaw\` — поворот: 0, 90, 180 или 270.
- \`collide\` — невидимые части, о которые на столе спотыкаются фигурки; модель даёт только вид. Мастерская сама меряет
  по модели одну коробку при каждой смене модели, высоты или поворота, так что не трогай это поле.
  Если всё же правишь: от 1 до ${LIMITS.shapeParts} частей \`box\` (\`size\` [ширина, высота, глубина], \`at\` — середина нижней грани,
  \`ry\` — поворот вокруг вертикали в радианах), \`cyl\` (\`r\`, \`h\`, \`at\` — середина низа) или \`ball\` (\`r\`, \`at\` — центр),
  у каждой \`color\` "#rrggbb" (его не видно). Метры, y вверх, начало в середине основания, перед вдоль +z; части
  поворачиваются вместе с вещью, но не с \`yaw\` модели. Без \`collide\` вещь — столбик шириной 0,6 высоты.
- \`hp\` — хиты вещи (0 — хитов нет, урон её не ломает); \`tough\` — прочность: самый слабый удар, который её повреждает.
- \`note\` — что это за вещь, глазами персонажа, без цифр.
- Не пиши \`dc\` и \`defects\`: Сл проверки и таблицу дефектов ставит ведущий. С ними файл не примут.

## Анимация: \`fx\`

\`fx\` — это \`{ "blocks": [ … ], "palette": { … } }\`. Каждый блок — объект с \`type\` и параметрами из справочника ниже.

- Длины в футах, время в секундах, углы в градусах.
- Связывай блоки событиями, а не вычисленными секундами: дай блоку \`"id": "shot"\`, а следующему —
  \`"at": "shot.hit"\` (или \`"shot.hit+0.1"\`). События: \`start\`, \`hit\` (у блоков, где он есть), \`end\`.
- Блоки, которые повторяются вместе, копируют друг у друга \`repeat\`, \`every\` и \`stagger\`.
- Не пиши параметр, если подходит значение по умолчанию.
- \`id\` давай только блоку, на который ссылаются.
- Цвета: \`#rrggbb\` в нижнем регистре или \`$имя\` из \`palette\`; \`$main\` — цвет значка.
- Не добавляй блоки \`code\` с эффектами, которых нет в справочнике.

Ниже — полный справочник блоков, параметров и пределов (на английском, его пишет сама программа проверки).

---

`;
}

/** The whole guide: the rules, then the reference without its «do not edit» line. */
export function aiGuide(lang: Lang = 'ru'): string {
  const reference = renderReference(lang).replace(/^<!--[^\n]*-->\n+/, '');
  return `${lang === 'en' ? rulesEn() : rules()}${reference.endsWith('\n') ? reference : `${reference}\n`}`;
}

/** The guide as a file, in a language of the table or of the page. */
export const guideFile = (lang: Lang): { name: string; text: string } => ({ name: lang === 'en' ? AI_GUIDE_NAME_EN : AI_GUIDE_NAME, text: aiGuide(lang) });
