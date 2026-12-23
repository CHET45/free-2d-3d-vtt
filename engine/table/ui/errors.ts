// A refusal as a Russian sentence. The request texts start in lower case: they follow «Не сохранено: » or
// «Не получилось: » in a toast.

/** The refusal of an act, as a whole sentence for hints and toasts. */
export const ACT = 'Сейчас ваш персонаж не может действовать';

const REQUEST: Record<string, string> = {
  'bad-input': 'сервер не принял значение',
  'not-found': 'этого уже нет — возможно, ведущий удалил или скрыл',
  forbidden: 'это может делать только владелец персонажа или ведущий',
  locked: 'ведущий закрыл листы от правки',
  act: 'сейчас ваш персонаж не может действовать',
  turn: 'сейчас не ход этой фигурки',
  taken: 'этого персонажа уже забрал другой игрок',
  limit: 'достигнут предел',
  rate: 'слишком часто — попробуйте через секунду',
  stale: 'данные успели измениться — попробуйте ещё раз',
  conflict: 'текст успел изменить кто-то ещё',
  internal: 'ошибка на сервере — причина в «Настройках» ведущего, «Журнал сервера»',
  range: 'цель вне дальности',
  wall: 'на пути стена, ведите фигурку в обход',
  entry: 'фигурку на эту карту ставит ведущий',
  waiting: 'под этим именем играют с другого устройства — ведущий видит вашу просьбу',
  offline: 'нет связи с сервером',
  timeout: 'сервер не ответил — попробуйте ещё раз',
};
/** Only for these two does the server's own message say more than the code. */
const WITH_REASON = new Set(['bad-input', 'limit']);

const TOO_BIG = 'Файл слишком большой.';
const NOT_TAKEN = 'Сервер не принял файл: формат или размер не подходят.';
const BUSY = 'Сервер занят другими загрузками — попробуйте ещё раз.';
const UPLOAD: Record<string, string> = {
  read: 'Не удалось прочитать картинку. Подойдут PNG, JPG или WebP.',
  policy: 'Загрузку отключил ведущий.',
  limit: TOO_BIG,
  'too-big': TOO_BIG,
  length: TOO_BIG,
  type: NOT_TAKEN,
  dims: NOT_TAKEN,
  model: NOT_TAKEN,
  busy: BUSY,
  rate: BUSY,
  full: 'На сервере кончилось место для файлов.',
};

// Own keys only: a code such as "constructor" must not find a member of Object.prototype.
const lookup = (table: Record<string, string>, code: string): string | undefined => (Object.hasOwn(table, code) ? table[code] : undefined);

/** For the ack of a request: the server's codes, plus 'timeout' and 'offline' made on this side. */
export function errorText(res: { code: string; msg?: string }): string {
  const text = lookup(REQUEST, res.code) ?? 'сервер отклонил действие';
  const reason = typeof res.msg === 'string' ? res.msg.trim() : '';
  return WITH_REASON.has(res.code) && reason ? `${text}: ${reason}` : text;
}

/** For the checks before an upload, the ticket ack and the answer of POST /upload. */
export function uploadErrorText(code: string): string {
  return lookup(UPLOAD, code) ?? 'Не удалось загрузить файл. Попробуйте ещё раз.';
}
