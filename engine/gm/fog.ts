// The GM's block «Туман войны» in the console section «Настройки»: the campaign switch `fog` with its state
// (no geometry, cells building, figurines that see nothing), «Здесь темно» — when it is dark and how far a character sees
// then (shared/dark.ts), «Глазами» — the scene in the darkness of one character, as
// his player's page paints it (engine/scene-fog), with a mark where he looks from and, for whoever checks the sight of
// a scene, its cells as points — and «Сбросить туман» for that character or for everyone. The figurines and the things
// stay on the GM's screen whoever sees them.

import { html, nothing } from 'lit-html';
import * as THREE from 'three';
import { DARK_FEET } from '../../shared/dark.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { Darkness, Id } from '../../shared/model.ts';
import type { FogEyes, FogStatus } from '../../shared/protocol.ts';
import { attachSceneFog } from '../scene-fog/attach.ts';
import type { Table3D as Table } from '../table/stage3d.ts';
import { mountView } from '../table/ui/view.ts';
import type { View } from '../table/ui/view.ts';
import { metres as between, numberField } from './objects/card-gm.ts';
import { blindLine, darkLine, eyesPoints, fogLine, mainLine } from './fog-view.ts';
import { feetToMetres, metresToFeet, shownMetres } from '../../shared/units.ts';
import { decimal, t } from '../../shared/i18n.ts';

const DARK: ReadonlyArray<readonly [Darkness['when'], string]> = [['never', t('никогда')], ['night', t('ночью')], ['always', t('всегда')]];
/** Whole feet within LIMITS.darkRange. */
const feet = between(Math.ceil(metresToFeet(LIMITS.darkRange[0])), Math.floor(metresToFeet(LIMITS.darkRange[1])));

/** A page that opened less than this ago is taken to be making its sight geometry; the server waits as long (server/fog.ts), ms. */
const GEOMETRY_MS = 20_000;

