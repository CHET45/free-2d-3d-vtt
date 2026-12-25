// engine/perf/diag.ts
// «Диагностика графики»: a self-contained measurement a player runs on a machine where the page is slow, and sends
// back as text. Opened from the menu «⋯» → «Диагностика» or by `?diag` in the address.
//
// Two phases. The player's: 12 s of whatever is slow (turning the camera, moving a figurine), frames recorded as they
// come. The page's own: the camera turns round the scene's first view, the same turn once per variant — as it is,
// without the interface, at half resolution, without the scenery, without figurines and objects, with flat
// materials, with an empty scene, with no 3D drawing at all — so the difference between two lines says what a frame
// is spent on. The frame-time governor is off during the page's phase and put back after it; the start probe of the
// graphics settings is paused for the whole measurement (`ctx.pauseProbe`), so no preset changes under it.
//
// The report (v2) says when the tab was hidden or the frames stopped during a phase (its numbers are then void), takes
// the display's refresh from frames the page did not draw or, where it draws every frame, from a short stretch with
// the 3D drawing held back, and says whether the browser draws without the video card (`ctx.device.software`).
//
// Per frame: the interval between two animation frames, the script time of every animation-frame callback, the time
// inside `renderer.render` on the main thread, inside the camera's update, the GPU's time for the render when the
// browser gives it (EXT_disjoint_timer_query_webgl2), draw calls and triangles. Long animation frames and slow input
// events come from the browser's own observers where it has them. While the panel is open the page's
// `requestAnimationFrame`, `renderer.render` and `rig.update` are wrapped; closing it puts them back.

import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import { addWords, t } from '../../shared/i18n.ts';
import { EN_DIAG } from './lang/en.ts';

// a piece of the bundle of its own, loaded when somebody opens the measurement (engine/app.ts), and its words with it
addWords(EN_DIAG);

const MANUAL_MS = 12_000;
const IDLE_MS = 1_200;
const SETTLE_MS = 450;
const VARIANT_MS = 2_400;
/** One turn of the camera in the page's phase. */
const TURN_MS = 4_000;
/** Intervals not counted at the start of a phase: they carry the switch itself. */
const SKIP = 2;
/** The stretch with the 3D drawing held back that tells the display's refresh where the page never idles. */
const REFRESH_MS = 900;
/** Frames without drawing it takes to trust the idle frames for the refresh. */
const MIN_IDLE = 20;

interface Sample { dt: number; js: number; render: number; cam: number; calls: number; tris: number; drawn: boolean }
interface Phase {
  name: string; from: number; to: number; samples: Sample[]; gpu: number[];
  /** Time the tab was hidden during the phase, ms; intervals of a second and longer (frames that stopped). */
  hidden: number; gaps: number[];
}
interface Loaf { at: number; ms: number; block: number; script: number; layout: number; top: string }
interface SlowEvent { at: number; name: string; ms: number; delay: number; work: number }

function stats(values: readonly number[]): { n: number; mean: number; med: number; p95: number; p99: number; max: number } | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, mean: s.reduce((a, b) => a + b, 0) / s.length, med: q(0.5), p95: q(0.95), p99: q(0.99), max: s[s.length - 1] };
}

const f1 = (v: number) => v.toFixed(1);
const row = (label: string, values: readonly number[]): string => {
  const s = stats(values);
  return s ? t`${label}: ср ${f1(s.mean)} мед ${f1(s.med)} p95 ${f1(s.p95)} p99 ${f1(s.p99)} макс ${f1(s.max)}` : t`${label}: нет данных`;
};

