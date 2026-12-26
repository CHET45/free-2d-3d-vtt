// engine/loading/markup.ts
// The loading screen's markup and styles as plain strings: the build puts them into every page's HTML
// (tools/boot-loader.mjs), so the screen shows on the first paint, before the scripts arrive; screen.ts makes the
// same markup when a page lacks it. Every motion is a CSS animation of transform or opacity, which the browser runs
// off the main thread: it keeps moving while the scene is built and the models are parsed.

export const BOOT_ID = 'boot-loader';

const SPARKS = 14;

const DIE = `<svg viewBox="0 0 100 100" aria-hidden="true">
<polygon class="bl-face" points="50,3 91,27 91,73 50,97 9,73 9,27"/>
<polygon class="bl-mid" points="50,25 78,70 22,70"/>
<path class="bl-edge" d="M50 25 9 27M50 25 91 27M50 25 50 3M22 70 9 27M22 70 9 73M22 70 50 97M78 70 91 27M78 70 91 73M78 70 50 97"/>
<text class="bl-num" x="50" y="60">20</text>
</svg>`;

/**
 * A fixed line in both languages: it shows before the scripts and the dictionary arrive, so the styles below choose by
 * the language of the page (`<html lang>`, which the server writes and shared/i18n.ts keeps).
 */
const both = (ru: string, en: string): string => `<span class="bl-ru">${ru}</span><span class="bl-en">${en}</span>`;
const TITLE = both('Мир загружается', 'The world is loading'); // lang: as is
const FIRST = both('Строим сцену', 'Building the scene'); // lang: as is
const JOKE = both('Протираем кубики', 'Polishing the dice'); // lang: as is
const ROLL = both('Нажмите на кубик — бросок на удачу', 'Press the die and roll for luck'); // lang: as is

export const BOOT_HTML = `<div id="${BOOT_ID}" class="bl" role="status" aria-live="polite">
<div class="bl-glow"></div>
<div class="bl-sparks">${'<i></i>'.repeat(SPARKS)}</div>
<div class="bl-stage">
<div class="bl-ring bl-ring-a"></div><div class="bl-ring bl-ring-b"></div><div class="bl-ring bl-ring-c"></div>
<button class="bl-die" type="button"><span class="bl-spin">${DIE}</span></button>
</div>
<div class="bl-title">${TITLE}</div>
<div class="bl-bar"><i></i></div>
<div class="bl-line"><span class="bl-status">${FIRST}</span><span class="bl-pct">0 %</span></div>
<div class="bl-fun">${JOKE}</div>
<div class="bl-roll">${ROLL}</div>
</div>`;

const sparkRules = Array.from({ length: SPARKS }, (_, i) => {
  // spread over the width, each its own speed and start; fixed numbers, so every page looks the same
  const x = ((i * 37) % 100) - 50;
  const d = 3.2 + ((i * 7) % 5) * 0.55;
  const delay = -((i * 0.61) % d);
  const size = 3 + (i % 3);
  return `.bl-sparks i:nth-child(${i + 1}){left:calc(50% + ${x * 0.8}vw);width:${size}px;height:${size}px;animation-duration:${d.toFixed(2)}s;animation-delay:${delay.toFixed(2)}s}`;
}).join('');

