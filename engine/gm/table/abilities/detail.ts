// One ability: the header with the status switch, the error panel, the draft's banner and save bar, the preview bar,
// the timeline, the palette and the inspector, the remarks and the assignment.

import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { Timeline } from '../../../../shared/fx/compile.ts';
import { describeTarget } from '../../../../shared/fx/describe.ts';
import type { AbilityOp } from '../../../../shared/fx/ops.ts';
import type { Issue } from '../../../../shared/issue.ts';
import type { Ability, Id } from '../../../../shared/model.ts';
import type { BlockOp, FileProblem, RemarkOp, SaveOp } from '../../../../shared/protocol.ts';
import { formatFeet } from '../../../../shared/units.ts';
import type { CharView } from '../../../../shared/view.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import { checkLine, copyText } from '../problems.ts';
import { twoStep } from '../../../table/ui/parts.ts';
import { assignPanel } from './assign.ts';
import { blockBar } from './block-bar.ts';
import { cardForm } from './card-form.ts';
import type { Draft } from './draft.ts';
import { STATUS_LABELS, glyph } from './gallery.ts';
import { inspectorPanel, opPath, paletteStrip, paramLabel } from './inspector.ts';
import { previewBar } from './preview.ts';
import type { Preview } from './preview.ts';
import { blockRef, remarksPanel } from './remarks.ts';
import type { AbilityEntry } from './store.ts';
import { timelineView } from './timeline-view.ts';

export const BROKEN_TEXT = 'Файл не прошёл проверку. Играет последняя рабочая версия.';
export const NO_VERSION_TEXT = 'Рабочей версии нет.';
const NO_VERSION_HEAD = `Файл не прошёл проверку. ${NO_VERSION_TEXT}`;

export interface DetailDeps {
  entry: AbilityEntry;
  /** The draft of this ability. */
  draft: Draft;
  preview: Preview;
  chars: readonly CharView[];
  /** The link is down: nothing can be sent. */
  offline: boolean;
  block: number | null;
  select(block: number | null): void;
  edit(op: AbilityOp): void;
  save(): void;
  reset(): void;
  setStatus(status: 'draft' | 'approved'): void;
  remark(op: RemarkOp): Promise<boolean>;
  assignQuery: string;
  setAssignQuery(q: string): void;
  setList(char: Id, list: Id[]): void;
  back(): void;
  saveCard(ops: SaveOp[]): void;
  blockKind: string;
  setBlockKind(kind: string): void;
  changeBlocks(op: BlockOp, select: number | null): void;
  /** Brings back the block taken off last. */
  undoBlock: (() => void) | null;
  duplicate(): void;
  remove(): void;
  /** Names of the characters that have the ability. */
  holders: readonly string[];
  /** Copy the problems for the developer; `copied` shows the answer for a moment. */
  copy(text: string): void;
  copied: boolean;
  /** Issues of the last save the server refused. */
  saveIssues: readonly Issue[];
  timelineOf(a: Ability): Timeline;
}

/** What «Скопировать для разработчика» copies: every problem of the file, then the draft's own issues. */
export function devText(problems: readonly FileProblem[], file: string, draftIssues: readonly Issue[]): string {
  const parts = problems.map(copyText);
  if (draftIssues.length) parts.push(...draftIssues.map((i) => checkLine(file, { ...i, line: undefined, col: undefined })));
  return parts.join('\n');
}

/** An issue as the panel lists it: line · pointer · message. */
const issueLine = (i: Issue): string => [i.line !== undefined ? `строка ${i.line}` : '', i.path || '/', i.msg].filter((s) => s !== '').join(' · ');

function sourceView(source: string | null): Tpl {
  if (!source) return nothing;
  return /^https?:\/\//i.test(source)
    ? html`<a class="ab-source" href=${source} target="_blank" rel="noreferrer">Источник</a>`
    : html`<span class="ab-source">Источник: ${source}</span>`;
}

