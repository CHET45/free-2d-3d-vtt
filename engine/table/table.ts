// The table of one page: the store, the panels of the HUD, and the slots through which the figurine layer,
// the abilities and the GM layer plug in. This file imports none of them.

import './table.css';
// the aim row and read-out, the chips of zones: the panels' parts both clients draw (ui/aim.css, zone-chips.css)
import './ui/aim.css';
import './zone-chips.css';
import { html, nothing, type TemplateResult } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { assetUrl } from '../../shared/ids.ts';
import { SOURCE_URL, VERSION } from '../../shared/source.ts';
import { LIMITS } from '../../shared/limits.ts';
import { t } from '../../shared/i18n.ts';
import type { AssetId, AssetKind, Id, Look, Vec3 } from '../../shared/model.ts';
import type { AimData, CampaignPicture, RollEvent } from '../../shared/protocol.ts';
import type { AbilityView, CharView } from '../../shared/view.ts';
import { ownFigurine } from '../floors/follow.ts';
import type { ServerClock } from '../net/clock.ts';
import type { SessionSocket } from '../net/protocol.ts';
import type { TableHost, TableStage } from './host.ts';
import { guardDrops, kinds } from '../shell/drops.ts';
import { keepTabInModals } from '../shell/focus.ts';
import { isMine } from './state/can.ts';
import { freeSpot } from './state/geometry.ts';
import type { Fail } from './state/outbox.ts';
import { createStore } from './state/store.ts';
import type { StoreDeps, TableStore, Target, Wire } from './state/store.ts';
import { readCutLines } from './ui/cut-names.ts';
import { DEALT, errorText, PAUSED, uploadErrorText } from './ui/errors.ts';
import { mountHotbar } from './ui/hotbar.ts';
import { mountHudButtons, type HudButtons } from './ui/hud-buttons.ts';
import { prepareImage } from './ui/image.ts';
import { JOURNAL_LABEL, JOURNAL_TAB, mountJournal } from './ui/journal.ts';
import { mountLobby } from './ui/lobby.ts';
import { mountPanelResize } from './ui/panel-resize.ts';
import { mountParty } from './ui/party.ts';
import { mountQuickNote, mountRecords, RECORDS_TAB, type RecordsTab } from './ui/records.ts';
import { mountSheet } from './ui/sheet.ts';
import { mountVitals } from './ui/vitals.ts';
import { mountView, type Tpl, type View } from './ui/view.ts';
import { sendOnLeaving } from './ui/late.ts';
import { mountUnsaved, type Unsaved } from './ui/unsaved.ts';
import { createWhoSees, type WhoSeesControl } from './ui/who-sees.ts';
import { uploadAsset } from './upload.ts';
import { socketWire } from './wire.ts';
import { createJournalFeed } from './state/journal.ts';
import type { JournalFeed } from './state/journal.ts';
import { createRolls, type TableRolls } from './rolls.ts';
import { createBar, type TableBar } from './bar.ts';
import { mountDiceTray } from './ui/dice-tray.ts';
import { mountRollAsk } from './ui/roll-ask.ts';
import { attachGiven } from './ui/given.ts';
import { mountRollToasts, othersCast, type LabelAct } from './ui/roll-toast.ts';
import { mountSound, type SoundPlayer } from './sound.ts';
import { openVolumes } from '../settings/volume-view.ts';
import { mountShownPicture, type PictureView } from './ui/shown-picture.ts';

/** The sheet's tabs: «Персонаж», «О себе», «Вид». */
export type SheetTab = 'main' | 'bio' | 'look' | 'gm';
/** What `openSheet` accepts: a tab of the sheet, or an id of the four tabs before them ('sheet' and 'abilities' open
 *  «Персонаж», 'notes' opens «О себе»). */
export type SheetTabId = SheetTab | 'sheet' | 'abilities' | 'notes';
/** The id of the app's ruler switch (engine/app.ts). */
const RULER = 'ruler';
/** Worked with fingers, by the page as it is now: no keys. */
const FINGER = '(pointer: coarse)';
/** `error` is a Russian sentence ready to show. */
export type UploadResult = { ok: true; id: AssetId } | { ok: false; error: string };