/** The lines of one phase; `period`: the display's refresh, ms. */
function phaseLines(p: Phase, period: number): string[] {
  const all = p.samples.slice(SKIP);
  const drawn = all.filter((s) => s.drawn);
  const dts = drawn.map((s) => s.dt);
  const st = stats(dts);
  const out = [t`[${p.name}] кадров ${all.length}, с отрисовкой ${drawn.length}, ${Math.round(p.to - p.from)} мс`];
  if (p.hidden > 0) out.push(t`  ВКЛАДКА БЫЛА СКРЫТА ${Math.round(p.hidden)} мс: замер недействителен`);
  if (p.gaps.length) out.push(t`  КАДРЫ ОСТАНАВЛИВАЛИСЬ: ${p.gaps.length} раз по секунде и дольше, всего ${Math.round(p.gaps.reduce((a, b) => a + b, 0))} мс`);
  if (!all.length) out.push(t('  КАДРОВ НЕ БЫЛО: вкладка скрыта или свёрнута, или браузер остановил кадры; замер недействителен'));
  if (!st) return out;
  const late = dts.filter((d) => d > period * 1.5).length;
  const veryLate = dts.filter((d) => d > period * 4).length;
  out.push(t`  ${row(t('кадр мс'), dts)} | ≈${f1(1000 / st.mean)} к/с | дольше 1.5 обновл.: ${Math.round((100 * late) / dts.length)}% | дольше 4: ${veryLate}`);
  out.push(`  ${row(t('скрипт мс'), drawn.map((s) => s.js))}`);
  out.push(`  ${row(t('render() мс'), drawn.map((s) => s.render))} | ${row(t('камера мс'), drawn.map((s) => s.cam))}`);
  out.push(`  ${p.gpu.length ? row(t('GPU мс'), p.gpu) : t('GPU мс: браузер не даёт')}`);
  const calls = stats(drawn.map((s) => s.calls));
  const tris = stats(drawn.map((s) => s.tris));
  if (calls && tris) out.push(t`  вызовы мед ${calls.med} макс ${calls.max} | треугольники мед ${tris.med} макс ${tris.max}`);
  return out;
}

const SOFTWARE = /swiftshader|llvmpipe|basic render|software|warp|softpipe/i;

/** What the page runs on: the browser, the screen, the GL context, the settings. */
function deviceLines(ctx: AppContext): string[] {
  const { renderer } = ctx;
  const gl = renderer.getContext();
  const out: string[] = [];
  const nav = navigator as Navigator & { deviceMemory?: number };
  out.push(t`время: ${new Date().toISOString()} | адрес: ${location.pathname}`);
  out.push(t`браузер: ${navigator.userAgent}`);
  out.push(t`ядер: ${navigator.hardwareConcurrency ?? '?'} | память: ${nav.deviceMemory ?? '?'} ГБ | экран: ${screen.width}×${screen.height} | окно: ${innerWidth}×${innerHeight} | dpr: ${devicePixelRatio}`);
  let gpu = '?';
  let vendor = '?';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    vendor = String(gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR));
  } catch {
    // a browser that hides them
  }
  out.push(t`видеокарта: ${gpu}`);
  out.push(t`поставщик: ${vendor} | ${String(gl.getParameter(gl.VERSION))}`);
  let caveat = '?';
  try {
    const probe = document.createElement('canvas');
    const got = probe.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) ?? probe.getContext('webgl', { failIfMajorPerformanceCaveat: true });
    caveat = got ? t('нет') : t('ДА');
    (got as WebGLRenderingContext | null)?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // unknown
  }
  out.push(t`программный рендер по имени: ${SOFTWARE.test(gpu) ? t('ДА') : t('нет')} | браузер предупреждает о медленной графике: ${caveat}`);
  const attrs = gl.getContextAttributes();
  const canvas = renderer.domElement;
  out.push(t`канвас: ${canvas.width}×${canvas.height} (на экране ${canvas.clientWidth}×${canvas.clientHeight}) | pixelRatio ${renderer.getPixelRatio()} | сглаживание: ${attrs?.antialias ? t`да, ${String(gl.getParameter(gl.SAMPLES))} выборок` : t('нет')} | powerPreference: ${attrs?.powerPreference ?? '?'}`);
  const q = ctx.quality;
  out.push(t`настройки: ${JSON.stringify(q.info())} | в силе ${JSON.stringify(q.get())}`);
  out.push(t`выбор: ${JSON.stringify(q.chosen())} | снижено: ${JSON.stringify(q.lowered() ?? null)} | автоснижение: ${q.governor() ? t('вкл') : t('выкл')}`);
  out.push(t`устройство: ${JSON.stringify(ctx.device)} | вкладка: ${document.visibilityState}${document.hasFocus() ? t(', в фокусе') : t(', не в фокусе')}`);
  out.push(t`без видеокарты (ctx.device.software): ${ctx.device.software ? t('ДА') : t('нет')}`);
  let meshes = 0;
  let tris = 0;
  const materials = new Set<THREE.Material>();
  ctx.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    meshes++;
    const g = m.geometry;
    const n = g.index ? g.index.count : g.attributes.position?.count ?? 0;
    tris += Math.floor(n / 3) * ((m as unknown as THREE.InstancedMesh).isInstancedMesh ? (m as unknown as THREE.InstancedMesh).count : 1);
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) if (mat) materials.add(mat);
  });
  const mem = renderer.info.memory;
  out.push(t`сцена: «${ctx.def.title}» | мешей ${meshes} | треугольников ${tris} | материалов ${materials.size} | программ ${renderer.info.programs?.length ?? '?'} | текстур ${mem.textures} | геометрий ${mem.geometries}`);
  let nodes = 0;
  let glass = 0;
  for (const el of document.querySelectorAll('body *')) {
    nodes++;
    const cs = getComputedStyle(el);
    const bf = cs.backdropFilter;
    if (bf && bf !== 'none' && cs.display !== 'none') glass++;
  }
  out.push(t`страница: узлов ${nodes} | с размытием фона ${glass} | канвасов ${document.querySelectorAll('canvas').length}`);
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  if (heap) out.push(t`куча JS: ${Math.round(heap.usedJSHeapSize / 1048576)} МБ`);
  return out;
}

