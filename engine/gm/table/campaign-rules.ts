// What the campaign allows the players and how it names the six stats: the parts of `campaign/settings.json` the GM
// would otherwise change by hand in the file. The server broadcasts the result to every screen, this one included.

import { html } from 'lit-html';
import type { Diagonal } from '../../../shared/diagonal.ts';
import { keepLang, type Lang, LANGS, setLang, t } from '../../../shared/i18n.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Policy } from '../../../shared/model.ts';
import { ownStatLabels, typedStatLabels } from '../../../shared/stat-labels.ts';
import type { Table } from '../../table/table.ts';
import { energyOn, statLabelsOf } from '../../table/state/magic.ts';
import { errorText } from '../../table/ui/errors.ts';
import { field } from '../../table/ui/field.ts';
import { mountView, type View } from '../../table/ui/view.ts';

const RIGHTS: ReadonlyArray<[keyof Omit<Policy, 'maxOwned'>, string, string]> = [
  ['playerCreate', t('Создавать себе персонажей'), t('Кнопка «Создать» появится в окне «Кем вы играете?»')],
  ['claims', t('Забирать свободных персонажей'), t('Персонажи без игрока видны в окне «Кем вы играете?»')],
  ['playerUploads', t('Загружать картинки'), t('Портреты и фигурки своих персонажей')],
  ['playerModels', t('Загружать модели'), t('Файлы .glb для фигурок. Тяжёлая модель замедлит стол у всех')],
  ['playerDraw', t('Рисовать на карте'), t('«Карандаш» в «Инструментах». Стереть игрок может лишь своё')],
  ['playerMessages', t('Писать друг другу в журнале'), t('Игрок выбирает в журнале другого игрока; остальные игроки этих сообщений не видят')],
  ['showWounds', t('Видеть, насколько ранен противник'), t('Под именем чужой фигурки слово и полоска: «цел», «ранен», «еле стоит», «повержен». Чисел игроки не получают; их у одной фигурки открывает её меню')],
  ['anyDevice', t('Пускать под именем с любого устройства'), t('Для домашней сети: без этой галочки новый браузер под занятым именем ждёт вашего ответа. При личных ссылках ничего не меняет')],
];

const [LO, HI] = LIMITS.maxOwned;

async function patch(table: Table, req: { policy: Partial<Policy> } | { statLabels: string[] } | { wealth: string[] } | { title: string } | { energy: boolean } | { diagonal: Diagonal } | { lang: Lang }): Promise<void> {
  const r = await table.store.wire.request('campaign:patch', req);
  if (!r.ok) table.toast(t`Не сохранено: ${errorText(r)}`);
}

/** «Что можно игрокам» of the section «Игроки». */
export function mountPlayerRights(host: HTMLElement, table: Table): View {
  const { store } = table;
  return mountView(host, store, ['campaign', 'phase'], () => {
    const { policy } = store.campaign();
    const off = store.phase() !== 'ready';
    return html`<div class="gm-item gm-rights"><b>${t('Что можно игрокам')}</b>
      ${RIGHTS.map(([key, label, tip]) => html`<label class="gm-check" title=${tip}><input type="checkbox" name=${key} .checked=${policy[key]} ?disabled=${off}
        @change=${(e: Event) => void patch(table, { policy: { [key]: (e.target as HTMLInputElement).checked } })}>${label}</label>`)}
      <label class="gm-field"><span>${t('Персонажей у одного игрока')}</span><input class="inp" type="number" name="maxOwned" min=${LO} max=${HI} ?disabled=${off}
        ${field<number>({
          value: policy.maxOwned, format: String,
          parse: (raw) => (/^\d+$/.test(raw.trim()) && Number(raw) >= LO && Number(raw) <= HI ? Number(raw) : undefined),
          commit: (n) => void patch(table, { policy: { maxOwned: n } }),
        })}></label>
      <p class="gm-note">${t('Предел считается, когда игрок создаёт или забирает персонажа сам; вы можете выдать и больше. Кто входит по личной ссылке, получает персонажей только от вас.')}</p>
    </div>`;
  });
}