export interface LookEditorOptions {
  look: Look;
  portrait: AssetId | null;
  name: string;
  disabled: boolean;
  /** Whether this viewer may upload GLB models (campaign policy). */
  models: boolean;
  /** The whole look; the editor calls it 250 ms after the last edit, the sheet sends it through the outbox. */
  onChange(look: Look): void;
  upload(file: Blob, kind: AssetKind): Promise<UploadResult>;
}
export interface LookEditorHandle {
  flush?(): void;
  update(o: Pick<LookEditorOptions, 'look' | 'portrait' | 'name' | 'disabled' | 'models'>): void;
  dispose(): void;
}

/** The hotbar drives it; whoever fills the slot owns the aim mode, the cast request and its error toasts. */
/** The question an ability asks before its aim: the numbers to pick from; a pick starts the aim. */
export interface AimChoose { options: number[]; pick(n: number): void }

export interface AimController {
  /** Begin aiming; an ability with nothing to aim casts at once. Starting while aiming switches the ability. */
  start(tokenId: Id, abilityId: Id): void;
  cancel(): void;
  /** Touch screens: cast at the target set by the last tap. */
  confirm(): void;
  /**
   * Null when not aiming. `hint`: one Russian line for the aim strip. `busy`: the cast request is on its way. `touch`:
   * a finger aimed last, and a finger confirms by a button.
   */
  state(): { token: Id; ability: Id; ready: boolean; hint: string; busy: boolean; touch?: boolean; choose?: AimChoose } | null;
  onChange(fn: () => void): () => void;
}

/**
 * Asked when a cast starts, before the aim. undefined: the ability asks nothing, aim at once. Otherwise a promise of null
 * (cancelled: no aim, no cast) or of the step that runs with the aim before the cast is sent; false from it sends no cast.
 */
export type CastPrelude = (token: Id, ability: Id) => Promise<((aim: AimData) => Promise<boolean>) | null> | undefined;

