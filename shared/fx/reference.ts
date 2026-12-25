// The text of docs/fx-reference.md, written from the registry so that the reference cannot drift from the checker.
import type { Lang } from '../i18n.ts';
import { LIMITS } from '../limits.ts';
import { BLOCKS, CATALOG_VERSION } from './catalog.ts';
import type { BlockType } from './catalog.ts';
import { CODE_FX } from './code-catalog.ts';
import { COMMON_DEFAULTS, PARTS } from './compile.ts';
import type { BlockDesc, CodeDesc, ParamDesc } from './desc.ts';
import { FX_LIMITS } from './limits.ts';
import { EASES, SOUND_LEN, SOUNDS, STYLES } from './vocab.ts';

/** Life of one instance, in words; the rules compute it from the parameters. */
const LIFE: Record<BlockType, string> = {
  projectile: 'dur + fade', beam: 'dur', slash: 'dur', burst: 'max(dur, scorch)', particles: 'dur', area: 'dur', dome: 'dur', shape: 'dur',
  light: 'dur', aura: 'dur', strike: 'windup + lunge + recoil', react: 'dur', dash: 'dur + ghostFade', banner: 'dur', text: 'dur', flash: 'dur',
  shake: 'dur', grade: 'dur', sound: 'dur, else the length of the preset', beat: '0', code: 'dur of the block, within the range of its effect',
};

/** When `hit` happens after the start, for the blocks that have one. */
const HIT: Partial<Record<BlockType, string>> = {
  projectile: 'dur (arrival)', beam: 'min(extend, dur) (the front reaches the end)', shape: 'min(in, dur) (fully appeared)',
  strike: 'windup + lunge (contact)', dash: 'dur (arrival)',
};

/** Worst-case cost of one instance, in words. */
const COST: Record<BlockType, string> = {
  projectile: 'a draw each for the head (unless shape is none), the trail, the glow and the sparks; sparks particles; one light with light',
  beam: 'one draw, two more with ends; one light with light',
  slash: 'one draw, one more with glow',
  burst: 'one draw, one more each for sparks, scorch and glow; sparks particles; one light with light',
  particles: 'one draw; count particles',
  area: 'one draw',
  dome: 'two draws, one more and 64 particles when it shatters',
  shape: 'one draw, one more each for glow and shatter; 24 particles when it shatters',
  light: 'one light',
  aura: 'a draw each for shell, ring, motes and glow; motes particles',
  strike: 'one draw unless swing is none',
  react: 'one draw with flash',
  dash: 'a draw for the trail, one per ghost, one for the puffs; 32 particles with puff',
  banner: 'nothing in the world', text: 'nothing in the world', flash: 'nothing in the world', shake: 'nothing in the world',
  grade: 'nothing in the world', sound: 'one voice', beat: 'nothing',
  code: 'fixed by the effect',
};

const esc = (s: string) => s.replace(/\|/g, '\\|');
const fmt = (v: unknown) => (v === null ? 'auto' : typeof v === 'string' ? `\`${JSON.stringify(v)}\`` : `\`${String(v)}\``);

function typeOf(d: ParamDesc): string {
  switch (d.kind) {
    case 'num': return `${d.int ? 'integer' : 'number'}${d.area ? ' or "area"' : ''}`;
    case 'bool': return 'flag';
    case 'enum': return 'option';
    case 'color': return 'colour';
    case 'text': return 'text';
    case 'anchor': return 'anchor';
  }
}

function rangeOf(d: ParamDesc): string {
  switch (d.kind) {
    case 'num': return `${d.min}..${d.max}${d.unit ? ` ${d.unit}` : ''}`;
    case 'bool': return 'true, false';
    case 'enum': return d.options.join(', ');
    case 'color': return '#rrggbb, $name';
    case 'text': return `${d.min}..${d.max} characters`;
    case 'anchor': return `${d.allow.join(', ')}; part ${d.part}${d.figure ? '; a figurine' : ''}${d.latch ? '; fixed at the start' : ''}`;
  }
}

/** The texts of a sample cast, for a reader of the English reference. */
const SAMPLE: Readonly<Record<string, string>> = { 'Купол закрыт': 'The dome is closed', 'в цель': 'a hit' }; // lang: as is
const example = (json: string, lang: Lang): string => (lang === 'ru' ? json : Object.entries(SAMPLE).reduce((s, [ru, en]) => s.replaceAll(ru, en), json));

