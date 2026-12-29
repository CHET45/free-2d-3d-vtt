// The campaign's settings file and the index of its uploaded files.

import { isPlainObject } from '../checkers.ts';
import { DIAGONALS } from '../diagonal.ts';
import { LANG_IDS } from '../i18n.ts';
import { assetKind, isAssetId } from '../ids.ts';
import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import { DARK_WHEN, defaultSettings } from '../model.ts';
import type { AssetId, AssetMeta, CampaignSettings, Darkness, Policy } from '../model.ts';
import { at, decimal, FILE_KEYS, finish, flag, int, listOf, oneOf, positive, readObject, refuse, revision, sameAs, text } from './common.ts';
import type { Read, Shape } from './common.ts';

const DEFAULTS = defaultSettings();

const POLICY_FILE: Shape<Policy> = {
  claims: { read: flag, fallback: () => DEFAULTS.policy.claims },
  playerCreate: { read: flag, fallback: () => DEFAULTS.policy.playerCreate },
  playerUploads: { read: flag, fallback: () => DEFAULTS.policy.playerUploads },
  playerModels: { read: flag, fallback: () => DEFAULTS.policy.playerModels },
  playerDraw: { read: flag, fallback: () => DEFAULTS.policy.playerDraw },
  anyDevice: { read: flag, fallback: () => DEFAULTS.policy.anyDevice },
  maxOwned: { read: int(LIMITS.maxOwned), fallback: () => DEFAULTS.policy.maxOwned },
  playerMessages: { read: flag, fallback: () => DEFAULTS.policy.playerMessages },
  showWounds: { read: flag, fallback: () => DEFAULTS.policy.showWounds },
};
export const STAT_LABELS = listOf(text(LIMITS.statLabel, { min: 1 }), { exact: DEFAULTS.statLabels.length });
export const WEALTH_TEXTS = listOf(text(LIMITS.wealthText), { max: LIMITS.wealth[1] + 1 });

const DARK: Shape<Darkness> = { when: { read: oneOf(...DARK_WHEN) }, range: { read: decimal(LIMITS.darkRange, 4) } };
export const darkness = (mode: 'file' | 'request'): Read<Darkness> => (v, path, out) => readObject(v, path, out, DARK, mode);

const SETTINGS_FILE: Shape<CampaignSettings> = {
  title: { read: text(LIMITS.title, { min: 1 }), fallback: () => DEFAULTS.title },
  session: { read: int(LIMITS.session), optional: true },
  statLabels: { read: STAT_LABELS, fallback: () => [...DEFAULTS.statLabels] },
  statLabelsOwn: { read: flag, optional: true },
  wealth: { read: WEALTH_TEXTS, optional: true },
  policy: { read: (v, path, out) => readObject(v, path, out, POLICY_FILE, 'file'), fallback: () => ({ ...DEFAULTS.policy }) },
  fog: { read: flag, optional: true },
  dark: { read: darkness('file'), optional: true },
  energy: { read: flag, optional: true },
  diagonal: { read: oneOf(...DIAGONALS), optional: true },
  lang: { read: oneOf(...LANG_IDS), optional: true },
};

export function parseSettingsFile(raw: unknown): Result<CampaignSettings> {
  const out: Issue[] = [];
  return finish(readObject(raw, '', out, SETTINGS_FILE, 'file', FILE_KEYS), out);
}

function assetEntry(key: AssetId): Shape<AssetMeta> {
  const kind = assetKind(key);
  return {
    id: { read: sameAs(key, 'id не совпадает с ключом записи') },
    kind: { read: (v, path, out) => (v === kind ? kind : refuse(out, path, 'format', `по имени файла это ${kind}`, kind)) },
    bytes: { read: positive },
    name: { read: text(LIMITS.assetName) },
    // a name key, or 'gm', 'inbox', 'tool'; a key may come out longer than the name it was made from
    by: { read: text(LIMITS.assetName, { min: 1 }) },
    at: { read: revision },
    w: { read: positive, optional: true },
    h: { read: positive, optional: true },
    tris: { read: revision, optional: true },
  };
}

const assetItems: Read<Record<AssetId, AssetMeta>> = (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { … }');
  const items: Record<AssetId, AssetMeta> = {};
  let failed = false;
  for (const key of Object.keys(v)) {
    const where = at(path, key);
    if (!isAssetId(key)) {
      refuse(out, where, 'format', 'ключ записи: имя файла вида 0123456789abcdef0123.png');
      failed = true;
      continue;
    }
    const entry = readObject(v[key], where, out, assetEntry(key), 'file');
    if (entry === undefined) failed = true;
    else items[key] = entry;
  }
  return failed ? undefined : items;
};

export function parseAssetIndex(raw: unknown): Result<{ items: Record<AssetId, AssetMeta> }> {
  const out: Issue[] = [];
  const shape: Shape<{ items: Record<AssetId, AssetMeta> }> = { items: { read: assetItems, fallback: () => ({}) } };
  return finish(readObject(raw, '', out, shape, 'file', FILE_KEYS), out);
}

export const POLICY_PATCH: Shape<Partial<Policy>> = {
  claims: { read: flag, optional: true },
  playerCreate: { read: flag, optional: true },
  playerUploads: { read: flag, optional: true },
  playerModels: { read: flag, optional: true },
  playerDraw: { read: flag, optional: true },
  anyDevice: { read: flag, optional: true },
  maxOwned: { read: int(LIMITS.maxOwned), optional: true },
  playerMessages: { read: flag, optional: true },
  showWounds: { read: flag, optional: true },
};