export interface TableSlots {
  /** What a file dropped beside every button is answered with: where such files go. */
  dropHint?: string;
  /** GM layer: files dropped on the scene at a point of the screen; true when they are taken (engine/gm/drop-menu.ts). */
  dropped?: (files: readonly File[], x: number, y: number) => boolean;
  /** GM layer: puts this file into the form of a new flat map; false: «Сцены» are busy with something else. */
  newMap?: (file: File) => boolean;
  /** GM layer: opens «Показать картинку» with this file in it. */
  showPicture?: (file: File) => void;
  /** The look editor inside the sheet's tab «Вид». */
  lookEditor?: (host: HTMLElement, o: LookEditorOptions) => LookEditorHandle;
  /** A preview object for the place mode instead of the flat ring: an object of the client's scene (3D: a THREE.Object3D). */
  placeGhost?: (look: Look) => { object: unknown; dispose(): void };
  /** Where a figurine put on a spot of the floor lands, by its look: the middle of its cells on a map with a grid. Absent: right there. */
  snapSpot?(look: Look | null, x: number, z: number): [number, number];
  /** Aiming and casting. */
  aim?: AimController;
  /** One line about range and area for the ability card. */
  describeTarget?: (a: AbilityView) => string;
  /** What an ability asks before its aim (the catalog of «Созидание», `engine/table/objects/traits/jjk/made.ts`); see CastPrelude. */
  castPrelude?: CastPrelude;
  /** GM layer: the chip beside the name in the bottom panel (for the GM: «скрыт» / «виден», which hides or shows the figurine). */
  vitalsChip?: (t: Target, char: CharView) => TemplateResult | typeof nothing;
  /** The menu of the spot of the scene at a point of the screen (map-menu.ts), asked by the figurine layer for a right click past every figurine; true when it opened. */
  mapMenu?: (x: number, y: number) => boolean;
  /** GM layer: more rows of a figurine's menu (right click on it), after «Открыть лист»; drawn anew with every `redraw`; `at`: where the menu stands, for a popover a row opens in its place. */
  figurineRows?: (tokenId: Id, menu: { at: Element; close(): void; redraw(): void }) => TemplateResult;
  /** GM layer: the heading of the menu when this figurine is one of several chosen: `figurineRows` are then of all of them and stand first, the one's own rows follow under its name. null: it is alone. */
  figurineMany?: (tokenId: Id) => string | null;
  /** Rows of a figurine's menu that are about it alone, also when it is one of several chosen. */
  figurineOwn?: (tokenId: Id, menu: { at: Element; close(): void; redraw(): void }) => TemplateResult;
  /** GM layer: what stands under a cast's line of the journal; `id`: the line (`JournalEntry.id`). */
  castLine?: (id: string) => TemplateResult;
  /** GM layer: what stands under a roll's line of the journal: the damage of an attack is dealt from there; `id`: the line. */
  rollLine?: (id: string) => TemplateResult | typeof nothing;
  /** GM layer: what waits on the label of a roll over the bottom panel till it is used or closed (`close`); null: the label only tells. */
  rollAct?: (e: RollEvent, close: () => void) => LabelAct | null;
  /** GM layer: the same for the cast at a line of the journal, on the label that tells of it; null: nothing to deal, or it is dealt. */
  castAct?: (id: string, close: () => void) => LabelAct | null;
  /** GM layer: the line of the cast whose damage or healing a roll is; null: of none. */
  castOfRoll?: (e: RollEvent) => string | null;
  /** GM layer: what stands under the line of a thing a player handed over. */
  giftLine?: (id: string) => TemplateResult | typeof nothing;
  /** GM layer: a block of a sheet tab in «Правка»: «Персонаж» under «Техники», «О себе» at its end. */
  sheetExtra?: (tab: SheetTab, t: Target, char: CharView) => TemplateResult | typeof nothing;
  /** GM layer: the choice among the uploaded pictures in a popover at `at`; `maps`: the maps of the scenes too. Absent: no server to ask. */
  choosePicture?: (at: Element, picked: (p: CampaignPicture) => void, maps?: boolean) => void;
  /** GM layer: a tab of the sheet only the GM has (the defects of «Созидание»); null: no such tab for this character. */
  sheetGmTab?: (t: Target, char: CharView) => { label: string; body: () => TemplateResult } | null;
}

export interface TableOptions {
  assetUrl?: (id: AssetId) => string;
  upload?: Table['upload'];
  lobby?: boolean;
  /** Abilities are cast from a phone too: the workshop, where an author tries them and nobody plays. */
  phoneCasts?: boolean;
  role: 'player' | 'gm';
  /** `about`: a newer one about the same takes the place of the last (engine/net/ui.ts). */
  toast(text: string, about?: string): void;
  /** The page's clock. */
  clock: ServerClock;
  /** The scene side: the view to a figurine, where figurines enter, the menu rows of this client. */
  stage: TableStage;
}

