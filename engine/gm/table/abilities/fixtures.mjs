// Builders shared by the tests of the abilities tab: abilities as the GM's store holds them, file problems, characters.

export const ability = (id, over = {}) => ({
  view: 'gm',
  rev: 1,
  effective: 'draft',
  id,
  name: id,
  icon: { glyph: '✦', color: '#c8644a' },
  description: 'Сгусток проклятой энергии',
  source: null,
  gmNotes: '',
  cost: '',
  range: 60,
  target: { kind: 'token' },
  fx: {
    blocks: [
      { type: 'projectile', id: 'shot', dur: 0.45, sfx: 'whoosh' },
      { type: 'burst', at: 'shot.hit' },
    ],
  },
  status: 'draft',
  remarks: [],
  ...over,
});

export const problem = (id, over = {}) => ({
  file: `abilities/${id}.json`,
  kind: 'schema',
  level: 'error',
  issues: [{ path: '/fx/blocks/0/dur', code: 'range', msg: 'dur must lie in 0.05..5', level: 'error', line: 7, col: 5 }],
  at: 1,
  entity: { collection: 'abilities', id },
  serving: 'last-good',
  pending: false,
  actions: [],
  ...over,
});

export const char = (id, over = {}) => ({
  view: 'gm',
  rev: 1,
  id,
  kind: 'pc',
  unique: true,
  owner: null,
  name: id,
  subtitle: '',
  portrait: null,
  look: { kind: 'standee', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 },
  stats: [10, 10, 10, 10, 10, 10],
  defense: 10,
  speed: 30,
  vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [] },
  notes: '',
  gmNotes: '',
  abilities: [],
  ...over,
});

/** The part of the table store the tab reads, with a way to change it and see who listens. */
export function fakeStore({ abilities = [], problems = [], chars = [] } = {}) {
  const state = { abilities, problems, chars };
  const listeners = new Set();
  return {
    state,
    abilities: () => state.abilities,
    ability: (id) => state.abilities.find((a) => a.id === id),
    problems: () => state.problems,
    chars: () => state.chars,
    on(topics, fn) {
      const entry = { topics: [topics].flat(), fn };
      listeners.add(entry);
      return () => listeners.delete(entry);
    },
    emit(topic, ids) {
      for (const l of [...listeners]) if (l.topics.includes(topic)) l.fn(ids ? { topic, ids } : { topic });
    },
    listening: () => listeners.size,
  };
}