/** «Название кампании» of the section «Настройки»: the players read it where they choose whom to play. */
export function mountCampaignTitle(host: HTMLElement, table: Table): View {
  const { store } = table;
  return mountView(host, store, ['campaign', 'phase'], () => html`<div class="gm-item"><label class="gm-field"><span>${t('Название кампании')}</span>
    <input class="inp" type="text" name="title" maxlength=${LIMITS.title} ?disabled=${store.phase() !== 'ready'}
      ${field<string>({
        value: store.campaign().title, format: (s) => s,
        parse: (raw) => raw.trim() || undefined,
        commit: (title) => void patch(table, { title }),
      })}></label><p class="gm-note">${t('Игроки видят его, когда выбирают персонажа.')}</p></div>`);
}

/** «Характеристики» of the section «Настройки»: the names of the six stats on every sheet. */
export function mountStatLabels(host: HTMLElement, table: Table): View {
  const { store } = table;
  return mountView(host, store, ['campaign', 'phase'], () => {
    // as the sheets of this page show them: the set a campaign began with follows the language of the page until it is typed over
    const labels = statLabelsOf(store);
    const off = store.phase() !== 'ready';
    return html`<div class="gm-item gm-stats"><b>${t('Характеристики')}</b><div class="gm-stats-row">
      ${labels.map((label, i) => html`<input class="inp" type="text" aria-label=${t`Характеристика ${i + 1}`} maxlength=${LIMITS.statLabel} ?disabled=${off}
        ${field<string>({
          value: label, format: (s) => s,
          parse: (raw) => raw.trim() || undefined,
          // the server's list as it is now: another name may have come since this field was drawn
          // the other five go as the file has them, not as this page shows them; the name this page shows for an untouched
          // table, typed back, is the table's own again (typedStatLabels)
          commit: (s) => void patch(table, { statLabels: typedStatLabels(store.campaign().statLabels, i, s, store.campaign().lang ?? 'ru') }),
        })}>`)}
    </div><p class="gm-note">${ownStatLabels(store.campaign().statLabels, store.campaign().statLabelsOwn === true) ? t('Так они подписаны в листах у всех.') : t('Так они подписаны в листах. Пока вы их не меняли, у каждого они на языке его страницы; изменённые у всех будут такими, как вы набрали.')}</p></div>`;
  });
}

/** «Достаток» of the section «Настройки»: what each level means, in the GM's words; the players read it in the sheet. */
export function mountWealthTexts(host: HTMLElement, table: Table): View {
  const { store } = table;
  const levels = LIMITS.wealth[1] + 1;
  const texts = (): string[] => Array.from({ length: levels }, (_, i) => store.campaign().wealth?.[i] ?? '');
  return mountView(host, store, ['campaign', 'phase'], () => html`<details class="gm-item gm-wealth"><summary><b>${t('Достаток')}</b></summary>
    <p class="gm-note">${t('Что значит каждый уровень в вашей игре. Игрок читает это в листе, у «Уровня достатка». Можно оставить пустым.')}</p>
    ${texts().map((s, i) => html`<label class="gm-field"><span>${t`Уровень ${i}`}</span><input class="inp" type="text" maxlength=${LIMITS.wealthText} ?disabled=${store.phase() !== 'ready'}
      ${field<string>({
        value: s, format: (v) => v, parse: (raw) => raw.trim(),
        commit: (v) => void patch(table, { wealth: texts().map((t, n) => (n === i ? v : t)) }),
      })}></label>`)}</details>`);
}

/** «Проклятая энергия» of the section «Настройки»: the addition of the Jujutsu Kaisen rules, words and tools. */
export function mountEnergySwitch(host: HTMLElement, table: Table): View {
  const { store } = table;
  return mountView(host, store, ['campaign', 'chars', 'phase'], () => html`<div class="gm-item"><label class="gm-check">
    <input type="checkbox" name="energy" .checked=${energyOn(store)} ?disabled=${store.phase() !== 'ready'}
      @change=${(e: Event) => void patch(table, { energy: (e.target as HTMLInputElement).checked })}>${t('Дополнение «Проклятая энергия»')}</label>
    <p class="gm-note">${t('Правила по «Магической битве»: в листах «Сл техник» и «Атака ПЭ», в «Партии» запас ПЭ, у предметов отметка «Заряжен». Без него в листах «Сл заклинаний» и «Атака заклинанием». Числа одни и те же, данные листов не меняются.')}</p></div>`);
}

