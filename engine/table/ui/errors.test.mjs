// Refusals as the Russian sentences of S4 §10.8.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorText, uploadErrorText } from './errors.ts';

test('every ack code of the server and the two the client makes has its sentence', () => {
  const expected = {
    'not-found': 'этого уже нет — возможно, ведущий удалил или скрыл',
    forbidden: 'это может делать только владелец персонажа или ведущий',
    locked: 'ведущий закрыл листы от правки',
    act: 'сейчас ваш персонаж не может действовать',
    taken: 'этого персонажа уже забрал другой игрок',
    rate: 'слишком часто — попробуйте через секунду',
    stale: 'данные успели измениться — попробуйте ещё раз',
    conflict: 'текст успел изменить кто-то ещё',
    internal: 'ошибка на сервере — причина в «Настройках» ведущего, «Журнал сервера»',
    offline: 'нет связи с сервером',
    timeout: 'сервер не ответил — попробуйте ещё раз',
  };
  for (const [code, sentence] of Object.entries(expected)) assert.equal(errorText({ code }), sentence, code);
});

test('a bad value and a limit name the server reason after a colon, and stand alone without one', () => {
  assert.equal(errorText({ code: 'bad-input', msg: 'имя не длиннее 60 символов' }), 'сервер не принял значение: имя не длиннее 60 символов');
  assert.equal(errorText({ code: 'limit', msg: 'не больше 24 счётчиков' }), 'достигнут предел: не больше 24 счётчиков');
  assert.equal(errorText({ code: 'bad-input' }), 'сервер не принял значение');
  assert.equal(errorText({ code: 'limit', msg: '   ' }), 'достигнут предел');
});

test('the reason of other codes is not shown, and an unknown code is a plain refusal', () => {
  assert.equal(errorText({ code: 'act', msg: 'stopped' }), 'сейчас ваш персонаж не может действовать');
  for (const code of ['nope', '', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(errorText({ code }), 'сервер отклонил действие', code);
  }
});

test('upload codes of the checks, the ticket and POST /upload become one sentence per group', () => {
  const groups = [
    [['read'], 'Не удалось прочитать картинку. Подойдут PNG, JPG или WebP.'],
    [['policy'], 'Загрузку отключил ведущий.'],
    [['too-big', 'length'], 'Файл слишком большой.'],
    [['limit'], 'Сервер больше не берёт файлы: запас на этот вечер вышел или в кампании их слишком много. Скажите ведущему.'],
    [['type', 'dims', 'model'], 'Сервер не принял файл: формат или размер не подходят.'],
    [['busy', 'rate'], 'Сервер занят другими загрузками — попробуйте ещё раз.'],
    [['full'], 'На сервере кончилось место для файлов.'],
    [['io', 'auth', 'offline', 'timeout', 'internal', '', 'constructor', 'valueOf'], 'Не удалось загрузить файл. Попробуйте ещё раз.'],
  ];
  for (const [codes, sentence] of groups) for (const code of codes) assert.equal(uploadErrorText(code), sentence, code);
});