export const BOOT_CSS = `
#${BOOT_ID}{position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;
background:radial-gradient(ellipse at 50% 42%,#2a2140 0%,#18151f 55%,#100f14 100%);color:#ece6f6;
font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Noto Sans',sans-serif;overflow:hidden;user-select:none;
transition:opacity .7s ease}
html:lang(en) .bl-ru,html:not(:lang(en)) .bl-en{display:none}
#${BOOT_ID}.bl-out{opacity:0;pointer-events:none}
#${BOOT_ID}.bl-veil{z-index:2100;animation:bl-veil .35s ease-out}
.bl-glow{position:absolute;left:50%;top:42%;width:520px;height:520px;margin:-260px 0 0 -260px;border-radius:50%;
background:radial-gradient(circle,rgba(124,92,255,.32) 0%,rgba(124,92,255,.08) 45%,transparent 70%);
animation:bl-breathe 3.6s ease-in-out infinite;will-change:transform,opacity}
.bl-sparks{position:absolute;inset:0;pointer-events:none}
.bl-sparks i{position:absolute;bottom:-10px;border-radius:50%;background:#a58bff;box-shadow:0 0 8px 2px rgba(150,120,255,.7);
opacity:0;animation-name:bl-rise;animation-timing-function:linear;animation-iteration-count:infinite;will-change:transform,opacity}
.bl-sparks i:nth-child(3n){background:#7ec8ff;box-shadow:0 0 8px 2px rgba(110,190,255,.7)}
.bl-sparks i:nth-child(4n){background:#ff9a7a;box-shadow:0 0 8px 2px rgba(255,140,110,.6)}
${sparkRules}
.bl-stage{position:relative;width:190px;height:190px;display:grid;place-items:center;margin-bottom:6px}
.bl-ring{position:absolute;inset:0;border-radius:50%;border:2px dashed rgba(150,120,255,.55);will-change:transform}
.bl-ring-a{animation:bl-turn 9s linear infinite}
.bl-ring-b{inset:16px;border:2px dotted rgba(110,190,255,.55);animation:bl-turn 6s linear infinite reverse}
.bl-ring-c{inset:-14px;border:1px solid rgba(200,100,74,.35);border-left-color:transparent;border-right-color:transparent;animation:bl-turn 4s linear infinite}
.bl-die{position:relative;width:118px;height:118px;padding:0;border:0;background:none;cursor:pointer;border-radius:50%;
animation:bl-float 3.2s ease-in-out infinite;will-change:transform;-webkit-tap-highlight-color:transparent}
.bl-die:focus-visible{outline:2px solid #a58bff;outline-offset:6px}
.bl-spin{display:block;width:100%;height:100%;animation:bl-sway 5s ease-in-out infinite;will-change:transform;
filter:drop-shadow(0 0 10px rgba(140,110,255,.75))}
.bl-die.bl-rolling .bl-spin{animation:bl-roll .9s cubic-bezier(.2,.7,.3,1) 1}
.bl-die svg{width:100%;height:100%;overflow:visible}
.bl-face{fill:#2b2245;stroke:#b9a4ff;stroke-width:2.5;stroke-linejoin:round}
.bl-mid{fill:#3a2d63;stroke:#d8ccff;stroke-width:2;stroke-linejoin:round}
.bl-edge{fill:none;stroke:#8f7bd6;stroke-width:1.6}
.bl-num{fill:#fff;font:700 21px Georgia,'Times New Roman',serif;text-anchor:middle}
.bl-die.bl-crit .bl-num{fill:#ffd36a}
.bl-die.bl-fail .bl-num{fill:#ff7a7a}
.bl-title{max-width:calc(100vw - 32px);text-align:center;text-wrap:balance;font:600 22px/1.2 Georgia,'Times New Roman',serif;letter-spacing:.02em;color:#f4efff}
.bl-bar{position:relative;width:min(360px,76vw);height:8px;border-radius:5px;background:rgba(255,255,255,.08);overflow:hidden;
box-shadow:inset 0 0 0 1px rgba(255,255,255,.06)}
.bl-bar i{position:absolute;inset:0;transform-origin:0 50%;transform:scaleX(0.02);border-radius:5px;
background:linear-gradient(90deg,#6d4aff,#9b7bff 55%,#c8644a);transition:transform .35s ease-out}
.bl-bar::after{content:'';position:absolute;top:0;bottom:0;left:0;width:30%;
background:linear-gradient(90deg,transparent,rgba(255,255,255,.35),transparent);animation:bl-shine 1.6s ease-in-out infinite;will-change:transform}
.bl-line{display:flex;justify-content:space-between;gap:16px;width:min(360px,76vw);font-size:13px;color:#b9b0cc}
.bl-line:has(.bl-pct:empty){justify-content:center;text-align:center;text-wrap:balance}
.bl-pct{white-space:nowrap;font-variant-numeric:tabular-nums;color:#d9cfff}
.bl-fun{min-height:1.4em;font-size:14px;color:#ddd5ee}
.bl-fun.bl-new{animation:bl-in .6s ease-out 1}
.bl-roll{min-height:1.4em;font-size:12.5px;color:#9d93b3}
.bl-roll.bl-hot{color:#ffd36a}
.bl-roll.bl-cold{color:#ff9a9a}
@keyframes bl-veil{from{opacity:0}}
@keyframes bl-turn{to{transform:rotate(360deg)}}
@keyframes bl-float{0%,100%{transform:translateY(-6px)}50%{transform:translateY(6px)}}
@keyframes bl-sway{0%,100%{transform:rotate(-10deg) scale(1)}50%{transform:rotate(10deg) scale(1.04)}}
@keyframes bl-roll{0%{transform:rotate(0) scale(1)}35%{transform:rotate(400deg) scale(.7)}100%{transform:rotate(720deg) scale(1)}}
@keyframes bl-breathe{0%,100%{transform:scale(.9);opacity:.75}50%{transform:scale(1.08);opacity:1}}
@keyframes bl-rise{0%{transform:translateY(0) scale(.6);opacity:0}12%{opacity:.9}80%{opacity:.6}100%{transform:translateY(-105vh) scale(1.1);opacity:0}}
@keyframes bl-shine{0%{transform:translateX(-100%)}100%{transform:translateX(340%)}}
@keyframes bl-in{0%{opacity:0;transform:translateY(4px)}100%{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.bl-ring,.bl-die,.bl-spin,.bl-glow,.bl-fun.bl-new{animation:none!important}.bl-sparks,.bl-bar::after{display:none}}
`;