const DIAGONALS: ReadonlyArray<[Diagonal, string]> = [
  ['straight', t('По прямой')], ['one', t('Как одна клетка')], ['alternate', t('Через раз: 5, 10, 5')],
];

/** «Диагональ по клеткам» of the section «Настройки»: one rule for the ruler, the read-out of a drag and the ring of speed. */
export function mountDiagonal(host: HTMLElement, table: Table): View {
  const { store } = table;
  return mountView(host, store, ['campaign', 'phase'], () => html`<div class="gm-item"><label class="gm-field"><span>${t('Диагональ по клеткам')}</span>
    <select class="inp" name="diagonal" ?disabled=${store.phase() !== 'ready'}
      @change=${(e: Event) => void patch(table, { diagonal: (e.target as HTMLSelectElement).value as Diagonal })}>
      ${DIAGONALS.map(([id, name]) => html`<option value=${id} ?selected=${id === (store.campaign().diagonal ?? 'straight')}>${name}</option>`)}</select></label>
    <p class="gm-note">${t('Так на плоской карте считают линейка, подпись хода и круг скорости. Шесть клеток по 5 футов наискось: по прямой 42 фута, как одна клетка — 30, через раз — 45. Дальность способностей и их области всегда меряются по прямой.')}</p></div>`);
}

/** «Язык стола»: what the page of a player is in until his browser chooses another («⋯» at the bottom panel). */
export function mountTableLang(host: HTMLElement, table: Table): View {
  const { store } = table;
  return mountView(host, store, ['campaign', 'phase'], () => html`<div class="gm-item"><label class="gm-field"><span>${t('Язык стола для игроков')}</span>
    <select class="inp" name="table-lang" ?disabled=${store.phase() !== 'ready'} @change=${(e: Event) => {
        // the GM set it for the others: their own page keeps the words it has
        keepLang();
        void patch(table, { lang: (e.target as HTMLSelectElement).value as Lang });
      }}>
      ${LANGS.map(([id, name]) => html`<option value=${id} ?selected=${id === (store.campaign().lang ?? 'ru')}>${name}</option>`)}</select></label>
    <p class="gm-note">${t('На этом языке стол видят игроки, которые не выбрали свой в меню «⋯». Ваше меню «⋯» меняет язык сразу и вашей страницы, и стола; здесь игрокам можно задать другой, чем у вас.')}</p></div>`);
}

/** What the GM's page says once it has come back in another language: a mark of this tab, taken at the next start. */
const TOLD_KEY = 'dnd3d:lang-told';
const told = (value?: 'table' | 'page' | 'same'): string | null => {
  try {
    const was = sessionStorage.getItem(TOLD_KEY);
    if (value) sessionStorage.setItem(TOLD_KEY, value);
    else sessionStorage.removeItem(TOLD_KEY);
    return was;
  } catch {
    return null;
  }
};

/**
 * The choice of a language in the menu «⋯» on the GM's page: one press for his page and for the table, so that the
 * players who chose none read the same language. A helper's page is a player's and changes itself alone.
 */
export function mountLangPick(table: Table): void {
  const { store } = table;
  table.hudButtons.setLangPick({
    heading: t('ЯЗЫК СТОЛА'),
    label: t('Язык стола'),
    pick: (to) => void (async () => {
      let moved: 'table' | 'page' | 'same' = 'page';
      if (store.phase() !== 'ready') moved = 'page';
      // the table speaks it already: nothing has changed for the players, and the GM is not told that it has
      else if ((store.campaign().lang ?? 'ru') === to) moved = 'same';
      else {
        const r = await store.wire.request('campaign:patch', { lang: to });
        if (r.ok) moved = 'table';
      }
      told(moved);
      setLang(to);
    })(),
  });
  const was = told();
  if (was === 'table') table.toast(t('Язык сменился и у игроков, которые не выбирали свой. Отдельно от вашего язык игроков задают в «Настройках»'), 'lang');
  else if (was === 'same') table.toast(t('Сменился язык вашей страницы. Стол уже говорил на нём: у игроков ничего не изменилось'), 'lang');
  else if (was === 'page') table.toast(t('Сменился язык только этой страницы: стол не ответил. Язык для игроков задают в «Настройках»'), 'lang');
}
