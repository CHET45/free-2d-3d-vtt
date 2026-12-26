// «Наборы»: the content kits that lie beside the table (kits/<id>/, server/kits.ts) and the button that takes one into the
// campaign. Shown folded under «Способности» and, on a fresh copy, in the first steps, where a kit may still take the place
// of the starter set, which stands in the list as the other choice; afterwards a kit is only added beside it. Nothing changes before the GM presses the button.

import { html, nothing } from 'lit-html';
import type { KitInfo, KitsState } from '../../../shared/kits.ts';
import { starter } from '../../../shared/starter.ts';
import { t } from '../../../shared/i18n.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { said } from '../said.ts';

/** The kits in the language of the page: a kit.json is Russian, its English is in engine/gm/lang/starter-en.ts. */
const inWords = (s: KitsState): KitsState => ({ ...s, kits: s.kits.map((k) => ({ ...k, name: starter.word(k.name) ?? k.name, about: starter.word(k.about) ?? k.about })) });

/** Who wants to know of a kit taken on this page: the ids of its abilities. */
const takers = new Set<(abilities: readonly string[]) => void>();
export function onKitTaken(fn: (abilities: readonly string[]) => void): () => void {
  takers.add(fn);
  return () => void takers.delete(fn);
}

/** One list of kits for one place on the page. `paint`: draw that place again. */
export function kitsBlock(paint: () => void) {
  let state: KitsState | null = null;
  /** The kit being taken, and how. */
  let busy: { id: string; instead: boolean } | null = null;
  let note = '';
  let error = '';
  let loading: Promise<void> | null = null;

  async function load(): Promise<void> {
    try {
      const res = await fetch('/gm/api/kits', { cache: 'no-store' });
      if (res.ok) state = inWords((await res.json()) as KitsState);
    } catch {
      // the list stays as it was; the next opening asks again
    }
    paint();
  }

  async function take(kit: KitInfo, instead: boolean): Promise<void> {
    busy = { id: kit.id, instead };
    error = note = '';
    paint();
    try {
      const res = await fetch('/gm/api/kits/take', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: kit.id, instead }) });
      const data = (await res.json().catch(() => ({}))) as Partial<KitsState> & { error?: string; removed?: number; kept?: number; given?: string[] };
      if (!res.ok) {
        error = said(data.error, res.status);
        // another page of the GM may have chosen meanwhile: show what is true now
        await load();
      }
      else {
        for (const fn of takers) fn(data.given ?? []);
        if (data.kits) state = inWords({ kits: data.kits, fresh: data.fresh === true });
        // the same two numbers as in the list
        const lines = [instead ? t`Набор «${kit.name}» на столе вместо стартового: способностей ${kit.abilities}, вещей ${kit.library}. Лишних стартовых убрано: ${data.removed ?? 0}.`
          : t`Набор «${kit.name}» добавлен: способностей ${kit.abilities}, вещей ${kit.library}.`];
        if (data.kept) lines.push(t`Ваши файлы с теми же именами остались вашими: ${data.kept}.`);
        note = lines.join(' ');
      }
    } catch {
      error = t('Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.');
    }
    busy = null;
    paint();
  }

  /** What a fresh campaign has until a kit takes its place: the other answer to the same question. */
  const starterRow = (): Tpl => html`<li class="gm-kitset">
    <b>${t('Стартовый набор')}</b>
    <span class="gm-note">${t('Боевые приёмы и магия без привязки к системе, вещи для города, школы и подземелья.')}</span>
    <span class="sh-chip">${t('Сейчас на столе')}</span>
  </li>`;

  const row = (k: KitInfo, offline: boolean): Tpl => html`<li class="gm-kitset">
    <b>${k.name}</b>
    <span class="gm-note">${k.about} ${t`Способностей: ${k.abilities}, вещей: ${k.library}.`}</span>
    ${k.taken ? html`<span class="sh-chip" role="status">${t('В кампании')}</span>` : nothing}
    ${k.taken && !k.instead ? nothing
      : html`<span class="gm-kitset-actions">
        ${k.instead ? html`<button class="btn primary" type="button" ?disabled=${busy !== null || offline} title=${t('Стартовые способности и вещи, которые вы не меняли, уберутся; общие с набором останутся.')}
          @click=${() => void take(k, true)}>${busy?.id === k.id && busy.instead ? t('Беру…') : t('Взять вместо стартового')}</button>` : nothing}
        ${k.taken ? nothing : html`<button class="btn" type="button" ?disabled=${busy !== null || offline} @click=${() => void take(k, false)}>${busy?.id === k.id && !busy.instead ? t('Добавляю…') : t('Добавить к своим')}</button>`}
      </span>`}
  </li>`;

  return {
    /** Asks the server again, once at a time. */
    load(): Promise<void> {
      return (loading ??= load().finally(() => { loading = null; }));
    },
    /** Whether there is a kit to choose at all. */
    any: (): boolean => (state?.kits.length ?? 0) > 0,
    /** The names of the sets on the table, for the one line of a folded list. */
    now: (): string => {
      const names = state?.kits.filter((k) => k.taken).map((k) => k.name) ?? [];
      return (state?.fresh ? [t('Стартовый набор'), ...names] : names).join(', ');
    },
    template(offline = false): Tpl {
      if (state === null) return html`<p class="gm-note">${t('Загружаю…')}</p>`;
      if (state.kits.length === 0) return html`<p class="gm-empty">${t('Наборов рядом со столом нет.')}</p>`;
      return html`<ul class="gm-kitsets">${state.fresh ? starterRow() : nothing}${state.kits.map((k) => row(k, offline))}</ul>
        <p class="gm-note">${t('Набор кладёт файлы способностей и вещей в кампанию. Что вы поменяете в них, обновление стола не тронет.')}</p>
        ${note ? html`<p class="gm-note" role="status">${note}</p>` : nothing}
        ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}`;
    },
  };
}