/** `C`: the host the page gave; the 3D layers read `Table<AppContext>`, the panels only `TableHost`. */
export interface Table<C extends TableHost = TableHost> {
  readonly assetUrl?: (id: AssetId) => string;
  readonly ctx: C;
  readonly stage: TableStage;
  readonly store: TableStore;
  readonly role: 'player' | 'gm';
  /** The owner's rule: no casting from a phone. True on the page that is out of it (TableOptions). */
  readonly phoneCasts?: boolean;
  readonly clock: ServerClock;
  /** clock.now(). */
  now(): number;
  /** `about`: a newer one about the same takes the place of the last (engine/net/ui.ts). */
  toast(text: string, about?: string): void;
  /** Camera to a figurine from the side it already looks from, showing its level. */
  focusToken(tokenId: Id): void;
  /** The figurine is seen: the view stays when it is already, and else moves just enough (TableStage.bring). */
  bringToken(tokenId: Id): void;
  /** No turns any more: the player has his zoom back (TableStage.rest). */
  restView(): void;
  openSheet(t: Target, o?: { tab?: SheetTabId; fresh?: boolean }): void;
  closeSheet(): void;
  openLobby(): void;
  /** Runs `then` once no words that came to nothing stand on the page to be copied. */
  whenRead(then: () => void): void;
  /** Put a character on the scene at the entry point, clear of other figurines, or right at `at`; selects it. A refusal is shown as a toast. */
  enterScene(charId: Id, at?: Vec3): Promise<({ ok: true; ids: Id[] }) | Fail>;
  /** Pre-check, scale a picture down to `maxSide` (default 1024; Infinity: its bytes as they are), get a ticket, POST /upload. */
  upload(file: Blob, kind: AssetKind, maxSide?: number): Promise<UploadResult>;
  /** This viewer's journal as the server sends it: rolls, casts, rounds, messages; for the GM also the service lines he asks for. */
  readonly journal: JournalFeed;
  /** The picture the GM shows, over the page; a line of the journal opens it again. */
  readonly picture: PictureView;
  /** The music and the noise of the place, as they stand on this page. */
  readonly sound: SoundPlayer;
  /** Every roll of this page goes through here: the tray «Кубики», the rows of the sheet, the cells of the bottom panel. */
  readonly rolls: TableRolls;
  /** The cells of the bottom panel as edits: put a quick action there (the picker, «на панель», ⊕), take it off, swap two. */
  readonly bar: TableBar;
  readonly slots: TableSlots;
  /** The buttons of the bottom panel; layers register tools, menu rows and dock buttons here. */
  readonly hudButtons: HudButtons;
  /**
   * «Кто видит» of the tools menu: whom each tool's marks or lines go to, as this page last chose. Tools that show
   * something to others register with `track` and say when they are turned on with `used`.
   */
  readonly whoSees: WhoSeesControl;
  /** The dock tab «Записи», the quick note and «Записать» on a figurine (the token layer's right click). */
  readonly records: RecordsTab;
  /** Re-render the HUD after a slot was filled. */
  refresh(): void;
}

/** A figurine this far from the spot it was asked for, metres, was put elsewhere by the server. */
const AWAY = 2;

/** Small persistent values; a browser that refuses storage (private mode, blocked site data) forgets them with the tab. */
function storage(area: () => Storage): StoreDeps['prefs'] {
  return {
    get(key) {
      try {
        return area().getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        if (value === null) area().removeItem(key);
        else area().setItem(key, value);
      } catch {
        // the choice lives as long as this page then
      }
    },
  };
}

/** The original name with the extension of what is really sent: the server keeps it as the asset's name. */
function sentName(file: Blob, ext: string): string {
  const name = file instanceof File ? file.name : '';
  return name ? `${name.replace(/\.[^./\\]*$/, '')}.${ext}` : '';
}

/** The one button of the reload layer has the keys at once; Tab stays on it (keepTabInModals). */
const takeFocus = (el?: Element): void => {
  if (el instanceof HTMLElement) queueMicrotask(() => el.isConnected && el.focus());
};

/** The reload layer: a page of another protocol (told by the snapshot or by a refused handshake) may not send anything to this server. */
function staleLayer(store: TableStore): Tpl {
  if (store.phase() !== 'stale') return nothing;
  return html`<div class="stale" data-modal role="alertdialog" aria-modal="true" aria-labelledby="stale-text">
    <div class="panel stale-card">
      <p id="stale-text">${t('Страница устарела: сервер работает на другой версии. Обновите её (Ctrl+F5), чтобы продолжить игру.')}</p>
      <button class="btn primary" type="button" ${ref(takeFocus)} @click=${() => location.reload()}>${t('Обновить страницу')}</button>
    </div>
  </div>`;
}