/** The names of the Russian screen stand beside the keys in the Russian reference alone. */
function table(params: Record<string, ParamDesc>, lang: Lang): string[] {
  const keys = Object.keys(params);
  if (keys.length === 0) return ['No parameters.'];
  return [
    '| parameter | type | range | default | description |',
    '|---|---|---|---|---|',
    ...keys.map((k) => {
      const d = params[k];
      return `| \`${k}\`${lang === 'ru' ? ` (${esc(d.label)})` : ''} | ${typeOf(d)} | ${esc(rangeOf(d))} | ${esc(fmt(d.def))} | ${esc(d.doc)} |`;
    }),
  ];
}

function blockSection(type: BlockType, b: BlockDesc, lang: Lang): string[] {
  const events = b.hit ? `start, hit, end; hit = start + ${HIT[type] ?? 'its hit offset'}` : 'start, end';
  const common = ['id', 'at', 'off', 'note', ...(b.multi ? ['repeat', 'every', 'stagger'] : []), ...(b.sfxAt !== 'none' ? ['sfx'] : [])];
  return [
    `### \`${type}\`${lang === 'ru' ? ` — ${b.label}` : ''}`,
    '',
    esc(b.doc),
    '',
    `- Layer: ${b.layer}${b.info ? '; plays even when effects are switched off' : ''}.`,
    `- Events: ${events}.`,
    `- \`sfx\` plays: ${b.sfxAt === 'none' ? 'not accepted' : `at ${b.sfxAt}`}.`,
    `- Repeat and fan-out: ${b.multi ? 'yes' : 'no'}. Common keys: ${common.join(', ')}.`,
    `- Life of one instance: ${LIFE[type]}.`,
    `- Cost of one instance: ${COST[type]}.`,
    '',
    ...table(b.params, lang),
    '',
    'Example:',
    '',
    '```json',
    example(b.example, lang),
    '```',
    '',
  ];
}

function codeSection(id: string, c: CodeDesc, lang: Lang): string[] {
  const said = lang === 'ru'
    ? { next: '«Следующий раунд»', defense: 'Защита', count: '«Молитва: 3-й раунд»' } // lang: as is, the words of the Russian screen
    : { next: '“Next round”', defense: 'Defense', count: '“Prayer: round 3”' };
  const cost = `${c.cost.draws} draws, ${c.cost.particles} particles, ${c.cost.lights} lights, ${c.cost.voices} voices`;
  return [
    `### \`${id}\`${lang === 'ru' ? ` — ${c.label}` : ''}`,
    '',
    esc(c.doc),
    '',
    `- \`dur\`: ${c.dur[1]}..${c.dur[2]} s, default ${c.dur[0]}.`,
    `- Cost: ${cost}.`,
    ...(c.lasting
      ? [
        `- \`lasts\` (optional): after a real cast (not a preview) the effect stays on the figurine \`on\` names, past \`dur\`, and every screen, a late one too, plays its loop. \`{ "until": "turn" }\` (the default) keeps it for \`"turns"\` rounds of the table (1..10, default 1), the round of the cast counted, and ${said.next} of the GM counts them; \`"until": "gm"\` keeps it until it is taken off. \`"turns": 2\` lasts the round of the cast and the next (an ability with \`does\` \`extend\` can renew it). The GM, and the owner of the bearer or of the caster, can take it off early. \`"defense"\`: what ${said.defense} shows added while it lasts, a whole number -10..10 or \`"ce"\` (the modifier of the stat of cursed energy of its bearer); the sheet itself never changes. \`"count"\`: a short name (up to 24 characters) for an effect that counts its rounds of activity instead of an end, its chip reading ${said.count} (usually with \`"until": "gm"\`); \`"stages"\`: up to 8 lines of what it has reached, line N shown in its details from its N-th round on, the last one staying. The effect of a hidden figurine, and one of a cast only the GM saw, never reach players.`,
      ]
      : []),
    '',
    ...table(c.params, lang),
    '',
    'Example:',
    '',
    '```json',
    example(c.example, lang),
    '```',
    '',
  ];
}

