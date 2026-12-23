// The look editor's preview draws a look of kind rig with the scene's rig, as the table does (acceptance of wave 4:
// the preview said «В сцене нет рига «puppet»» while the scene drew that rig).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previewVisualEnv } from './look-preview.ts';

test('the preview hands the visual slot the scene\'s rigs, so a rig look is drawn and not a grey pawn', () => {
  const puppet = () => ({});
  const env = { assetUrl: (id) => `/media/${id}`, lighting: 'day', weak: false, rig: (id) => (id === 'puppet' ? puppet : null) };
  const v = previewVisualEnv(env, { anisotropy: 4, width: 280, height: 340, invalidate() {} });
  assert.equal(v.rig('puppet'), puppet);
  assert.equal(v.rig('ghost'), null);
  // a page without rigs offers none
  const none = previewVisualEnv({ ...env, rig: undefined }, { anisotropy: 4, width: 280, height: 340, invalidate() {} });
  assert.equal(none.rig, undefined);
});
