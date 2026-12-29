// An ability as a file of its own, to take to another campaign: the same JSON as in campaign/abilities/, without the
// remarks and the approval, which stay with the one it was made from.

import { isPlainObject } from '../../../../shared/checkers.ts';
import { t } from '../../../../shared/i18n.ts';
import type { Ability } from '../../../../shared/model.ts';
import { HOOKS } from '../../../../shared/schema.ts';
import { printAbility } from '../../../../shared/stable-json.ts';
import type { AbilityGm } from '../../../../shared/view.ts';

export function abilityFile(a: AbilityGm): { name: string; text: string } {
  const { view: _view, rev: _rev, effective: _effective, approvedTag: _tag, ...rest } = a;
  const file: Ability = { ...rest, status: 'draft', remarks: [] };
  return { name: `${a.id}.ability.json`, text: printAbility(file, HOOKS) };
}

const character = (): string => t('Это файл персонажа, а не способности. Архив персонажа принимают в «Фигурки» → «Архивы мастерской».');

/** What a chosen file holds: the ability for the server to check, or why it is none. */
export function readAbilityFile(text: string): { name: string; file: Record<string, unknown> } | string {
  // an archive of the workshop begins as every zip does
  if (text.startsWith('PK')) return character();
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return t('Это не файл способности. Нужен файл .ability.json, который отдаёт кнопка «Скачать файл» в её карточке.');
  }
  if (!isPlainObject(raw) || typeof raw.name !== 'string' || raw.name.trim() === '' || !isPlainObject(raw.fx)) {
    return isPlainObject(raw) && (raw.format === 'jjk-character' || raw.kind === 'pc' || raw.kind === 'npc')
      ? character()
      : t('Это не файл способности. Нужен файл .ability.json, который отдаёт кнопка «Скачать файл» в её карточке.');
  }
  return { name: raw.name.trim(), file: raw };
}
