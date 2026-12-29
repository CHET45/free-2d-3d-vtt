// The inspector of one block, generated from the catalogue's descriptors: no code per block type. Options are shown
// by their Russian captions and written as the file spells them; the palette strip sits above the blocks.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { Issue } from '../../shared/issue.ts';
import { BLOCKS } from '../../shared/fx/catalog.ts';
import type { BlockType } from '../../shared/fx/catalog.ts';
import { COMMON_DEFAULTS, describeBlock, isRecord, parseAnchor, parseRef } from '../../shared/fx/compile.ts';
import { ANCHOR_CAPTIONS, PART_CAPTIONS, bool, int, num, text } from '../../shared/fx/desc.ts';
import type { AnchorBase, AnchorParam, CodeDesc, NumParam, ParamDesc, Part, Unit } from '../../shared/fx/desc.ts';
import { FX_LIMITS } from '../../shared/fx/limits.ts';
import type { AbilityOp } from '../../shared/fx/ops.ts';
import type { FxSpec } from '../../shared/fx/types.ts';
import { SOUNDS, SOUND_CAPTIONS } from '../../shared/fx/vocab.ts';
import type { Vec3 } from '../../shared/model.ts';
import { decimal, heard } from '../../shared/i18n.ts';
import { formatFeet } from '../../shared/units.ts';
import { field } from './ui/field.ts';
import type { Tpl } from './ui/view.ts';
import { t } from '../../shared/i18n.ts';

export type Group = 'block' | 'time' | 'place' | 'look' | 'shape';
export const GROUPS: readonly Group[] = ['block', 'time', 'place', 'look', 'shape'];
export const GROUP_LABELS: Readonly<Record<Group, string>> = {
  block: t('Блок'),
  time: t('Время'),
  place: t('Место'),
  look: t('Вид'),
  shape: t('Форма и движение'),
};

export type Control =
  | { kind: 'param'; desc: ParamDesc }
  /** Seconds, or a reference to another block's event with a ± offset. */
  | { kind: 'at' }
  | { kind: 'sfx' };

export interface Row {
  key: string;
  op: 'param' | 'codeParam';
  label: string;
  group: Group;
  control: Control;
  /** As the file writes it; undefined when the default applies. */
  value: unknown;
  set: boolean;
  /** JSON pointer of the value, for the problems of the draft. */
  path: string;
}

export interface BlockRows {
  type: BlockType;
  /** The block's Russian name; a code block is named by its effect. */
  label: string;
  /** The effect of a code block. */
  code: string | null;
  rows: Row[];
}

const LOOK_KEYS = ['style', 'glow', 'pattern', 'look', 'sprite'];
const AT_DESC = num(0, 0, FX_LIMITS.duration, 's', t('Начало'), '');
const SHIFT_DESC = num(0, -FX_LIMITS.duration, FX_LIMITS.duration, 's', t('Сдвиг'), '');
const COMMON: Record<'repeat' | 'every' | 'stagger' | 'off' | 'note', ParamDesc> = {
  repeat: int(COMMON_DEFAULTS.repeat, 1, FX_LIMITS.repeat, t('Повторов'), ''),
  every: num(COMMON_DEFAULTS.every, 0, 5, 's', t('Пауза между повторами'), ''),
  stagger: num(COMMON_DEFAULTS.stagger, 0, 2, 's', t('Задержка между целями'), ''),
  off: bool(false, t('Выключить блок'), ''),
  note: text('', 0, 120, t('Заметка'), ''),
};
const COMMON_LABELS: Readonly<Record<string, string>> = { at: t('Начало'), sfx: t('Звук'), dur: t('Длительность') };
for (const [k, d] of Object.entries(COMMON)) (COMMON_LABELS as Record<string, string>)[k] = d.label;

const UNITS: Readonly<Record<Unit, string>> = {
  ft: t('фт'), s: t('с'), deg: '°', 'ft/s': t('фт/с'), 'ft/s2': t('фт/с²'), hz: t('Гц'), 'turn/s': t('об/с'), st: t('полутон.'), x: '×', '': '',
};
export const unitText = (u: Unit): string => UNITS[u];

