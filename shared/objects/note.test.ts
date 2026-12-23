import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noteBlocks, notesText } from './note.ts';

test('a line «# Заголовок» starts a section with that heading', () => {
  assert.deepEqual(noteBlocks('# Как открыть\nРычаг на галерее.\n# Взлом\nСила Сл 15.'), [
    { kind: 'head', text: 'Как открыть' },
    { kind: 'para', text: 'Рычаг на галерее.' },
    { kind: 'head', text: 'Взлом' },
    { kind: 'para', text: 'Сила Сл 15.' },
  ]);
});

test('a text without «#» is one paragraph, its line breaks kept', () => {
  assert.deepEqual(noteBlocks('Тяжёлая стальная дверь.\nНа ней решётка.'), [{ kind: 'para', text: 'Тяжёлая стальная дверь.\nНа ней решётка.' }]);
});

test('an empty line parts two paragraphs; lines with «- » are one list', () => {
  assert.deepEqual(noteBlocks('Первый.\n\n\nВторой.\n- раз\n- два\nТретий.'), [
    { kind: 'para', text: 'Первый.' },
    { kind: 'para', text: 'Второй.' },
    { kind: 'list', items: ['раз', 'два'] },
    { kind: 'para', text: 'Третий.' },
  ]);
});

test('angle brackets and other marks stay text; «#» without a space or inside a line is no heading', () => {
  assert.deepEqual(noteBlocks('<b>жирный</b> & <script>x</script>\n#тег и # не заголовок'), [
    { kind: 'para', text: '<b>жирный</b> & <script>x</script>\n#тег и # не заголовок' },
  ]);
});

test('an empty text or blank lines give no blocks; a heading with nothing after it stays', () => {
  assert.deepEqual(noteBlocks(''), []);
  assert.deepEqual(noteBlocks('  \n\n '), []);
  assert.deepEqual(noteBlocks('\r\n# Итог \r\n'), [{ kind: 'head', text: 'Итог' }]);
  assert.deepEqual(noteBlocks('# '), []);
});

test('notes given as «heading → text» become one text of sections, which reads back the same', () => {
  const text = notesText({ 'Что это': 'Дверь узла.', 'Как открыть': 'Рычаг.\nИли ключ.' });
  assert.equal(text, '# Что это\nДверь узла.\n\n# Как открыть\nРычаг.\nИли ключ.');
  assert.deepEqual(noteBlocks(text), [
    { kind: 'head', text: 'Что это' },
    { kind: 'para', text: 'Дверь узла.' },
    { kind: 'head', text: 'Как открыть' },
    { kind: 'para', text: 'Рычаг.\nИли ключ.' },
  ]);
  assert.equal(notesText('просто строка'), 'просто строка');
  assert.equal(notesText({ '': 'без заголовка', 'Пусто': '  ' }), 'без заголовка\n\n# Пусто');
});
