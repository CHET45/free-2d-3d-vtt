// The GM's tab «Способности»: the gallery of every ability file and, for the one picked, its detail with the
// preview, the inspector, the remarks and the assignment. GM-only code: never part of the players' bundle.

import './abilities.css';
import { html } from 'lit-html';
import type { Timeline } from '../../../../shared/fx/compile.ts';
import { blockRefusal } from '../../../../shared/fx/blocks.ts';
import type { AbilityOp } from '../../../../shared/fx/ops.ts';
import type { Issue } from '../../../../shared/issue.ts';
import { LIMITS } from '../../../../shared/limits.ts';
import type { Ability, Id } from '../../../../shared/model.ts';
import type { BlockOp, RemarkOp, SaveOp } from '../../../../shared/protocol.ts';
import type { AbilityGm } from '../../../../shared/view.ts';
import { magicWords, statLabelsOf } from '../../../table/state/magic.ts';
import type { Table } from '../../../table/table.ts';
import { errorText } from '../../../table/ui/errors.ts';
import { mountView } from '../../../table/ui/view.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import type { GmShell } from '../../console.ts';
import { createCatalog, wantsCatalog } from './catalog.ts';
import { detailView } from './detail.ts';
import { createDraft } from './draft.ts';
import type { Draft } from './draft.ts';
import { galleryView } from './gallery.ts';
import { kitsBlock, onKitTaken } from '../kits.ts';
import type { NewForm } from './gallery.ts';
import type { AbilityStage } from './lab.ts';
import { createPreview, scrubLoop } from './preview.ts';
import { createEntryStore, tabBadge } from './store.ts';
import type { EntryStore, GalleryFilter } from './store.ts';
import { previewTimeline } from './timeline-view.ts';
import { t } from '../../../../shared/i18n.ts';

/** Ids of the abilities the GM has opened, for the badge of drafts not opened yet. */
const SEEN_KEY = 'dnd3d-gm-abilities-seen';
const COPIED_MS = 1_600;

function readSeen(): Set<Id> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Nothing was opened in this browser yet: what the table already has is not news. */
function firstVisit(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === null;
  } catch {
    return false;
  }
}

function writeSeen(seen: ReadonlySet<Id>): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
  } catch {
    // storage may be blocked (a private window): the badge then counts again on the next visit
  }
}

/** The clipboard API exists only on secure pages; the GM may open the table over the LAN by plain http. */
async function toClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // fall back to a selection the browser copies itself
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.readOnly = true;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let done = false;
  try {
    done = document.execCommand('copy');
  } catch {
    done = false;
  }
  area.remove();
  return done;
}

/**
 * Adds the tab «Способности» to the shell and mounts gallery, preview, inspector, remarks and assignment into it.
 * `ready`: the abilities of the page, for its debug hook.
 */