const esc = (key: string | number): string => String(key).replace(/~/g, '~0').replace(/\//g, '~1');
const blockPath = (i: number): string => `/fx/blocks/${i}`;

/** Where an operation writes, as a JSON pointer. */
export function opPath(op: AbilityOp): string {
  if (op.op === 'palette') return `/fx/palette/${esc(op.name)}`;
  return op.op === 'codeParam' ? `${blockPath(op.block)}/params/${esc(op.key)}` : `${blockPath(op.block)}/${esc(op.key)}`;
}

function groupOf(key: string, d: ParamDesc): Group {
  if (d.kind === 'anchor') return 'place';
  if (d.kind === 'color' || LOOK_KEYS.includes(key)) return 'look';
  if (d.kind === 'num' && d.unit === 's') return 'time';
  return 'shape';
}

function fansOut(raw: Record<string, unknown>, params: Record<string, ParamDesc>): boolean {
  return Object.entries(params).some(([key, d]) => d.kind === 'anchor' && parseAnchor(raw[key] ?? d.def, d.part)?.base === 'targets');
}

/** The controls of one block in display order: the block's own switches, then by group, each group in catalogue order. */
export function blockRows(raw: unknown, index: number): BlockRows | null {
  const kind = describeBlock(raw);
  if (kind === null || !isRecord(raw)) return null;
  const base = blockPath(index);
  const rows: Row[] = [];
  const own = (key: string, group: Group, control: Control, label: string): void => {
    const set = Object.hasOwn(raw, key);
    rows.push({ key, op: 'param', label, group, control, value: set ? raw[key] : undefined, set, path: `${base}/${esc(key)}` });
  };
  const desc = kind.desc;
  own('off', 'block', { kind: 'param', desc: COMMON.off }, COMMON.off.label);
  own('note', 'block', { kind: 'param', desc: COMMON.note }, COMMON.note.label);
  own('at', 'time', { kind: 'at' }, COMMON_LABELS.at);
  let code: CodeDesc | null = null;
  if (kind.code !== null) {
    code = kind.code.desc;
    const [def, min, max] = code.dur;
    own('dur', 'time', { kind: 'param', desc: num(def, min, max, 's', COMMON_LABELS.dur, '') }, COMMON_LABELS.dur);
  } else {
    if (desc.multi) {
      own('repeat', 'time', { kind: 'param', desc: COMMON.repeat }, COMMON.repeat.label);
      own('every', 'time', { kind: 'param', desc: COMMON.every }, COMMON.every.label);
      if (fansOut(raw, desc.params) || Object.hasOwn(raw, 'stagger')) own('stagger', 'time', { kind: 'param', desc: COMMON.stagger }, COMMON.stagger.label);
    }
    for (const [key, d] of Object.entries(desc.params)) own(key, groupOf(key, d), { kind: 'param', desc: d }, d.label);
  }
  if (desc.sfxAt !== 'none') own('sfx', 'shape', { kind: 'sfx' }, COMMON_LABELS.sfx);
  if (code !== null) {
    const params = isRecord(raw.params) ? raw.params : {};
    for (const [key, d] of Object.entries(code.params)) {
      const set = Object.hasOwn(params, key);
      rows.push({ key, op: 'codeParam', label: d.label, group: groupOf(key, d), control: { kind: 'param', desc: d }, value: set ? params[key] : undefined, set, path: `${base}/params/${esc(key)}` });
    }
  }
  const order = (r: Row): number => GROUPS.indexOf(r.group);
  rows.sort((a, b) => order(a) - order(b));
  return { type: kind.type, label: code?.label ?? desc.label, code: kind.code?.effect ?? null, rows };
}

/** «блок 2, Снаряд: Время полёта»: how a refused or dropped edit is named to the GM. */
export function paramLabel(fx: FxSpec | unknown, op: AbilityOp): string {
  if (op.op === 'palette') return t`палитра: ${op.name}`;
  const blocks = isRecord(fx) && Array.isArray(fx.blocks) ? fx.blocks : [];
  const raw: unknown = blocks[op.block];
  const head = t`блок ${op.block + 1}`;
  const kind = describeBlock(raw);
  if (kind === null) {
    if (op.op === 'param' && Object.hasOwn(BLOCKS, op.type)) {
      const d = (BLOCKS[op.type].params as Record<string, ParamDesc>)[op.key];
      return `${head}, ${BLOCKS[op.type].label}: ${d?.label ?? COMMON_LABELS[op.key] ?? op.key}`;
    }
    return `${head}: ${op.key}`;
  }
  if (kind.code !== null) {
    const name = kind.code.desc.label;
    const d = op.op === 'codeParam' ? kind.code.desc.params[op.key] : undefined;
    return `${head}, ${name}: ${d?.label ?? COMMON_LABELS[op.key] ?? op.key}`;
  }
  const d = op.op === 'param' ? kind.desc.params[op.key] : undefined;
  return `${head}, ${kind.desc.label}: ${d?.label ?? COMMON_LABELS[op.key] ?? op.key}`;
}

// ── Numbers ───────────────────────────────────────────────────────────────────

const MINUS = /[\u{2212}\u{2013}]/gu;

export function fmtNum(v: number): string {
  const r = Math.round(v * 1000) / 1000 + 0;
  return decimal(r);
}

/** A typed number with a comma or a point, clamped to the parameter's range; undefined when it is not a number. */
export function parseNum(raw: string, d: Pick<NumParam, 'min' | 'max' | 'int'>): number | undefined {
  const s = raw.trim().replace(MINUS, '-').replace(',', '.');
  if (s === '' || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return undefined;
  let v = Number(s);
  if (!Number.isFinite(v)) return undefined;
  if (d.int) v = Math.round(v);
  return Math.min(d.max, Math.max(d.min, v)) + 0;
}

/** A power of ten that gives the range at least a hundred stops, so that a slider lands on round values. */
export function sliderStep(d: Pick<NumParam, 'min' | 'max' | 'int'>): number {
  if (d.int) return 1;
  const p = Math.floor(Math.log10((d.max - d.min) / 100));
  return Number((10 ** p).toPrecision(1));
}

// ── Values ────────────────────────────────────────────────────────────────────

/** The Russian caption of an option value; the value itself where the catalogue has none. */
export function valueCaption(row: Row, value: unknown): string {
  const v = String(value);
  if (row.control.kind === 'sfx') return Object.hasOwn(SOUND_CAPTIONS, v) ? SOUND_CAPTIONS[v as keyof typeof SOUND_CAPTIONS] : v;
  if (row.control.kind !== 'param') return v;
  const d = row.control.desc;
  if (d.kind === 'enum') return Object.hasOwn(d.captions, v) ? d.captions[v] : v;
  if (d.kind === 'anchor') {
    const a = parseAnchor(value, d.part);
    return a ? ANCHOR_CAPTIONS[a.base] : v;
  }
  return v;
}

/** An anchor as the file writes it: the base alone when the part is the parameter's own, an object when it has an offset. */
export function anchorWrite(d: AnchorParam, base: AnchorBase, part: Part, offset: Vec3): unknown {
  const at = part === d.part ? base : `${base}.${part}`;
  return offset.some((x) => x !== 0) ? { at, offset: [...offset] } : at;
}

export function atParts(v: unknown): { ref: string | null; shift: number } {
  if (typeof v === 'string') {
    const r = parseRef(v);
    if (r) return { ref: `${r.id}.${r.event}`, shift: r.shift };
  }
  return { ref: null, shift: typeof v === 'number' ? v : 0 };
}

export function atWrite(ref: string | null, shift: number): number | string {
  if (ref === null) return shift;
  const s = Math.round(shift * 1000) / 1000;
  return s === 0 ? ref : `${ref}${s > 0 ? '+' : ''}${s}`;
}

// ── The panel ─────────────────────────────────────────────────────────────────

export interface InspectorDeps {
  /** The fx with the draft applied. */
  fx: FxSpec;
  /** What $main means when the palette has no `main`. */
  iconColor: string;
  block: number | null;
  issues: readonly Issue[];
  /** JSON pointers that unsaved edits touch. */
  pending: ReadonlySet<string>;
  readOnly: boolean;
  hideNotes?: boolean;
  /** Seconds the selected block starts at, for a start given as a reference. */
  startOf(block: number): number | null;
  edit(op: AbilityOp): void;
}

const HEX = /^#[0-9a-f]{6}$/i;

function paletteOf(fx: FxSpec): Record<string, string> {
  return isRecord(fx.palette) ? (fx.palette as Record<string, string>) : {};
}

/** A colour as a swatch shows it: a palette name resolved, the icon colour for $main. */
function resolveColor(v: unknown, fx: FxSpec, icon: string): string {
  if (typeof v !== 'string') return icon;
  if (HEX.test(v)) return v;
  if (v.startsWith('$')) {
    const name = v.slice(1);
    const p = paletteOf(fx);
    if (Object.hasOwn(p, name) && HEX.test(p[name])) return p[name];
    return icon;
  }
  return icon;
}

function issueAt(issues: readonly Issue[], path: string): Issue | undefined {
  return issues.find((i) => i.level === 'error' && (i.path === path || i.path.startsWith(path + '/')));
}

/** The palette as a strip of swatches; editing one recolours everything that uses it. */
export function paletteStrip(d: InspectorDeps): Tpl {
  const p = paletteOf(d.fx);
  const names = ['main', ...Object.keys(p).filter((n) => n !== 'main')];
  const swatch = (name: string): Tpl => {
    const value = Object.hasOwn(p, name) ? p[name] : d.iconColor;
    const set = Object.hasOwn(p, name);
    const pending = d.pending.has(`/fx/palette/${esc(name)}`);
    return html`<label class="ab-swatch ${pending ? 'pending' : ''}" title=${name !== 'main' ? name : set ? t('Основной цвет, в файле main') : t('Основной цвет, в файле main. Сейчас он тот же, что у значка')}>
      <input type="color" .value=${HEX.test(value) ? value.toLowerCase() : '#ffffff'} ?disabled=${d.readOnly}
        @change=${(e: Event) => d.edit({ op: 'palette', name, value: (e.target as HTMLInputElement).value.toLowerCase() })}>
      <span class="ab-swatch-name">${name === 'main' ? t('основной') : name}</span>
      ${name === 'main' && set && !d.readOnly ? html`<button class="ab-reset" type="button" title=${t('Вернуть цвет значка')}
        @click=${(e: Event) => {
          e.preventDefault();
          d.edit({ op: 'palette', name, value: null });
        }}>×</button>` : nothing}
    </label>`;
  };
  return html`<div class="ab-palette"><span class="ab-palette-title">${t('Палитра')}</span>${names.map(swatch)}</div>`;
}

function opFor(r: Row, block: number, type: BlockType, value: unknown): AbilityOp {
  return r.op === 'codeParam' ? { op: 'codeParam', block, key: r.key, value } : { op: 'param', block, type, key: r.key, value };
}

/** The inspector of the selected block. */
export function inspectorPanel(d: InspectorDeps): Tpl {
  if (d.block === null) return html`<p class="ab-hint">${t('Выберите блок на шкале, чтобы настроить его.')}</p>`;
  const blocks = Array.isArray(d.fx.blocks) ? d.fx.blocks : [];
  const block = d.block;
  const b = blockRows(blocks[block], block);
  if (b === null) return html`<p class="ab-hint">${t('Этот блок здесь не настраивается.')}</p>`;
  const set = (r: Row, value: unknown): void => d.edit(opFor(r, block, b.type, value));
  if (d.hideNotes) b.rows = b.rows.filter(r => r.key !== 'note');
  const groups = GROUPS.filter((g) => b.rows.some((r) => r.group === g));
  return html`<div class="ab-inspector">
    <div class="ab-insp-head">${t`Блок ${block + 1} · ${b.label}`}</div>
    ${groups.map((g) => html`<fieldset class="ab-group">
      <legend>${GROUP_LABELS[g]}</legend>
      ${repeat(b.rows.filter((r) => r.group === g), (r) => `${block}:${r.key}`, (r) => rowView(d, r, set, block))}
    </fieldset>`)}
  </div>`;
}

function rowView(d: InspectorDeps, r: Row, set: (r: Row, v: unknown) => void, block: number): Tpl {
  const issue = issueAt(d.issues, r.path);
  const pending = d.pending.has(r.path);
  const off = d.readOnly;
  return html`<div class="ab-row ${issue ? 'bad' : ''} ${pending ? 'pending' : ''}">
    <div class="ab-row-head">
      <span class="ab-row-label">${r.label}${r.set ? html`<i class="ab-dot" title=${t('Задано в файле')}></i>` : nothing}</span>
      ${r.set && !off ? html`<button class="ab-default" type="button" @click=${() => set(r, null)}>${t('по умолчанию')}</button>` : nothing}
    </div>
    <div class="ab-ctl">${control(d, r, set, block)}</div>
    ${issue ? html`<div class="ab-row-err">${t('Значение не подходит:')} <code>${heard(issue.msg)}</code></div>` : nothing}
  </div>`;
}

function control(d: InspectorDeps, r: Row, set: (r: Row, v: unknown) => void, block: number): Tpl {
  const off = d.readOnly;
  if (r.control.kind === 'at') return atControl(d, r, set, block);
  if (r.control.kind === 'sfx') {
    const v = typeof r.value === 'string' ? r.value : '';
    return html`<select class="inp" aria-label=${r.label} ?disabled=${off} @change=${(e: Event) => set(r, (e.target as HTMLSelectElement).value || null)}>
      <option value="" ?selected=${v === ''}>${t('Без звука')}</option>
      ${SOUNDS.map((s) => html`<option value=${s} ?selected=${v === s}>${SOUND_CAPTIONS[s]}</option>`)}
    </select>`;
  }
  const desc = r.control.desc;
  switch (desc.kind) {
    case 'num': return numControl(r, desc, set, off);
    case 'bool': {
      const v = typeof r.value === 'boolean' ? r.value : desc.def;
      return html`<input type="checkbox" aria-label=${r.label} .checked=${v} ?disabled=${off} @change=${(e: Event) => set(r, (e.target as HTMLInputElement).checked)}>`;
    }
    case 'enum': {
      const v = typeof r.value === 'string' && desc.options.includes(r.value) ? r.value : desc.def;
      if (desc.options.length <= 6) {
        return html`<div class="ab-seg">${desc.options.map((o) => html`<button type="button" aria-pressed=${o === v ? 'true' : 'false'}
          ?disabled=${off} @click=${() => set(r, o)}>${desc.captions[o]}</button>`)}</div>`;
      }
      return html`<select class="inp" aria-label=${r.label} ?disabled=${off} @change=${(e: Event) => set(r, (e.target as HTMLSelectElement).value)}>
        ${desc.options.map((o) => html`<option value=${o} ?selected=${o === v}>${desc.captions[o]}</option>`)}
      </select>`;
    }
    case 'color': return colorControl(d, r, desc.def, set, off);
    case 'text': {
      const v = typeof r.value === 'string' ? r.value : desc.def;
      return html`<input class="inp" aria-label=${r.label} type="text" maxlength=${desc.max} ?disabled=${off}
        ${field<string>({ value: v, parse: (t) => t.slice(0, desc.max), commit: (next) => set(r, next) })}>
        <span class="ab-count">${v.length} / ${desc.max}</span>`;
    }
    case 'anchor': return anchorControl(r, desc, set, off);
  }
}

function numControl(r: Row, d: NumParam, set: (r: Row, v: unknown) => void, off: boolean): Tpl {
  const auto = d.def === null && r.value === undefined;
  const area = d.area && r.value === 'area';
  const shown = typeof r.value === 'number' ? r.value : typeof d.def === 'number' ? d.def : Math.min(d.max, Math.max(d.min, 1));
  const fixed = auto || area;
  const feet = d.unit === 'ft' && !fixed ? html`<span class="ab-sub">${formatFeet(shown)}</span>` : nothing;
  return html`
    ${d.def === null ? html`<label class="ab-tick"><input type="checkbox" .checked=${auto} ?disabled=${off}
      @change=${(e: Event) => set(r, (e.target as HTMLInputElement).checked ? null : shown)}>${t('авто')}</label>` : nothing}
    ${d.area ? html`<label class="ab-tick"><input type="checkbox" .checked=${area} ?disabled=${off}
      @change=${(e: Event) => set(r, (e.target as HTMLInputElement).checked ? 'area' : shown)}>${t('по области')}</label>` : nothing}
    <input class="ab-slider" type="range" aria-label=${r.label} min=${d.min} max=${d.max} step=${sliderStep(d)} .value=${String(shown)} ?disabled=${off || fixed}
      @change=${(e: Event) => set(r, parseNum((e.target as HTMLInputElement).value, d))}>
    <input class="inp ab-num" aria-label=${r.label} type="text" inputmode="decimal" ?disabled=${off || fixed}
      ${field<number>({ value: shown, format: fmtNum, parse: (t) => parseNum(t, d), commit: (v) => set(r, v) })}>
    <span class="ab-unit">${unitText(d.unit)}</span>${feet}`;
}

function colorControl(d: InspectorDeps, r: Row, def: string | null, set: (r: Row, v: unknown) => void, off: boolean): Tpl {
  const auto = def === null && r.value === undefined;
  const v = typeof r.value === 'string' ? r.value : def;
  const names = ['main', ...Object.keys(paletteOf(d.fx)).filter((n) => n !== 'main')];
  const hex = resolveColor(v ?? '$main', d.fx, d.iconColor);
  return html`
    ${def === null ? html`<label class="ab-tick"><input type="checkbox" .checked=${auto} ?disabled=${off}
      @change=${(e: Event) => set(r, (e.target as HTMLInputElement).checked ? null : '$main')}>${t('авто')}</label>` : nothing}
    <span class="ab-swatches">${names.map((n) => html`<button type="button" class="ab-chip-color" title=${n}
      aria-pressed=${!auto && v === `$${n}` ? 'true' : 'false'} ?disabled=${off}
      style=${`background:${resolveColor(`$${n}`, d.fx, d.iconColor)}`} @click=${() => set(r, `$${n}`)}></button>`)}</span>
    <input type="color" aria-label=${r.label} class="ab-picker" .value=${hex.toLowerCase()} ?disabled=${off}
      @change=${(e: Event) => set(r, (e.target as HTMLInputElement).value.toLowerCase())}>
    <span class="ab-sub">${auto ? t('по стилю') : v}</span>`;
}

function anchorControl(r: Row, d: AnchorParam, set: (r: Row, v: unknown) => void, off: boolean): Tpl {
  const a = parseAnchor(r.value ?? d.def, d.part) ?? { base: d.def, part: d.part, offset: [0, 0, 0] as [number, number, number] };
  const offset: Vec3 = [a.offset[0], a.offset[1], a.offset[2]];
  const parts = Object.keys(PART_CAPTIONS) as Part[];
  return html`
    <select class="inp" aria-label=${r.label} ?disabled=${off} @change=${(e: Event) => set(r, anchorWrite(d, (e.target as HTMLSelectElement).value as AnchorBase, a.part, offset))}>
      ${d.allow.map((b) => html`<option value=${b} ?selected=${b === a.base}>${ANCHOR_CAPTIONS[b]}</option>`)}
    </select>
    <select class="inp" aria-label=${r.label + t(" · часть фигурки")} ?disabled=${off} @change=${(e: Event) => set(r, anchorWrite(d, a.base, (e.target as HTMLSelectElement).value as Part, offset))}>
      ${parts.map((p) => html`<option value=${p} ?selected=${p === a.part}>${PART_CAPTIONS[p]}</option>`)}
    </select>
    ${offset.some((x) => x !== 0) ? html`<span class="ab-sub">${t`смещение ${offset.map(fmtNum).join('; ')} фт`}</span>` : nothing}`;
}

function atControl(d: InspectorDeps, r: Row, set: (r: Row, v: unknown) => void, block: number): Tpl {
  const { ref, shift } = atParts(r.value ?? 0);
  const off = d.readOnly;
  if (ref === null) {
    return html`<input class="inp ab-num" aria-label=${r.label} type="text" inputmode="decimal" ?disabled=${off}
      ${field<number>({ value: shift, format: fmtNum, parse: (t) => parseNum(t, AT_DESC), commit: (v) => set(r, atWrite(null, v)) })}>
      <span class="ab-unit">${t('с')}</span>`;
  }
  const at = d.startOf(block);
  return html`<code class="ab-ref">${ref}</code>
    <input class="inp ab-num" aria-label=${r.label} type="text" inputmode="decimal" title=${t('Сдвиг, с')} ?disabled=${off}
      ${field<number>({ value: shift, format: (v) => (v > 0 ? `+${fmtNum(v)}` : fmtNum(v)), parse: (t) => parseNum(t, SHIFT_DESC), commit: (v) => set(r, atWrite(ref, v)) })}>
    <span class="ab-unit">${t('с')}</span>
    ${at !== null ? html`<span class="ab-sub">${t`= ${fmtNum(at)} с`}</span>` : nothing}`;
}
