// Build the owner's copy from the same field allowlists as the table's player view.

import { normalizeLook } from './figure.ts';
import { nameKey } from './ids.ts';
import type { Issue } from './issue.ts';
import type { Ability, AbilityChoice, AbilityDoes, AbilityRoll, Character, Id } from './model.ts';
import { HOOKS } from './schema.ts';
import { isOverrideKey, isSkill } from './sheet.ts';
import { viewAbility, viewChar } from './view.ts';

/** `gmOnly`: the abilities the game master keeps to himself, left out as the player's own view leaves them; without it the sheet names them all. */
export function characterForPortable(character: Character, gmOnly?: (id: Id) => boolean): Character {
  const { view: _view, rev: _rev, calc: _calc, ...sheet } = viewChar(
    { ...character, look: normalizeLook(character.look) }, 0, 'sheet', gmOnly,
  ) as Extract<ReturnType<typeof viewChar>, { view: 'sheet' }>;
  // The view supplies default visibilities. Only persist choices present in the sheet file.
  const inventory = sheet.records.inventory;
  const stored = character.records.inventory.vis;
  for (const author of Object.keys(inventory.vis)) {
    if (!Object.hasOwn(stored, author)) delete inventory.vis[author];
  }
  // These names cannot be JSON keys. A private entry already has the default visibility.
  const owner = nameKey(sheet.owner ?? '');
  for (const author of ['constructor', 'prototype', '__proto__']) {
    if (Object.hasOwn(stored, author) && stored[author] !== 'me'
      && (owner === author || inventory.items.some((item) => item.by === author))) {
      throw new Error(`В переносимом файле нельзя сохранить видимость инвентаря автора «${author}»`);
    }
    delete inventory.vis[author];
  }
  return {
    ...sheet,
    gmNotes: '',
    skills: Object.fromEntries(Object.entries(sheet.skills).filter(([key]) => isSkill(key))),
    overrides: Object.fromEntries(Object.entries(sheet.overrides).filter(([key]) => isOverrideKey(key))),
  };
}

// The card view has deep-copied these rule objects, which can retain unknown file fields.
function copiedFields<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
  const fields: Partial<Pick<T, K>> = {};
  for (const key of keys) {
    if (source[key] !== undefined) fields[key] = source[key];
  }
  return fields as Pick<T, K>;
}

/** The dice of a card by its known fields alone: what else a file keeps beside them goes to nobody. */
function plainRoll(roll: AbilityRoll): AbilityRoll {
  const { save } = roll;
  return {
    ...copiedFields(roll, ['attack', 'hit', 'damage', 'plus', 'grows', 'heals', 'doubles', 'near']),
    ...(save ? { save: { stat: save.stat, ...(save.half ? { half: true as const } : {}) } } : {}),
  };
}

function choiceForPortable(choice: AbilityChoice): AbilityChoice {
  return copiedFields(choice, ['kind', 'counter', 'name', 'min', 'max', 'area', 'height', 'hp']);
}

function doesForPortable(does: AbilityDoes): AbilityDoes {
  switch (does.kind) {
    case 'swap': return copiedFields(does, ['kind', 'at']);
    case 'charge': return { kind: 'charge' };
    case 'extend': return copiedFields(does, ['kind', 'of', 'turns']);
    case 'end': return { kind: 'end', of: does.of };
    case 'state': return copiedFields(does, ['kind', 'state', 'n', 'max', 'clear']);
    case 'summon': return copiedFields(does, ['kind', 'char', 'at']);
    case 'dismiss': return { kind: 'dismiss', char: does.char };
    case 'take': return { kind: 'take' };
    case 'make': {
      const out = copiedFields(does, ['kind', 'from', 'check', 'owner']);
      return does.pay === undefined ? out : { ...out, pay: copiedFields(does.pay, ['counter', 'extra']) };
    }
  }
}

/** An ability's public rules, plus the animation provided to the workshop without editor notes. */
export function abilityForPortable(ability: Ability): Ability {
  const { view: _view, rev: _rev, ...card } = viewAbility(ability, 0, 'public') as Extract<
    ReturnType<typeof viewAbility>, { view: 'public' }
  >;
  const issues: Issue[] = [];
  const target = HOOKS.target(card.target, card.range, '/target', issues);
  const fx = target === null ? null : HOOKS.fx(ability.fx, { target, range: card.range }, '/fx', issues);
  if (target === null || fx === null) {
    throw new Error(issues.find((issue) => issue.level === 'error')?.msg ?? 'Способность не прошла проверку');
  }

  return {
    ...card,
    ...(card.roll ? { roll: plainRoll(card.roll) } : {}),
    ...(card.choice ? { choice: choiceForPortable(card.choice) } : {}),
    ...(card.does ? { does: doesForPortable(card.does) } : {}),
    target,
    fx: { ...fx, blocks: fx.blocks.map(({ note: _note, ...block }) => block) },
    source: null,
    gmNotes: '',
    status: 'draft',
    remarks: [],
  };
}
