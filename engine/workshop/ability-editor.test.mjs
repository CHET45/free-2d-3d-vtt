import { dom, byText, click, FakeEvent } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { blankCharacter } from './document.ts';
import { workshopSession } from './session.ts';
// after fake-html.mjs has stubbed stylesheet imports: the editor's «i» marks bring their own
const { mountAbilityEditor } = await import('./ability-editor.ts');

test('a player binds a second block to the end of the first and gets an error before a broken reference can replace it', () => {
  dom.reset();
  const host = document.createElement('div');
  document.body.append(host);
  const session = workshopSession(() => {});
  session.open(blankCharacter());
  const editor = mountAbilityEditor(host, session, () => {});
  editor.reset();
  click(byText(host, 'button', 'Добавить способность'));
  click(byText(host, 'button', 'Добавить блок'));
  const reference = host.querySelector('select[aria-label="Событие начала блока"]');
  assert.ok(reference, 'the block can start when another block ends');
  reference.value = 'block-1.end';
  reference.dispatchEvent(new FakeEvent('change'));
  assert.equal(session.document().abilities[0].fx.blocks[1].at, 'block-1.end');
  click(byText(host, 'button', 'Выше'));
  assert.equal(session.document().abilities[0].fx.blocks[0].at, 'block-1.end');
  const choose = byText(host, 'label', 'Блок анимации').querySelector('select');
  choose.value = '1';
  choose.dispatchEvent(new FakeEvent('change'));
  click(byText(host, 'button', 'Удалить блок'));
  assert.equal(editor.valid(), false);
  assert.equal(session.document().abilities[0].fx.blocks.length, 2);
});

test('a roll formula is editable through the card and an invalid formula preserves the last valid card', () => {
  dom.reset();
  const host = document.createElement('div');
  document.body.append(host);
  const session = workshopSession(() => {});
  session.open(blankCharacter());
  const editor = mountAbilityEditor(host, session, () => {});
  editor.reset();
  click(byText(host, 'button', 'Добавить способность'));
  const input = host.querySelector('input[aria-label="Формула урона"]');
  assert.ok(input);
  input.value = '2d6';
  input.dispatchEvent(new FakeEvent('input'));
  assert.equal(session.document().abilities[0].roll.damage, '2d6');
  input.value = 'broken';
  input.dispatchEvent(new FakeEvent('input'));
  assert.equal(editor.valid(), false);
  assert.equal(session.document().abilities[0].roll.damage, '2d6');
});

test('typing the card name updates the portable definition before blur or a download click', () => {
  dom.reset();
  const host = document.createElement('div');
  document.body.append(host);
  const session = workshopSession(() => {});
  session.open(blankCharacter());
  const editor = mountAbilityEditor(host, session, () => {});
  editor.reset();
  click(byText(host, 'button', 'Добавить способность'));
  const name = byText(host, 'label', 'Название способности').querySelector('input');
  name.value = 'Аура испытателя';
  name.dispatchEvent(new FakeEvent('input'));
  assert.equal(session.document().abilities[0].name, 'Аура испытателя');
});