export function mountFog(host: HTMLElement, table: Table): View {
  const { store, ctx } = table;
  const wire = store.wire;
  let status: FogStatus | null = null;
  let watching: Id | null = null;
  let dir: { cellsId: string; count: number; centres: Int32Array } = { cellsId: '', count: 0, centres: new Int32Array(0) };
  let asking: Promise<void> | null = null;
  let last: FogEyes | null = null;
  /** The cells as points: yellow seen now, grey explored. */
  let dots = false;
  attachSceneFog(table);
  const opened = performance.now();
  let later: ReturnType<typeof setTimeout> | null = null;
  /** Whether this page may still be making the geometry; the line is written anew when that time is over. */
  const fresh = (): boolean => {
    const left = opened + GEOMETRY_MS - performance.now();
    if (left > 0 && status?.on === true && !status.geometry) later ??= setTimeout(() => view.refresh(), left + 50);
    return left > 0;
  };

  const overlay = new THREE.Group();
  overlay.name = 'fog-eyes';
  overlay.renderOrder = 12;
  const material = (color: number, size: number) => new THREE.PointsMaterial({ color, size, sizeAttenuation: true, depthTest: true, transparent: true, opacity: 0.9 });
  const layers = { explored: material(0x8a8a8a, 0.14), visible: material(0xffd23f, 0.18), eyes: material(0xff3b30, 0.45) };
  const clear = () => {
    for (const c of [...overlay.children]) {
      (c as THREE.Points).geometry.dispose();
      overlay.remove(c);
    }
  };
  const points = (pos: Float32Array, m: THREE.PointsMaterial) => {
    if (pos.length === 0) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    overlay.add(new THREE.Points(g, m));
  };
  const draw = () => {
    clear();
    if (watching === null || last === null || last.char !== watching) {
      overlay.removeFromParent();
      ctx.redraw();
      return;
    }
    if (dots) {
      const p = eyesPoints(last, dir);
      points(p.explored, layers.explored);
      points(p.visible, layers.visible);
    }
    points(Float32Array.from(last.eyes.flatMap((e) => e.eye ?? [])), layers.eyes);
    if (overlay.parent === null) ctx.scene.add(overlay);
    ctx.redraw();
  };
  /** The server's cell directory for the table of `cellsId`, asked once per table. */
  const ensureDir = (cellsId: string): void => {
    if (!dots || cellsId === '' || cellsId === dir.cellsId || asking !== null) return;
    let got = false;
    asking = wire.request<{ cellsId: string; count: number; centres: ArrayBuffer | Uint8Array }>('fog:dir', {}, 30_000).then((r) => {
      if (r.ok) {
        got = true;
        const bytes = r.centres instanceof Uint8Array ? r.centres : new Uint8Array(r.centres);
        const copy = bytes.slice();
        dir = { cellsId: r.cellsId, count: r.count, centres: new Int32Array(copy.buffer, 0, copy.byteLength / 4) };
      }
    }).finally(() => {
      asking = null;
      draw();
      // a refused request waits for the next word of the server, else the two would talk without a pause
      if (got && last !== null && last.cellsId !== dir.cellsId) ensureDir(last.cellsId);
    });
  };

  const view = mountView(host, store, ['phase', 'campaign'], () => {
    const on = status?.on ?? store.campaign().fog === true;
    const ready = store.phase() === 'ready';
    const chars = status?.chars ?? [];
    const blind = blindLine(status);
    const main = mainLine(status);
    const known = last !== null && last.char === watching;
    const dark = store.campaign().dark;
    const range = dark?.range ?? feetToMetres(DARK_FEET);
    const darken = (d: Partial<Darkness>) => void wire.request('campaign:patch', { dark: { when: dark?.when ?? 'never', range, ...d } });
    return html`<div class="gm-item gm-fog"><div class="gm-item-t"><b>${t('Туман войны')}</b>
      <span class="sh-chip gm-fog-state">${on ? t('включён') : t('выключен')}</span>
      <button class="sh-chip gm-fog-flip" type="button" ?disabled=${!ready}
        title=${on ? t('Игроки снова увидят всех, кого вы не скрыли; разведанное останется в памяти') : t('Фигурки и вещи, которых не видит ни один персонаж игрока, исчезнут с его экрана')}
        @click=${() => void wire.request('campaign:patch', { fog: !on })}>${on ? t('выключить') : t('включить')}</button></div>
      <div class="gm-fog-line">${fogLine(status, fresh())}</div>
      ${main ? html`<div class="gm-fog-blind gm-fog-main">${main}</div>` : nothing}
      ${blind ? html`<div class="gm-fog-blind">${blind}</div>` : nothing}
      ${on ? html`<label class="gm-fog-eyes">${t('Здесь темно')}
        <select class="gm-select" data-field="dark" ?disabled=${!ready} @change=${(e: Event) => darken({ when: (e.target as HTMLSelectElement).value as Darkness['when'] })}>
          ${DARK.map(([when, label]) => html`<option value=${when} ?selected=${when === (dark?.when ?? 'never')}>${label}</option>`)}
        </select></label>
      ${dark === undefined || dark.when === 'never' ? nothing
        : numberField(t`Видно на, фт (${decimal(shownMetres(range))} м)`, metresToFeet(range), feet, (n) => darken({ range: feetToMetres(n) }), { off: !ready, name: 'dark-range' })}
      <div class="gm-fog-line">${darkLine(dark, status)}</div>
      <label class="gm-fog-eyes">${t('Глазами')}
        <select class="gm-select" ?disabled=${!ready} @change=${(e: Event) => void look(((e.target as HTMLSelectElement).value || null) as Id | null)}>
          <option value="" ?selected=${watching === null}>—</option>
          ${chars.map((c) => html`<option value=${c.id} ?selected=${watching === c.id}>${c.name}</option>`)}
          ${watching !== null && !chars.some((c) => c.id === watching) ? html`<option value=${watching} selected>${store.char(watching)?.name ?? watching}</option>` : nothing}
        </select></label>
      ${watching !== null && known ? html`<div class="gm-fog-legend">${t`Сцена как у игрока: тёмное не разведано, тусклое он видел раньше. Видит фигурок и вещей: ${last!.live.length}, следов: ${last!.ghosts.length}`}</div>
        <label class="gm-fog-eyes"><input type="checkbox" .checked=${dots} @change=${(e: Event) => showDots((e.target as HTMLInputElement).checked)}>${t('Клетки обзора точками')}</label>` : nothing}
      <div class="gm-fog-reset">
        <button class="sh-chip" type="button" ?disabled=${!ready || watching === null} @click=${() => void reset(watching)}>${t('Сбросить туман персонажа')}</button>
        <button class="sh-chip" type="button" ?disabled=${!ready} @click=${() => {
          if (confirm(t('Сбросить туман всех персонажей? Разведанное, встреченные и последние виденные будут забыты'))) void reset(null);
        }}>${t('Сбросить всем')}</button>
      </div>` : nothing}
    </div>`;
  });

  function showDots(on: boolean): void {
    dots = on;
    if (last !== null) ensureDir(last.cellsId);
    draw();
  }
  async function look(char: Id | null): Promise<void> {
    watching = char;
    last = null;
    draw();
    view.refresh();
    const r = await wire.request('fog:eyes', { char });
    if (!r.ok) table.toast(t('Не получилось посмотреть глазами персонажа'));
  }
  async function reset(char: Id | null): Promise<void> {
    const r = await wire.request('fog:reset', { char });
    if (!r.ok) table.toast(t('Туман не сброшен'));
  }

  wire.on('fog:status', (s: FogStatus) => {
    status = s;
    if (!s.on && watching !== null) {
      watching = null;
      last = null;
      draw();
    }
    view.refresh();
  });
  wire.on('fog:eyes', (e: FogEyes) => {
    if (e.char !== watching) return;
    last = e;
    ensureDir(e.cellsId);
    draw();
    view.refresh();
  });
  // a new connection watches nothing on the server: ask again
  wire.on('snapshot', () => {
    if (watching !== null) void wire.request('fog:eyes', { char: watching });
  });
  return view;
}