function statusSwitch(d: DetailDeps, a: AbilityEntry['ability']): Tpl {
  if (!a) return nothing;
  const off = d.offline;
  if (a.effective === 'changed') {
    return html`<span class="ab-status"><span class="ab-badge changed">${STATUS_LABELS.changed}</span>
      <button class="btn accent" type="button" ?disabled=${off} @click=${() => d.setStatus('approved')}>Проверено снова</button></span>`;
  }
  const on = a.effective === 'approved';
  return html`<label class="ab-status ab-switch">
    <input type="checkbox" role="switch" .checked=${live(on)} ?disabled=${off} @change=${(e: Event) => d.setStatus((e.target as HTMLInputElement).checked ? 'approved' : 'draft')}>
    <span>Проверено</span>
  </label>`;
}

function errorPanel(d: DetailDeps, draftIssues: readonly Issue[]): Tpl {
  const e = d.entry;
  const errors = e.problems.filter((p) => p.level === 'error');
  const warns = e.problems.filter((p) => p.level !== 'error');
  if (!e.problems.length && !draftIssues.length) return nothing;
  const head = e.ability === null ? NO_VERSION_HEAD : errors.length ? BROKEN_TEXT
    : draftIssues.length ? 'В правках есть ошибки: сохранить их нельзя.' : 'Проверка файла: есть предупреждения.';
  const list = (ps: readonly FileProblem[]): Tpl[] => ps.flatMap((p) => p.issues.map((i) => html`<li><code>${issueLine(i)}</code></li>`));
  return html`<div class="ab-errors ${errors.length || draftIssues.length || e.ability === null ? 'bad' : 'warn'}">
    <div class="ab-errors-head">${head}</div>
    <div class="ab-sub">Для разработчика:</div>
    <ul class="ab-issues">${list(errors)}${list(warns)}${draftIssues.map((i) => html`<li><code>${issueLine(i)}</code></li>`)}</ul>
    <button class="btn" type="button" @click=${() => d.copy(devText(e.problems, e.file, draftIssues))}>${d.copied ? 'Скопировано' : 'Скопировать для разработчика'}</button>
  </div>`;
}