/** Works with a socket that is not connected yet: the store starts in phase 'connecting'. */
export function createTable<C extends TableHost>(ctx: C, transport: SessionSocket | Wire, o: TableOptions): Table<C> {
  const wire = 'request' in transport ? transport : socketWire(transport);
  let card: Unsaved | null = null;
  const unsaved = (): Unsaved => (card ??= mountUnsaved());
  // listens before the first snapshot, which carries the history
  const journal = createJournalFeed(wire, { gm: o.role === 'gm' });
  const core = createStore({
    wire,
    later: (fn, ms) => {
      const id = window.setTimeout(fn, ms);
      return () => window.clearTimeout(id);
    },
    now: () => o.clock.now(),
    prefs: storage(() => localStorage),
    tab: storage(() => sessionStorage),
    // one press on several targets is refused for each of them, and told once
    onReject: (_what, _id, res) => res.code === 'dealt' ? o.toast(DEALT, 'dealt') : o.toast(res.code === 'wall' ? t('На пути стена. Ведите фигурку в обход, через дверь') : res.code === 'paused' ? PAUSED
      // no «попробуйте ещё раз»: what was added may be there
      : res.code === 'timeout' ? t('Сервер не ответил, правка могла не сохраниться') : t`Не сохранено: ${errorText(res)}`),
    onLost: (texts, res) => unsaved().show(texts, res === 'gone' ? t('Персонажа, для которого вы его писали, больше нет.') : `${errorText(res).replace(/^./u, (c) => c.toLocaleUpperCase('ru'))}.`),
    onOther: (texts, short) => {
      if (card !== null || short || texts.length > 0) unsaved().leave(texts, short);
    },
    onResent: () => o.toast(t('Связь вернулась, изменения отправлены')),
    onBegun: () => o.toast(t('Ведущий начал стол заново: последние ходы и хиты с этого экрана отброшены')),
    // a notice reaches the screen one way only: the GM layer listens to the wire for it
    onNotice: () => {},
  });

  sendOnLeaving((last) => core.sendNow(last));

  // While the viewer's own request about ownership is out, the deltas it causes are no news to them
  let own = 0;
  const quietly = <T>(p: Promise<T>): Promise<T> => {
    own++;
    return p.finally(() => own--);
  };
  /** The socket carries the accepted name into the next handshake, so a reconnect keeps the identity. */
  const carryName = (name: string): void => {
    if ('request' in transport) return;
    const auth = transport.auth;
    if (typeof auth === 'object' && auth !== null) transport.auth = { ...auth, name };
  };
  // nothing to wait for without dice: the server would hold the roll back until its deadline
  if (!o.stage.throwsDice) wire.on('roll:throw', (ev: RollEvent) => void wire.request('roll:landed', { id: ev.id }));
  // The graphics probe measures the scene that is played: it waits for the first snapshot (figurines, objects)
  const releaseProbe = ctx.holdProbe?.();
  if (releaseProbe) {
    const off = core.on('phase', () => {
      if (core.phase() !== 'ready') return;
      off();
      releaseProbe();
    });
  }
  const store: TableStore = {
    ...core,
    claimChar: (id) => quietly(core.claimChar(id)),
    releaseChar: (id) => quietly(core.releaseChar(id)),
    createChar: (req) => quietly(core.createChar(req)),
    async rename(to, carry) {
      const res = await quietly(core.rename(to, carry));
      if (res.ok) carryName(res.name);
      return res;
    },
  };

  readCutLines(ctx.root, o.toast);

  const shell = ctx.ui.shell;
  const host = (cls: string, parent: HTMLElement): HTMLElement => {
    const el = document.createElement('div');
    el.className = cls;
    parent.appendChild(el);
    return el;
  };
  const partyHost = host('party', shell.party);
  const vitalsHost = host('vitals-host', shell.hud.vitals);
  const hotbarHost = host('hotbar-wrap', shell.hud.slots);
  // the first tab of the dock (DockTabDef.order)
  const sheetTab = shell.dock.addTab({ id: 'sheet', label: t('Лист'), order: 0 });
  const sheetHost = host('sheet', sheetTab.body);
  // the journal of this viewer as a chat (DockTabDef.order: after «Записи»)
  const journalTab = shell.dock.addTab({ id: JOURNAL_TAB, label: JOURNAL_LABEL, order: 20 });
  const recordsTab = shell.dock.addTab({ id: RECORDS_TAB, label: t('Записи'), order: 10 });
  const recordsHost = host('records', recordsTab.body);

  let sheet: ReturnType<typeof mountSheet> | null = null;
  let lobby: ReturnType<typeof mountLobby> | null = null;
  let hudButtons: HudButtons | null = null;
  let records: RecordsTab | null = null;
  const views: View[] = [];
  const whoSees = createWhoSees({ role: o.role, prefs: storage(() => localStorage), redraw: () => shell.pop.refresh() });

  function focusToken(tokenId: Id): void {
    const t = store.token(tokenId);
    if (!t) return;
    // a player's camera stays where the GM locked it
    o.stage.focus(t.p, o.role === 'gm');
  }

  function bringToken(tokenId: Id): void {
    const t = store.token(tokenId);
    if (!t) return;
    if (o.role === 'gm') return o.stage.bring(t.p, true);
    const c = store.charOf(tokenId);
    const back = c !== undefined && isMine(store.me(), c);
    const own = back ? undefined : ownFigurine(store);
    o.stage.bring(t.p, false, { back, ...(own ? { beside: own.p } : {}) });
  }

  /** Characters whose enter request is out: a double click would send a second one and toast its refusal. */
  const entering = new Map<Id, Promise<({ ok: true; ids: Id[] }) | Fail>>();

  function enterScene(charId: Id, at?: Vec3): Promise<({ ok: true; ids: Id[] }) | Fail> {
    const out = entering.get(charId);
    if (out) return out;
    const run = enterOnce(charId, at).finally(() => entering.delete(charId));
    entering.set(charId, run);
    return run;
  }

  async function enterOnce(charId: Id, there?: Vec3): Promise<({ ok: true; ids: Id[] }) | Fail> {
    const home = o.stage.spawn();
    const at: Vec3 = there ?? o.stage.ground(freeSpot(home, store.tokens().map((t) => t.p))) ?? home;
    const known = new Set(store.tokensOf(charId).map((t) => t.id));
    const res = await store.addTokens({ char: charId, at: [at] });
    if (!res.ok) {
      o.toast(t`Не получилось: ${errorText(res)}`);
      return res;
    }
    const id = res.ids[0];
    if (id !== undefined) {
      store.select(id);
      // the server names a figurine the player already sees instead of adding another
      const stands = store.token(id)?.p;
      const name = store.char(charId)?.name ?? '';
      // an entrance the GM marked takes everybody, wherever they asked to stand
      const moved = there !== undefined && stands !== undefined && Math.hypot(stands[0] - there[0], stands[2] - there[2]) > AWAY;
      if (!known.has(id)) o.toast(moved ? t`${name} выходит на сцену у входа, который отметил ведущий` : t`${name} выходит на сцену`);
    }
    return res;
  }

  async function upload(file: Blob, kind: AssetKind, maxSide = 1024): Promise<UploadResult> {
    const fail = (code: string): UploadResult => ({ ok: false, error: uploadErrorText(code) });
    if (!store.canUpload(kind)) return fail('policy');
    let data = file;
    let name = file instanceof File ? file.name : '';
    if (kind === 'image' && maxSide !== Infinity) {
      try {
        const ready = await prepareImage(file, maxSide);
        data = ready.blob;
        name = sentName(file, ready.ext);
      } catch {
        return fail('read');
      }
    }
    // a picture is judged by what is sent: a large photo becomes a small one before it goes
    if (data.size > LIMITS.upload[o.role][kind]) return fail('too-big');
    const res = await uploadAsset(wire, data, kind, name);
    return res.ok ? { ok: true, id: res.id } : fail(res.code);
  }

  const table: Table<C> = {
    ctx,
    stage: o.stage,
    store,
    role: o.role,
    phoneCasts: o.phoneCasts === true,
    clock: o.clock,
    now: () => o.clock.now(),
    toast: (text, about) => o.toast(text, about),
    focusToken,
    bringToken,
    restView: () => o.stage.rest?.(o.role === 'gm' ? undefined : ownFigurine(store)?.p),
    openSheet: (t, opt) => sheet?.open(t, opt),
    closeSheet: () => sheet?.close(),
    openLobby: () => lobby?.open(),
    whenRead: (then) => (card === null ? then() : card.whenRead(then)),
    enterScene,
    upload: o.upload ?? upload,
    assetUrl: o.assetUrl ?? assetUrl,
    journal,
    picture: mountShownPicture(wire, o.assetUrl ?? assetUrl, storage(() => sessionStorage)),
    sound: mountSound(ctx, wire, { now: () => o.clock.now() }),
    rolls: createRolls({ wire, store, journal, role: o.role, prefs: storage(() => localStorage), toast: o.toast }),
    bar: createBar({ store, grid: shell.grid, toast: (text) => o.toast(text) }),
    slots: {},
    get hudButtons() {
      if (!hudButtons) throw new Error('the bottom panel is not mounted yet');
      return hudButtons;
    },
    whoSees,
    get records() {
      if (!records) throw new Error('the records are not mounted yet');
      return records;
    },
    refresh() {
      for (const v of views) v.refresh();
      sheet?.refresh();
      records?.refresh();
      lobby?.refresh();
      hudButtons?.refresh();
    },
  };

  const buttons = mountHudButtons(shell.hud.buttons, table);
  hudButtons = buttons;
  // The ruler is a switch of the app; its row mirrors the switch however it changes (the key R, Escape, a second click)
  let rulerOn = ctx.state.ruler === true;
  ctx.onToggle((id, on) => {
    if (id !== RULER) return;
    rulerOn = on;
    buttons.refresh();
  });
  const rulerStrip = (): TemplateResult => html`<button type="button" class="sh-btn" @click=${() => ctx.input.press('Backspace')}>${t('Убрать точку')}</button>`;
  buttons.addTool({
    id: 'ruler', label: t('Линейка'), key: 'R', icon: 'ruler', active: () => rulerOn, toggle: () => ctx.setToggle(RULER, !rulerOn),
    // under a finger there is no Backspace and no Escape: a strip; the GM's page has its own (gm/touch.ts), a replay has not
    get options() {
      return typeof matchMedia === 'function' && matchMedia(FINGER).matches && (o.role === 'player' || o.lobby === false) ? rulerStrip : undefined;
    },
  });
  // «КТО ВИДИТ» at the foot of the tools menu: one choice for the ruler and the tools that register later (the mark)
  buttons.addToolsBlock({ id: 'who-sees', render: () => whoSees.block() });
  buttons.addMenuItem({ id: 'help', label: t('Управление'), order: 10, run: () => ctx.ui.openHelp() });
  const { settings, diagnose } = o.stage;
  if (settings) buttons.addMenuItem({ id: 'quality', label: t('Настройки'), order: 20, run: settings });
  buttons.addMenuItem({ id: 'volume', label: t('Громкость'), order: 22, run: () => openVolumes(shell.pop) });
  if (diagnose) buttons.addMenuItem({ id: 'diag', label: t('Диагностика'), order: 25, run: diagnose });
  buttons.addMenuItem({ id: 'source', label: VERSION ? t`Исходный код · ${VERSION}` : t('Исходный код'), order: 90, run: () => void window.open(SOURCE_URL, '_blank', 'noopener') });
  buttons.addDockButton({ tab: 'sheet', label: t('Лист'), key: 'C', icon: 'sheet', order: 10 });
  let news = '';
  buttons.addDockButton({ tab: JOURNAL_TAB, label: JOURNAL_LABEL, key: 'L', icon: 'chat', order: 30, badge: () => news });
  // «Кубики» stands first; the label of a landed roll over the bottom panel
  mountDiceTray(table);
  mountRollToasts(shell.hud.above, wire, o.stage.richRolls ?? (() => true), (ev) => othersCast(ev, store), o.lobby === false ? null : {
    rolls: table.rolls, store, journal, tab: storage(() => sessionStorage), act: (e, close) => table.slots.rollAct?.(e, close) ?? null,
    castAct: (id, close) => table.slots.castAct?.(id, close) ?? null, castOf: (e) => table.slots.castOfRoll?.(e) ?? null,
  });
  if (o.role === 'player') {
    mountRollAsk(table);
    attachGiven(table);
  }
  buttons.addDockButton({ tab: RECORDS_TAB, label: t('Записи'), key: 'J', icon: 'book', order: 20 });
  // the grips of the bottom panel: its rows and cells in a row
  mountPanelResize(shell.hud.root, shell.grid);
  // The clean scene: H hides the interface, H or this button brings it back
  const unclean = document.createElement('button');
  unclean.type = 'button';
  unclean.className = 'panel btn sh-unclean';
  unclean.textContent = t('Показать интерфейс (H)');
  unclean.addEventListener('click', () => shell.setClean(false));
  ctx.ui.hud.appendChild(unclean);
  // Below the GM's «скрыть объект» on the same key: with an object selected that one answers
  ctx.input.bindKey('KeyH', (k) => {
    if (k.repeat) return false;
    shell.setClean(!shell.clean());
    return true;
  }, -5);

  views.push(mountParty(partyHost, table));
  views.push(mountVitals(vitalsHost, table));
  views.push(mountHotbar(hotbarHost, table));
  // a replay and the workshop (no lobby) have nobody who writes: a replayed evening is no news, nor the reading of it
  views.push(mountJournal(journalTab.body, table, journalTab, o.lobby === false ? undefined : {
    above: shell.hud.above,
    prefs: storage(() => localStorage),
    tab: storage(() => sessionStorage),
    badge(text) {
      news = text;
      buttons.refresh();
    },
  }));
  sheet = mountSheet(sheetHost, table, sheetTab);
  records = mountRecords(recordsHost, table, recordsTab, storage(() => sessionStorage));
  mountQuickNote(table, records);
  guardDrops((wants) => o.toast(wants === null ? table.slots.dropHint ?? t('Файл, брошенный сюда, стол не берёт. Бросьте его на кнопку, которая просит файл')
    : t`Такой файл сюда не подходит. Подойдёт: ${kinds(wants)}`),
  () => o.toast(t('На эту кнопку берётся один файл, а не несколько. Ничего не принято')),
  (files, x, y) => table.slots.dropped?.(files, x, y) === true);
  store.on('me', () => {
    table.rolls.anew();
    // a formula begun, a menu open over what belongs to the player before
    shell.pop.close();
  });
  if (o.role === 'player' && o.lobby !== false) lobby = mountLobby(table, () => own > 0);
  // the views painted at once: place the bottom panel for what it holds now
  shell.relayout();

  const staleHost = document.createElement('div');
  document.body.appendChild(staleHost);
  keepTabInModals();
  views.push(mountView(staleHost, store, ['phase'], () => staleLayer(store)));

  if (o.role === 'player') watchOwnership(store, o.toast, () => own > 0);
  // for scripts and checks: what this page holds, to be compared with the server
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug')) Object.assign(window, { __table: table });
  return table;
}

