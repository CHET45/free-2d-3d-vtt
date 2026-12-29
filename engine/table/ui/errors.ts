// A refusal as a sentence of the page's language. The request texts start in lower case: they follow «Не сохранено: » or
// «Не получилось: » in a toast.

import { heard, lang, t } from '../../../shared/i18n.ts';
import type { Settings } from '../../../shared/model.ts';

/** The refusal of an act, as a whole sentence for hints and toasts. */
export const ACT = t('Сейчас ваш персонаж не может действовать');

/** The same while the GM holds the table on pause; the server says it in the same words (server/requests.ts). */
export const PAUSED = t('Стол на паузе: ходить, применять способности и открывать двери пока нельзя');
/** The damage of a line of the journal pressed twice at one moment, on two pages of the GM as a rule: the second press changes nothing. */
export const DEALT = t('По этой строке хиты уже изменили мгновение назад, второй раз они не изменились. Если нужно ещё раз, нажмите снова у этой строки в журнале');
/** Why one's own character may not act now. */
export const whyNot = (s: Pick<Settings, 'paused'>): string => (s.paused === true ? PAUSED : ACT);

const REQUEST: Record<string, string> = {
  'bad-input': t('сервер не принял значение'),
  'not-found': t('этого уже нет — возможно, ведущий удалил или скрыл'),
  forbidden: t('это может делать только владелец персонажа или ведущий'),
  locked: t('ведущий закрыл листы от правки'),
  act: t('сейчас ваш персонаж не может действовать'),
  turn: t('сейчас не ход этой фигурки'),
  taken: t('этого персонажа уже забрал другой игрок'),
  limit: t('достигнут предел'),
  rate: t('слишком часто — попробуйте через секунду'),
  stale: t('данные успели измениться — попробуйте ещё раз'),
  conflict: t('текст успел изменить кто-то ещё'),
  internal: t('ошибка на сервере — причина в «Настройках» ведущего, «Журнал сервера»'),
  range: t('цель вне дальности'),
  wall: t('на пути стена, ведите фигурку в обход'),
  entry: t('фигурку на эту карту ставит ведущий'),
  paused: t('стол на паузе, подождите ведущего'),
  counter: t('не хватает счётчика, который тратит способность'),
  waiting: t('под этим именем играют с другого устройства — ведущий видит вашу просьбу'),
  offline: t('нет связи с сервером'),
  timeout: t('сервер не ответил — попробуйте ещё раз'),
};
/** Only for these two does the server's own message say more than the code. */
const WITH_REASON = new Set(['bad-input', 'limit']);

const TOO_BIG = t('Файл слишком большой.');
const NOT_TAKEN = t('Сервер не принял файл: формат или размер не подходят.');
const BUSY = t('Сервер занят другими загрузками — попробуйте ещё раз.');
const UPLOAD: Record<string, string> = {
  read: t('Не удалось прочитать картинку. Подойдут PNG, JPG или WebP.'),
  policy: t('Загрузку отключил ведущий.'),
  limit: t('Сервер больше не берёт файлы: запас на этот вечер вышел или в кампании их слишком много. Скажите ведущему.'),
  'too-big': TOO_BIG,
  length: TOO_BIG,
  type: NOT_TAKEN,
  dims: NOT_TAKEN,
  model: NOT_TAKEN,
  busy: BUSY,
  rate: BUSY,
  gone: t('Файл не сохранён: папки кампании сейчас нет на месте. Когда ведущий вернёт её, загрузите файл ещё раз.'),
  full: t('На сервере кончилось место для файлов.'),
};

// Own keys only: a code such as "constructor" must not find a member of Object.prototype.
const lookup = (table: Record<string, string>, code: string): string | undefined => (Object.hasOwn(table, code) ? table[code] : undefined);

/** For the ack of a request: the server's codes, plus 'timeout' and 'offline' made on this side. */
export function errorText(res: { code: string; msg?: string }): string {
  const text = lookup(REQUEST, res.code) ?? t('сервер отклонил действие');
  const reason = typeof res.msg === 'string' ? res.msg.trim() : '';
  if (!WITH_REASON.has(res.code) || !reason) return text;
  const why = heard(reason);
  // a reason of the checks of files, whose words only the GM's page and the workshop have, is not shown in another language
  return lang() !== 'ru' && why === reason && /[А-Яа-яЁё]/.test(why) ? text : `${text}: ${why}`;
}

/** A thing asked for (made, taken out) and no answer: pressed again it goes under the same id (state/once.ts). */
export const MAYBE_MADE = t('Сервер не ответил, предмет мог появиться. Нажмите ещё раз: второго не будет');

/** What to tell of a refused act: the server's own sentence when it sent one, else the words for its code. */
export const refusalText = (res: { code: string; msg?: string }): string => (res.msg ? heard(res.msg) : errorText(res));

/** For the checks before an upload, the ticket ack and the answer of POST /upload. */
export function uploadErrorText(code: string): string {
  return lookup(UPLOAD, code) ?? t('Не удалось загрузить файл. Попробуйте ещё раз.');
}

const NO_PHONE = t('Способности применяют с компьютера или планшета');
/** What a phone says in place of a cast; the game master is told where his part of it is at hand there too. */
export const noCastsText = (gm: boolean): string =>
  (gm ? `${NO_PHONE}. ${t('Урон, хиты и состояния меняются в меню фигурки: долгое касание или правый щелчок')}` : NO_PHONE);