export function detailView(d: DetailDeps): Tpl {
  const e = d.entry;
  const stored = e.ability;
  const back = html`<button class="btn ab-back" type="button" @click=${d.back}>← Все способности</button>`;
  if (stored === null) {
    return html`<div class="ab-detail">${back}<h3 class="ab-title">${e.file}</h3>${errorPanel(d, [])}
      ${assignPanel({ chars: d.chars, ability: e.id, usable: false, off: d.offline, query: d.assignQuery, setQuery: d.setAssignQuery, setList: d.setList })}</div>`;
  }
  const view = d.draft.view(stored);
  const a = view.ability;
  const readOnly = e.broken;
  const draftIssues = [...view.issues, ...d.saveIssues];
  const dirty = d.draft.dirty();
  const canSave = dirty && !view.errors && !d.draft.saving() && !d.offline && !readOnly;
  const pending = new Set(d.draft.ops().map(opPath));
  const edited = new Set(d.draft.ops().flatMap((op) => (op.op === 'palette' ? [] : [op.block])));
  const timeline = d.preview.ability() === e.id && d.preview.handle() ? (d.preview.handle() as { timeline: Timeline }).timeline : d.timelineOf(a);
  const startOf = (i: number): number | null => timeline.blocks.find((b) => b.index === i)?.start ?? null;
  const pinT = d.preview.ability() === e.id && d.preview.paused() ? d.preview.time() : null;
  const pinBlock = d.block !== null ? blockRef(a.fx, d.block) : null;
  const blocked = view.errors ? 'Сначала исправьте ошибки в правках' : null;
  const dropped = d.draft.dropped();

  const waits = readOnly ? BROKEN_TEXT : d.offline ? 'Нет связи с сервером.' : dirty ? 'Сначала сохраните или сбросьте правки анимации.' : null;

  return html`<div class="ab-detail">
    ${back}
    <header class="ab-head">
      ${glyph(a.icon, 40)}
      <div class="ab-head-text">
        <h3 class="ab-title">${a.name}</h3>
        <div class="ab-card-line">${[a.cost, a.range !== null ? `дальность ${formatFeet(a.range)}` : '', describeTarget(a.target, a.range, a.roll?.near)].filter((s) => s !== '').join(' · ')}</div>
      </div>
      ${statusSwitch(d, stored)}
    </header>
    ${a.description ? html`<p class="ab-desc">${a.description}</p>` : nothing}
    ${a.gmNotes ? html`<p class="ab-sub">Заметки ведущего: ${a.gmNotes}</p>` : nothing}
    ${sourceView(a.source)}
    <div class="ab-actions">
      <button class="btn" type="button" ?disabled=${d.offline} title="Новый черновик с той же карточкой и анимацией" @click=${d.duplicate}>Сделать копию</button>
      ${twoStep('Удалить', 'Точно удалить?', d.remove, { cls: 'danger', disabled: d.offline || d.holders.length > 0,
        title: d.holders.length ? `Сначала снимите её: ${d.holders.join(', ')}` : 'Файл останется в campaign/backups' })}
    </div>
    ${errorPanel(d, draftIssues)}
    ${d.draft.outside() ? html`<div class="ab-banner">
      <b>Файл изменён снаружи.</b>
      ${dropped.length ? html`<div>Эти правки больше не подходят и отброшены:</div>
        <ul>${dropped.map((op) => html`<li>${paramLabel(a.fx, op)}</li>`)}</ul>` : nothing}
      <div>${dirty ? 'Проверьте остальные правки и сохраните ещё раз.' : html`<button class="btn" type="button" @click=${d.reset}>Понятно</button>`}</div>
    </div>` : nothing}
    ${readOnly ? nothing : html`<div class="ab-savebar">
      <button class="btn accent" type="button" ?disabled=${!canSave} title="Ctrl+S" @click=${d.save}>${d.draft.saving() ? 'Сохраняется…' : 'Сохранить в файл'}</button>
      <button class="btn" type="button" ?disabled=${!dirty} @click=${d.reset}>Сбросить</button>
      <span class="ab-sub">${dirty ? `несохранённых правок: ${d.draft.ops().length}` : 'правок нет'}</span>
    </div>`}
    ${cardForm({ ability: stored, blocked: waits, save: d.saveCard })}
    ${previewBar({ preview: d.preview, ability: a, draftFx: dirty ? a.fx : undefined, blocked, offline: d.offline, timeline })}
    <section class="ab-section">
      <h4 class="gm-block-title">Шкала</h4>
      ${timelineView({ fx: a.fx, timeline, remarks: a.remarks, selected: d.block, select: (i) => d.select(d.block === i ? null : i), edited })}
      ${blockBar({ ability: stored, block: d.block, blocked: waits, kind: d.blockKind, setKind: d.setBlockKind, change: d.changeBlocks, edit: d.edit, undo: d.undoBlock })}
    </section>
    <section class="ab-section">
      <h4 class="gm-block-title">Настройка</h4>
      ${readOnly ? html`<p class="ab-hint">${BROKEN_TEXT} Править можно, когда файл снова пройдёт проверку.</p>` : nothing}
      ${paletteStrip({ fx: a.fx, iconColor: a.icon.color, block: d.block, issues: draftIssues, pending, readOnly, startOf, edit: d.edit })}
      ${inspectorPanel({ fx: a.fx, iconColor: a.icon.color, block: d.block, issues: draftIssues, pending, readOnly, startOf, edit: d.edit })}
    </section>
    ${remarksPanel({ fx: a.fx, remarks: a.remarks, off: d.offline, pin: pinT !== null || pinBlock !== null ? { t: pinT, block: pinBlock } : null, send: d.remark, seek: (t) => {
      // a remark's moment is shown on the local preview; without one it starts on stand-ins or after aiming
      if (d.preview.ability() !== e.id) d.preview.mine(a);
      d.preview.seek(t);
    } })}
    ${assignPanel({ chars: d.chars, ability: e.id, usable: true, off: d.offline, query: d.assignQuery, setQuery: d.setAssignQuery, setList: d.setList })}
  </div>`;
}