const CSS = `
.dg{position:fixed;top:12px;right:12px;z-index:100000;width:min(420px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;
background:#15171c;color:#e8e8ea;border:1px solid #3a3f4b;border-radius:10px;padding:12px 14px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.5)}
.dg h3{margin:0 0 6px;font-size:14px}.dg p{margin:0 0 8px}.dg .dg-row{display:flex;gap:8px;flex-wrap:wrap}
.dg button{font:inherit;color:inherit;background:#2a2f3a;border:1px solid #4a5060;border-radius:6px;padding:5px 10px;cursor:pointer}
.dg button:disabled{opacity:.5;cursor:default}.dg .dg-go{background:#3d5afe;border-color:#3d5afe}
.dg textarea{width:100%;height:220px;box-sizing:border-box;margin:8px 0;background:#0d0e11;color:#cfd3da;border:1px solid #3a3f4b;border-radius:6px;font:11px/1.35 ui-monospace,Consolas,monospace;white-space:pre}
.dg .dg-status{color:#ffd479;min-height:1.4em}
`;

let open: (() => void) | null = null;

/** Opens the panel; a second call while it is open does nothing. */
export function openDiag(ctx: AppContext): void {
  if (open) return;
  const { renderer, rig, scene } = ctx;
  const gl = renderer.getContext();
  const now = () => performance.now();

  // ── The taps ──────────────────────────────────────────────────────────────
  const acc = { js: 0, render: 0, cam: 0, calls: 0, tris: 0, drawn: false };
  let phase: Phase | null = null;
  let skipRender = false;
  let onFrame: ((t: number) => void) | null = null;

  const pageRaf = window.requestAnimationFrame;
  const nativeRaf = pageRaf.bind(window);
  const wrappedRaf = (cb: FrameRequestCallback): number =>
    nativeRaf((t) => {
      const s = now();
      try {
        cb(t);
      } finally {
        acc.js += now() - s;
      }
    });
  window.requestAnimationFrame = wrappedRaf;

  const timer = gl instanceof WebGL2RenderingContext ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
  const gl2 = gl as WebGL2RenderingContext;
  const pending: Array<{ q: WebGLQuery; into: Phase | null }> = [];
  let inRender = false;

  const realRender = renderer.render;
  renderer.render = function (s: THREE.Object3D, c: THREE.Camera): void {
    if (inRender) {
      realRender.call(renderer, s, c);
      return;
    }
    if (skipRender) {
      acc.drawn = true;
      return;
    }
    inRender = true;
    const q = timer && pending.length < 60 ? gl2.createQuery() : null;
    const t0 = now();
    if (q && timer) gl2.beginQuery(timer.TIME_ELAPSED_EXT, q);
    try {
      realRender.call(renderer, s, c);
    } finally {
      if (q && timer) {
        gl2.endQuery(timer.TIME_ELAPSED_EXT);
        pending.push({ q, into: phase });
      }
      inRender = false;
      acc.render += now() - t0;
      acc.calls += renderer.info.render.calls;
      acc.tris += renderer.info.render.triangles;
      acc.drawn = true;
    }
  } as typeof renderer.render;

  const realUpdate = rig.update;
  rig.update = ((dt: number) => {
    const t0 = now();
    try {
      return realUpdate.call(rig, dt);
    } finally {
      acc.cam += now() - t0;
    }
  }) as typeof rig.update;

  let prev: number | null = null;
  let alive = true;
  const idle: number[] = [];
  const tick = (t: number) => {
    if (!alive) return;
    nativeRaf(tick);
    if (timer) {
      while (pending.length && gl2.getQueryParameter(pending[0].q, gl2.QUERY_RESULT_AVAILABLE)) {
        const { q, into } = pending.shift()!;
        const disjoint = gl2.getParameter(timer.GPU_DISJOINT_EXT);
        if (!disjoint && into) into.gpu.push(Number(gl2.getQueryParameter(q, gl2.QUERY_RESULT)) / 1e6);
        gl2.deleteQuery(q);
      }
    }
    if (prev !== null) {
      const dt = t - prev;
      if (phase && dt < 1000) phase.samples.push({ dt, ...acc });
      else if (phase) phase.gaps.push(dt);
      if (!acc.drawn && dt < 100) {
        idle.push(dt);
        if (idle.length > 240) idle.shift();
      }
    }
    prev = t;
    acc.js = acc.render = acc.cam = acc.calls = acc.tris = 0;
    acc.drawn = false;
    onFrame?.(t);
  };
  nativeRaf(tick);

  const loafs: Loaf[] = [];
  const events: SlowEvent[] = [];
  const observers: PerformanceObserver[] = [];
  const observe = (type: string, opts: Record<string, unknown>, take: (e: PerformanceEntry) => void) => {
    try {
      const o = new PerformanceObserver((list) => list.getEntries().forEach(take));
      o.observe({ type, ...opts } as PerformanceObserverInit);
      observers.push(o);
    } catch {
      // the browser has no such entries
    }
  };
  observe('long-animation-frame', {}, (entry) => {
    const e = entry as PerformanceEntry & {
      blockingDuration?: number; styleAndLayoutStart?: number;
      scripts?: Array<{ duration: number; invoker?: string; sourceFunctionName?: string; sourceURL?: string; forcedStyleAndLayoutDuration?: number }>;
    };
    const scripts = e.scripts ?? [];
    const top = [...scripts].sort((a, b) => b.duration - a.duration)[0];
    loafs.push({
      at: e.startTime, ms: e.duration, block: e.blockingDuration ?? 0,
      script: scripts.reduce((a, s) => a + s.duration, 0),
      layout: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
      top: top ? t`${top.invoker ?? '?'} ${top.sourceFunctionName ?? ''} ${(top.sourceURL ?? '').split('/').pop() ?? ''} ${Math.round(top.duration)}мс (принуд. раскладка ${Math.round(top.forcedStyleAndLayoutDuration ?? 0)})` : '-',
    });
  });
  observe('event', { durationThreshold: 32 }, (entry) => {
    const e = entry as PerformanceEntry & { processingStart: number; processingEnd: number };
    if (!/^(pointer(down|up|move)|wheel|key)/.test(e.name)) return;
    events.push({ at: e.startTime, name: e.name, ms: e.duration, delay: e.processingStart - e.startTime, work: e.processingEnd - e.processingStart });
  });

  const notes: string[] = [];
  const t00 = now();
  const offChange = ctx.quality.onChange((s) => notes.push(t`+${Math.round(now() - t00)} мс настройки в силе: ${JSON.stringify(s)}`));

  // the tab hidden: the time is charged to the phase it fell in, and noted
  let hiddenAt: number | null = document.visibilityState === 'hidden' ? now() : null;
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt ??= now();
      notes.push(t`+${Math.round(now() - t00)} мс вкладка скрыта`);
      return;
    }
    if (hiddenAt !== null && phase) phase.hidden += now() - Math.max(hiddenAt, phase.from);
    hiddenAt = null;
    notes.push(t`+${Math.round(now() - t00)} мс вкладка снова видна`);
  };
  document.addEventListener('visibilitychange', onVisibility);

  // ── The panel ─────────────────────────────────────────────────────────────
  const style = document.createElement('style');
  style.textContent = CSS;
  const panel = document.createElement('div');
  panel.className = 'dg';
  panel.innerHTML = `<h3>${t('Диагностика графики')}</h3>
<p>${t('1. Нажмите «Начать» и 12 секунд делайте то, что тормозит: крутите камеру, двигайте фигурку.')}<br>
${t('2. Потом страница сама покрутит камеру около 25 секунд: не трогайте мышь и не уходите с вкладки.')}<br>
${t('3. Нажмите «Скопировать» и пришлите текст.')}</p>
<div class="dg-status" role="status"></div>
<textarea readonly hidden></textarea>
<div class="dg-row"><button type="button" class="dg-go">${t('Начать')}</button><button type="button" class="dg-copy" hidden>${t('Скопировать')}</button><button type="button" class="dg-close">${t('Закрыть')}</button></div>`;
  document.head.appendChild(style);
  document.body.appendChild(panel);
  const status = panel.querySelector('.dg-status') as HTMLElement;
  const text = panel.querySelector('textarea') as HTMLTextAreaElement;
  const go = panel.querySelector('.dg-go') as HTMLButtonElement;
  const copy = panel.querySelector('.dg-copy') as HTMLButtonElement;
  const closeBtn = panel.querySelector('.dg-close') as HTMLButtonElement;

  let undo: Array<() => void> = [];
  const restore = () => {
    for (const u of undo.reverse()) {
      try {
        u();
      } catch (err) {
        console.error(err);
      }
    }
    undo = [];
  };
  const close = () => {
    alive = false;
    onFrame = null;
    restore();
    offChange();
    document.removeEventListener('visibilitychange', onVisibility);
    observers.forEach((o) => o.disconnect());
    for (const p of pending) gl2.deleteQuery(p.q);
    renderer.render = realRender;
    rig.update = realUpdate;
    if (window.requestAnimationFrame === wrappedRaf) window.requestAnimationFrame = pageRaf;
    panel.remove();
    style.remove();
    open = null;
    ctx.markDirty();
  };
  open = close;
  closeBtn.addEventListener('click', close);
  copy.addEventListener('click', () => {
    const done = () => (status.textContent = t('Скопировано. Пришлите этот текст.'));
    const byHand = () => {
      text.select();
      document.execCommand('copy');
      done();
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text.value).then(done, byHand);
    else byHand();
  });

  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const record = async (name: string, ms: number): Promise<Phase> => {
    const p: Phase = { name, from: now(), to: 0, samples: [], gpu: [], hidden: 0, gaps: [] };
    phase = p;
    await sleep(ms);
    p.to = now();
    // still hidden at its end: the rest of it was
    if (hiddenAt !== null) p.hidden += p.to - Math.max(hiddenAt, p.from);
    phase = null;
    return p;
  };

  // ── The variants of the page's own phase ──────────────────────────────────
  const canvas = renderer.domElement;
  const hideInterface = () => {
    const hide = (el: Element) => {
      if (!(el instanceof HTMLElement) || el === canvas || el === panel) return;
      if (el.contains(canvas)) {
        for (const c of el.children) hide(c);
        return;
      }
      const was = el.style.visibility;
      el.style.visibility = 'hidden';
      undo.push(() => (el.style.visibility = was));
    };
    for (const c of document.body.children) hide(c);
  };
  const hideObjects = (pick: (o: THREE.Object3D) => boolean) => {
    for (const o of scene.children) {
      if (!o.visible || !pick(o)) continue;
      o.visible = false;
      undo.push(() => (o.visible = true));
    }
  };
  const isLight = (o: THREE.Object3D) => (o as THREE.Light).isLight === true;
  const variants: Array<{ name: string; apply(): void }> = [
    { name: t('как есть'), apply() {} },
    { name: t('без интерфейса'), apply: hideInterface },
    {
      name: t('разрешение ÷2'),
      apply() {
        const pr = renderer.getPixelRatio();
        renderer.setPixelRatio(pr * 0.5);
        undo.push(() => renderer.setPixelRatio(pr));
      },
    },
    { name: t('без окружения (scenery)'), apply: () => hideObjects((o) => o === ctx.built.scenery) },
    { name: t('без фигурок и предметов'), apply: () => hideObjects((o) => o.name === 'tokens' || o.name === 'objects') },
    {
      name: t('плоские материалы'),
      apply() {
        const flat = new THREE.MeshBasicMaterial({ color: 0x8a8f96 });
        scene.overrideMaterial = flat;
        undo.push(() => {
          scene.overrideMaterial = null;
          flat.dispose();
        });
      },
    },
    { name: t('пустая сцена'), apply: () => hideObjects((o) => !isLight(o)) },
    {
      name: t('без 3D-отрисовки'),
      apply() {
        skipRender = true;
        undo.push(() => (skipRender = false));
      },
    },
  ];

  const run = async () => {
    go.disabled = true;
    closeBtn.disabled = true;
    const lines: string[] = ['=== dnd3d diag v2 ===', ...deviceLines(ctx)];
    const phases: Phase[] = [];
    let auto = '';
    let refresh: Phase | null = null;
    // the start probe changes no preset under the measurement (it starts again after it, where it was running)
    const probing = ctx.probing();
    const resumeProbe = ctx.pauseProbe();
    lines.push(t`проба качества при старте: ${probing ? t('шла, остановлена на время замера') : t('не шла')}`);
    try {
      // 1: the player's own actions
      const until = now() + MANUAL_MS;
      const count = window.setInterval(() => (status.textContent = t`Запись: делайте то, что тормозит… ${Math.max(0, Math.ceil((until - now()) / 1000))} с`), 250);
      const manual = await record(t('вручную'), MANUAL_MS);
      window.clearInterval(count);
      phases.push(manual);

      // 2: the page's own turn of the camera, once per variant
      status.textContent = t('Теперь страница крутит камеру сама: не трогайте мышь…');
      const governed = ctx.quality.governor();
      if (governed) ctx.quality.setGovernor(false);
      const home = { position: rig.camera.position.clone(), target: rig.controls.target.clone() };
      const first = ctx.def.views[0];
      const target = new THREE.Vector3(...first.target);
      const offset = new THREE.Vector3(...first.position).sub(target);
      try {
        rig.flyTo({ position: target.clone().add(offset), target: target.clone() }, true, true);
        ctx.redraw();
        await sleep(300);
        auto = t`авто-замеры при настройках: ${JSON.stringify(ctx.quality.get())} | pixelRatio ${renderer.getPixelRatio()} | канвас ${canvas.width}×${canvas.height}`;
        idle.length = 0;
        phases.push(await record(t('покой'), IDLE_MS));
        // the display's refresh where the page draws every frame: animation frames with the 3D drawing held back
        skipRender = true;
        try {
          refresh = await record(t('обновление экрана'), REFRESH_MS);
        } finally {
          skipRender = false;
        }
        const t0 = now();
        const axis = new THREE.Vector3(0, 1, 0);
        onFrame = () => {
          const angle = ((now() - t0) / TURN_MS) * Math.PI * 2;
          rig.flyTo({ position: target.clone().add(offset.clone().applyAxisAngle(axis, angle)), target: target.clone() }, true, true);
          ctx.redraw();
        };
        for (let i = 0; i < variants.length; i++) {
          const v = variants[i];
          status.textContent = t`Замер ${i + 1} из ${variants.length}: ${v.name}…`;
          v.apply();
          ctx.markDirty();
          await sleep(SETTLE_MS);
          phases.push(await record(t`авто: ${v.name}`, VARIANT_MS));
          restore();
          ctx.markDirty();
        }
      } finally {
        onFrame = null;
        restore();
        rig.flyTo(home, true, true);
        if (governed) ctx.quality.setGovernor(true);
        ctx.markDirty();
      }
    } catch (err) {
      lines.push(t`ОШИБКА: ${err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err)}`);
    } finally {
      resumeProbe();
    }
    const idleStats = idle.length >= MIN_IDLE ? stats(idle) : null;
    const held = refresh && !refresh.hidden ? stats(refresh.samples.slice(SKIP).map((x) => x.dt)) : null;
    const period = idleStats?.med ?? held?.med ?? 1000 / 60;
    lines.push(t`обновление экрана: ${idleStats
      ? t`${f1(period)} мс (≈${Math.round(1000 / period)} Гц), по ${idleStats.n} кадрам без отрисовки`
      : held
        ? t`${f1(period)} мс (≈${Math.round(1000 / period)} Гц), по ${held.n} кадрам с остановленной 3D-отрисовкой (страница рисовала каждый кадр)`
        : t('не измерено, принято 60 Гц')}`);
    if (auto) lines.push(auto);
    lines.push('');
    for (const p of phases) lines.push(...phaseLines(p, period));
    lines.push('');
    const manual = phases[0];
    const inManual = (at: number) => manual !== undefined && at >= manual.from && at <= manual.to;
    const when = (at: number) => (manual === undefined || at < manual.from ? t('до записи') : inManual(at) ? t('вручную') : t('авто'));
    lines.push(t`долгие кадры (браузер, >50 мс): всего ${loafs.length}, вручную ${loafs.filter((l) => inManual(l.at)).length}`);
    for (const l of [...loafs].sort((a, b) => b.ms - a.ms).slice(0, 8)) {
      lines.push(t`  ${when(l.at)} ${Math.round(l.ms)} мс: блок ${Math.round(l.block)}, скрипт ${Math.round(l.script)}, стиль+раскладка ${Math.round(l.layout)} | ${l.top}`);
    }
    lines.push(t`медленные события ввода (>32 мс): ${events.length}`);
    for (const e of [...events].sort((a, b) => b.ms - a.ms).slice(0, 6)) {
      lines.push(t`  ${when(e.at)} ${e.name} ${Math.round(e.ms)} мс: ожидание ${Math.round(e.delay)}, обработчик ${Math.round(e.work)}`);
    }
    if (notes.length) lines.push(t('смены настроек:'), ...notes.map((n) => `  ${n}`));
    const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    if (heap) lines.push(t`куча JS в конце: ${Math.round(heap.usedJSHeapSize / 1048576)} МБ`);
    lines.push(t('=== конец ==='));
    const report = lines.join('\n');
    console.log(report);
    text.value = report;
    text.hidden = false;
    copy.hidden = false;
    go.textContent = t('Ещё раз');
    go.disabled = false;
    closeBtn.disabled = false;
    status.textContent = t('Готово. Нажмите «Скопировать» и пришлите текст.');
  };
  go.addEventListener('click', () => void run());
}