export function mountAbilitiesTab(shell: GmShell, table: Pick<Table, 'store' | 'toast'>, layer: AbilityStage, ready?: (entries: EntryStore) => void): { dispose(): void } {
  const { store } = table;
  const tab = shell.addTab({ id: 'abilities', label: t('Способности'), width: 'wide' });
  const entries = createEntryStore(store);
  const drafts = new Map<Id, Draft>();
  const seen = readSeen();
  const timelines = new WeakMap<Ability, Timeline>();

  let visible = false;
  let open: Id | null = null;
  let query = '';
  let filter: GalleryFilter = 'all';
  let block: number | null = null;
  let assignQuery = '';
  /** The kind of the next block to add. */
  let blockKind = 'particles';
  /** The block taken off last, and how it comes back; for the ability open now. */
  let taken: BlockOp | null = null;
  /** The form «Новая способность»; null while closed. */
  let making: NewForm | null = null;
  const kits = kitsBlock(() => view.refresh());
  let kitsOpen = false;
  /** An ability just made, whose view is on its way. */
  let awaited: Id | null = null;
  let copied = false;
  let copiedTimer = 0;
  let saveIssues: Issue[] = [];
  let dead = false;

  const preview = createPreview({
    lab: layer.lab,
    aiming: layer.aiming,
    casting: layer.casting,
    selection: () => store.selection(),
    nameOf: (id) => store.nameOf(id),
    toast: (t) => table.toast(t),
    changed: () => {
      view.refresh();
      if (visible) scrub.kick();
    },
  });
  const scrub = scrubLoop(tab.body, preview);

  const draftOf = (id: Id): Draft => {
    let d = drafts.get(id);
    if (!d) drafts.set(id, (d = createDraft()));
    return d;
  };
  const stored = (id: Id): AbilityGm | null => entries.get(id)?.ability ?? null;
  const timelineOf = (a: Ability): Timeline => {
    let t = timelines.get(a);
    if (!t) timelines.set(a, (t = previewTimeline(a)));
    return t;
  };
  let newcomer = firstVisit();
  const badge = (): void => {
    const list = entries.entries();
    if (newcomer && list.length > 0) {
      newcomer = false;
      for (const e of list) seen.add(e.id);
      writeSeen(seen);
    }
    tab.setBadge(tabBadge(list, seen));
  };
  const fail = (res: { code: string; msg?: string }): void => table.toast(t`Не получилось: ${errorText(res)}`);

  // the GM took them himself: thirty drafts at once are no news
  const offKits = onKitTaken((ids) => {
    for (const id of ids) seen.add(id);
    writeSeen(seen);
    badge();
  });
  const offEntries = entries.onChange(() => {
    for (const [id, d] of drafts) d.sync(stored(id));
    if (awaited !== null && entries.get(awaited)) openAbility(awaited);
    if (open !== null && !entries.get(open)) close();
    badge();
    catalog.refresh();
  });

  function openAbility(id: Id): void {
    open = id;
    awaited = null;
    making = null;
    block = null;
    taken = null;
    assignQuery = '';
    saveIssues = [];
    seen.add(id);
    writeSeen(seen);
    badge();
    view.refresh();
  }

  function close(): void {
    preview.stop();
    open = null;
    block = null;
    saveIssues = [];
    view.refresh();
  }

  function edit(op: AbilityOp): void {
    if (open === null) return;
    const a = stored(open);
    if (!a) return;
    const d = draftOf(open);
    d.edit(op, a);
    saveIssues = [];
    const v = d.view(a);
    // a draft that does not validate would only fail to play; the field shows why
    if (!v.errors) preview.edited(v.ability, op.op === 'palette' ? null : op.block);
    view.refresh();
  }

  async function save(): Promise<void> {
    if (open === null || store.phase() !== 'ready') return;
    const id = open;
    const entry = entries.get(id);
    const a = stored(id);
    const d = drafts.get(id);
    // the guards of the save button, for Ctrl+S too: one save at a time (a second one with the same base would come
    // back stale), and nothing written while the file is broken (AB4)
    if (!entry || entry.broken || !a || !d || !d.dirty() || d.saving() || d.view(a).errors) return;
    const pending = d.save(a, (event, req) => store.wire.request<{ rev: number }>(event, req), () => stored(id));
    view.refresh();
    const res = await pending;
    if (dead) return;
    if (res.ok) {
      saveIssues = [];
      table.toast(t('Сохранено в файл'));
    } else if (res.code === 'stale') {
      table.toast(t('Файл изменён снаружи: проверьте правки и сохраните ещё раз'));
    } else {
      saveIssues = res.issues ?? [];
      fail(res);
    }
    view.refresh();
  }

  function reset(): void {
    if (open === null) return;
    drafts.get(open)?.reset();
    saveIssues = [];
    view.refresh();
  }

  async function create(name: string, from: Id | null): Promise<void> {
    if (making) making.sending = true;
    view.refresh();
    const res = await store.wire.request<{ id: Id }>('ability:new', { name, from });
    if (dead) return;
    if (!res.ok) {
      if (making) making.sending = false;
      fail(res);
      view.refresh();
      return;
    }
    table.toast(t`Способность «${name}» создана: это черновик, правьте его здесь`);
    if (entries.get(res.id)) openAbility(res.id);
    else awaited = res.id;
  }

  async function saveCard(ops: SaveOp[]): Promise<void> {
    if (open === null) return;
    const a = stored(open);
    if (!a) return;
    const res = await store.wire.request('ability:save', { id: a.id, base: a.rev, ops });
    if (dead) return;
    table.toast(res.ok ? t('Сохранено в файл') : t`Не сохранено: ${res.issues ? blockRefusal(res.issues) : errorText(res)}`);
    view.refresh();
  }

  async function changeBlocks(op: BlockOp, select: number | null): Promise<void> {
    if (open === null) return;
    const a = stored(open);
    if (!a) return;
    const back: BlockOp | null = op.kind === 'remove' ? { kind: 'add', block: { ...a.fx.blocks[op.at] }, to: op.at } : null;
    const res = await store.wire.request('ability:block', { id: a.id, base: a.rev, op });
    if (dead) return;
    if (!res.ok) table.toast(t`Не получилось: ${res.issues ? blockRefusal(res.issues) : errorText(res)}`);
    else if (open === a.id) {
      block = select;
      taken = back;
    }
    view.refresh();
  }

  async function remove(id: Id): Promise<void> {
    const name = stored(id)?.name ?? id;
    const res = await store.wire.request('ability:delete', { id });
    if (dead) return;
    if (res.ok) table.toast(t`Способность «${name}» удалена. Её файл лежит в campaign/backups`);
    else if (res.code === 'conflict') table.toast(t`«${name}» есть у персонажа: сначала снимите её с него`);
    else fail(res);
  }

  async function setStatus(status: 'draft' | 'approved'): Promise<void> {
    if (open === null) return;
    const a = stored(open);
    if (!a) return;
    const res = await store.wire.request('ability:status', { id: a.id, base: a.rev, status });
    if (dead) return;
    if (!res.ok) {
      if (res.code === 'stale') table.toast(t('Файл только что изменился: посмотрите ещё раз и отметьте снова'));
      else fail(res);
    }
    view.refresh();
  }

  async function remark(op: RemarkOp): Promise<boolean> {
    if (open === null) return false;
    const res = await store.wire.request('ability:remark', { id: open, op });
    if (!res.ok && !dead) fail(res);
    return res.ok;
  }

  function copy(text: string): void {
    void toClipboard(text).then((done) => {
      if (dead) return;
      if (!done) {
        table.toast(t('Не удалось скопировать: браузер не дал доступа к буферу обмена'));
        return;
      }
      copied = true;
      window.clearTimeout(copiedTimer);
      copiedTimer = window.setTimeout(() => {
        copied = false;
        view.refresh();
      }, COPIED_MS);
      view.refresh();
    });
  }

  const holders = (id: Id): string[] => store.chars().filter((c) => 'abilities' in c && c.abilities.includes(id)).map((c) => c.name);

  const catalog = createCatalog({
    lab: layer.lab,
    entries: () => entries.entries(),
    ability: stored,
    holders,
    duration: (a) => timelineOf(a).duration,
    open: (id) => {
      shell.show('abilities');
      openAbility(id);
    },
    claim: () => preview.stop(),
    toast: (t) => table.toast(t),
  });

  const template = (): Tpl => {
    const offline = store.phase() !== 'ready';
    const entry = open !== null ? entries.get(open) : null;
    if (entry) {
      return detailView({
        entry,
        draft: draftOf(entry.id),
        preview,
        chars: store.chars(),
        offline,
        block,
        select: (i) => {
          block = i;
          view.refresh();
        },
        edit,
        save: () => void save(),
        reset,
        setStatus: (s) => void setStatus(s),
        remark,
        stats: statLabelsOf(store),
        attack: magicWords(store).attackIn,
        assignQuery,
        setAssignQuery: (q) => {
          assignQuery = q;
          view.refresh();
        },
        setList: (char, list) => store.patchChar(char, { abilities: list }),
        back: close,
        saveCard: (ops) => void saveCard(ops),
        blockKind,
        setBlockKind: (k) => {
          blockKind = k;
          view.refresh();
        },
        changeBlocks: (op, select) => void changeBlocks(op, select),
        undoBlock: ((op) => op && (() => void changeBlocks(op, op.kind === 'add' ? op.to ?? null : null)))(taken),
        duplicate: () => void create(t`${entry.ability?.name ?? ''} — копия`.slice(-LIMITS.abilityName), entry.id),
        remove: () => void remove(entry.id),
        holders: holders(entry.id),
        copy,
        copied,
        saveIssues,
        timelineOf,
      });
    }
    return html`${galleryView({
      entries: entries.entries(),
      query,
      filter,
      setQuery: (q) => {
        query = q;
        view.refresh();
      },
      setFilter: (f) => {
        filter = f;
        view.refresh();
      },
      open: openAbility,
      holders,
      dirty: (id) => drafts.get(id)?.dirty() ?? false,
      duration: (a) => timelineOf(a).duration,
      openCatalog: () => catalog.open(),
      kits: {
        open: kitsOpen,
        toggle: () => {
          kitsOpen = !kitsOpen;
          if (kitsOpen) void kits.load();
          view.refresh();
        },
        template: () => kits.template(offline),
      },
      offline,
      making,
      setMaking: (f) => {
        making = f;
        view.refresh();
      },
      create: (name, from) => void create(name, from),
    })}`;
  };

  const view = mountView(tab.body, store, ['abilities', 'problems', 'chars', 'selection', 'phase'], template, () => visible);

  // The browser's own Ctrl+S would offer to save the page; here it saves the open ability's edits
  const onKey = (e: KeyboardEvent): void => {
    if (!visible || open === null || !(e.ctrlKey || e.metaKey) || e.code !== 'KeyS') return;
    e.preventDefault();
    if (e.repeat) return;
    void save();
  };
  document.addEventListener('keydown', onKey);

  tab.onShow(() => {
    visible = true;
    view.refresh();
  });
  // a preview only the GM sees does not go on behind another tab
  tab.onHide(() => {
    visible = false;
    preview.stop();
    scrub.stop();
  });

  badge();
  ready?.(entries);
  if (wantsCatalog(location.search)) catalog.open();

  return {
    dispose() {
      if (dead) return;
      dead = true;
      document.removeEventListener('keydown', onKey);
      catalog.dispose();
      preview.stop();
      scrub.stop();
      window.clearTimeout(copiedTimer);
      offEntries();
      offKits();
      entries.dispose();
      view.dispose();
    },
  };
}
