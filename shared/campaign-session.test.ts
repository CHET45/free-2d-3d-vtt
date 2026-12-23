import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import { defaultSettings } from './model.ts';
import { printSettings } from './stable-json.ts';
import { createReaders, parseSettingsFile } from './validate.ts';
import { viewCampaign } from './view.ts';

test('new campaign settings start at session 1; old settings preserve absence and explicit session 0 survives storage and views', () => {
  assert.equal(defaultSettings().session, 1);
  const old = parseSettingsFile({});
  assert.ok(old.ok);
  assert.equal(old.value.session, undefined);
  const zero = parseSettingsFile({ session: 0 });
  assert.ok(zero.ok);
  const again = parseSettingsFile(JSON.parse(printSettings(zero.value)));
  assert.ok(again.ok);
  assert.equal(again.value.session, 0);
  for (const gm of [false, true]) assert.equal(viewCampaign(zero.value, gm).session, 0);
});

test('settings and campaign requests bound the session number; only a request accepts next', () => {
  const read = createReaders(PERMISSIVE_HOOKS)['campaign:patch'];
  for (const session of [0, 9_999]) {
    assert.ok(parseSettingsFile({ session }).ok);
    const r = read({ session });
    assert.ok(r.ok);
    assert.equal(r.value.session, session);
  }
  const next = read({ session: 'next' });
  assert.ok(next.ok);
  assert.equal(next.value.session, 'next');
  assert.equal(parseSettingsFile({ session: 'next' }).ok, false);
  for (const session of [-1, 10_000, 1.5, '2', null, true]) {
    assert.equal(parseSettingsFile({ session }).ok, false, String(session));
    assert.equal(read({ session }).ok, false, String(session));
  }
});