/**
 * A player hears when the GM gives them a character or takes one away. Deltas only: a snapshot replaces what this
 * screen knew without telling a story, and the viewer's own claims, releases and renames are no news to them.
 */
function watchOwnership(store: TableStore, toast: (text: string, about?: string) => void, busy: () => boolean): void {
  const ownedNow = () => new Set(store.myChars().map((c) => c.id));
  let owned = ownedNow();
  const names = new Map(store.myChars().map((c) => [c.id, c.name]));
  store.on(['chars', 'phase'], (c) => {
    const next = ownedNow();
    if (c.topic === 'chars' && c.ids && store.phase() === 'ready' && !busy()) {
      for (const id of c.ids) {
        const char = store.char(id);
        // its open sheet says the same: the later word replaces the first (`about`)
        if (!char) {
          if (owned.has(id)) toast(t`Персонаж «${names.get(id) ?? ''}» удалён`, `gone ${id}`);
          continue;
        }
        if (next.has(id) && !owned.has(id)) toast(t`Персонаж «${char.name}» теперь ваш`);
        // the GM's hand-over and this player's rename on another screen look the same here: name the new owner only
        else if (!next.has(id) && owned.has(id)) {
          toast(char.owner ? t`Персонаж «${char.name}» теперь у игрока «${char.owner}»` : t`Персонаж «${char.name}» больше не ваш`);
        }
      }
    }
    owned = next;
    for (const c of store.myChars()) names.set(c.id, c.name);
  });
}