export function renderReference(lang: Lang = 'ru'): string {
  const blocks = BLOCKS as Record<BlockType, BlockDesc>;
  const effects = CODE_FX as Record<string, CodeDesc>;
  const out = [
    '<!-- written by tools/abilities.mjs docs; do not edit -->',
    '',
    '# Fx reference',
    '',
    `Catalogue version ${CATALOG_VERSION}. Every block, parameter and limit the checker knows, written from the registry in \`shared/fx/\`.`,
    '',
    '## The language',
    '',
    '- **Units.** Lengths in feet, times in seconds, angles in degrees; the runtime works in metres and radians. 1 ft = 0.3048 m.',
    '- **`at`.** Seconds from the start of the cast, or `"<id>.<event>"` with an optional `+s` or `-s`, such as `"shot.hit+0.1"`. Events: `start`; `hit` on the blocks that have one; `end`, the end of the last instance. Forward references are fine; an unknown id, a missing event, a cycle and a start below zero are errors.',
    `- **Instances.** A block makes F × R instances: R is \`repeat\` (blocks that repeat), F the number of figurines in \`targets\` when one of its anchors is \`targets\`, else 1. Instance (f, r) starts at start + r × every + f × stagger. \`every\` defaults to ${COMMON_DEFAULTS.every} s and \`stagger\` to ${COMMON_DEFAULTS.stagger} s. With no target a fan-out block makes no instance and keeps its events. \`off: true\` keeps the events and draws nothing.`,
    '- **Rhythm by copy.** A block that must keep step with a repeated or fanned-out block starts at its event and copies its `repeat`, `every` and `stagger`.',
    `- **Anchors.** \`"<base>"\`, \`"<base>.<part>"\`, or \`{ "at": "<base>.<part>", "offset": [right, up, forward] }\` in feet (each within ±60). Bases: caster, target (what was aimed at), targets (each affected figurine), point, area (seeded points inside the aimed shape, one per repeat), path (points from the caster to the point). Parts: ${PARTS.join(', ')}.`,
    '- **Palette.** A colour is `#rrggbb` in lower case or `$name`. `$main` is the palette entry `main`, else the icon colour; other names come from `fx.palette`. `color2` left out lets the style choose.',
    `- **Styles.** ${STYLES.join(', ')}.`,
    `- **Easings.** ${EASES.join(', ')}.`,
    '- **Common keys.** `type`, `id` (`^[a-z][a-z0-9-]{0,23}$`, unique), `at`, `off`, `note` (up to 120 characters, never sent to players); on blocks that repeat also `repeat` (1..24), `every` (0..5 s), `stagger` (0..2 s); `sfx` where the block plays one. A code block has `effect`, `dur` and `params` instead of parameters, and `lasts` when its effect can last on a figurine.',
    '- **Text.** `{name}` is the ability\'s name and `{caster}` the caster\'s; both are filled in before a cast is sent.',
    '',
    '## Limits',
    '',
    `- fx as JSON: at most ${LIMITS.fxBytes} bytes (it travels in every cast).`,
    `- Blocks: 1..${FX_LIMITS.blocks}; \`repeat\` at most ${FX_LIMITS.repeat}; palette at most ${FX_LIMITS.palette} names; code blocks at most ${FX_LIMITS.codeBlocks}, their \`params\` at most ${FX_LIMITS.codeParamsBytes} bytes.`,
    `- In the worst case (${LIMITS.castTargets} targets for an ability with an area): at most ${FX_LIMITS.instances} instances, ${FX_LIMITS.duration} s, ${FX_LIMITS.peakDraws} draw calls and ${FX_LIMITS.peakParticles} particles alive at once. More than ${FX_LIMITS.peakLights} lights or ${FX_LIMITS.peakVoices} sounds at once is a warning.`,
    `- At most ${FX_LIMITS.flashesPerSecond} bright flashes (mode fade or impact with power above 0.3) starting within one second; an impact flash lasts at most ${FX_LIMITS.impactSeconds} s; shakes add up to at most ${FX_LIMITS.shakeSeconds} s.`,
    `- A cast fans out over at most ${LIMITS.castTargets} figurines and starts ${LIMITS.castLeadMs} ms after it was requested.`,
    '',
    '## Blocks',
    '',
    ...(Object.keys(blocks) as BlockType[]).flatMap((type) => blockSection(type, blocks[type], lang)),
    '## Sounds',
    '',
    '| sound | length |',
    '|---|---|',
    ...SOUNDS.map((s) => `| \`${s}\` | ${SOUND_LEN[s]} s |`),
    '',
    'crackle, charge, hum and rumble stretch to the `dur` of a sound block.',
    '',
    '## Code effects',
    '',
    ...Object.keys(effects).flatMap((id) => codeSection(id, effects[id], lang)),
  ];
  return `${out.join('\n').trimEnd()}\n`;
}
