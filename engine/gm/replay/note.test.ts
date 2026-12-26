import '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { render } from 'lit-html';
import type { ChronicleLine } from '../../../shared/chronicle.ts';
import { buildReplay } from './model.ts';
import { noteLine, noteText } from './note.ts';

const line = (o: object): ChronicleLine => ({ n: 1, at: 1, t: '', who: 'server', ...o }) as ChronicleLine;
const session = line({ kind: 'session', session: '2026-01-01-1', scene: 'harbour', part: 1, started: '' });
const facts = (lines: ChronicleLine[], o: object = {}) => ({ replay: buildReplay(lines), elsewhere: null, walls: false, unknown: [], ...o });

test('a recording where nothing happened says so, and not that it is an old one', () => {
  assert.equal(noteText(facts([session])), 'Запись пуста: на столе ничего не происходило.');
  assert.equal(noteText(facts([session, line({ kind: 'snapshot', tokens: [], chars: [], round: null })])), 'Запись пуста: на столе ничего не происходило.');
  const move = line({ n: 2, kind: 'token:move', token: 't-rin', name: 'Рин', from: [0, 0, 0], to: [1, 0, 0] });
  assert.equal(noteText(facts([session, move])), 'Старая запись: начало восстановлено по строкам.');
  assert.equal(noteText(facts([session, line({ kind: 'snapshot', tokens: [], chars: [], round: null }), move])), '');
});

test('the note is one line that a press opens and folds; without words there is none', () => {
  const host = document.createElement('div');
  let pressed = 0;
  const paint = (text: string, open: boolean) => render(noteLine(text, open, () => pressed++), host);
  paint('Не показаны: Тень.', false);
  const note = host.querySelector('button')!;
  assert.equal(note.getAttribute('aria-expanded'), 'false');
  note.click();
  assert.equal(pressed, 1);
  paint('Не показаны: Тень.', true);
  assert.equal(host.querySelector('button')!.getAttribute('aria-expanded'), 'true');
  paint('', false);
  assert.equal(host.querySelector('button'), null);
  const css = readFileSync(new URL('./replay.css', import.meta.url), 'utf8');
  assert.match(css, /\.replay-note \{[^}]*white-space: nowrap/);
  assert.match(css, /\.replay-page \.hud > \.sh-dock\b[^{]*\{ bottom: calc\(var\(--replay-over/, 'the panel at the edge ends above the bar');
});
