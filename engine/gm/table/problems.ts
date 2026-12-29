// Campaign files the table cannot use as they are: the list in the console section «Настройки», with what the table
// serves meanwhile and the two repairs the server offers, and their count as the badge of that section's rail row.
// Never over the scene. Also the server's notices about files, as toasts.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { Issue } from '../../../shared/issue.ts';
import type { FileAction, FileProblem, Notice } from '../../../shared/protocol.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { twoStep } from '../../table/ui/parts.ts';
import { mountView } from '../../table/ui/view.ts';
import type { Tpl, View } from '../../table/ui/view.ts';
import type { GmTab } from '../console.ts';
import { heard, locale, t } from '../../../shared/i18n.ts';

export interface ProblemRow {
  /** «ошибка» or «предупреждение». */
  level: string;
  /** The first issue as the row shows it; null when the problem has none. */
  first: string | null;
  /** The first issue is English text of the abilities' own checks: shown behind «Для разработчика:». */
  dev: boolean;
  /** «и ещё 2» for the issues after the first; null when there are none. */
  more: string | null;
  /** What the table uses while the file is in this state, and whether edits wait in memory. */
  serving: string;
  /** The edits the server could not write when it last stopped; null when there are none. */
  unsaved: string | null;
}

const ACTIONS: Record<FileAction, string> = {
  'take-unsaved': t('Взять несохранённые правки'),
  'drop-unsaved': t('Оставить файл как есть'),
  overwrite: t('Записать рабочую версию в файл'),
  restore: t('Вернуть из резервной копии'),
};
const COPIED_MS = 1_600;

const under = (path: string, root: string): boolean => path === root || path.startsWith(root + '/');

/**
 * The hooks that check `target` and `fx` write English and only under those two keys; nothing marks the language
 * of an issue, so its place has to tell.
 */
export function isDevIssue(file: string, issue: Issue): boolean {
  return file.startsWith('abilities/') && (under(issue.path, '/target') || under(issue.path, '/fx'));
}

/** A syntax issue's message names line and column itself. */
const lineOf = (i: Issue): string => (i.line !== undefined && i.code !== 'syntax' ? t` (строка ${i.line})` : '');

export function problemRow(p: FileProblem): ProblemRow {
  const first = p.issues[0];
  const dev = first !== undefined && isDevIssue(p.file, first);
  let text: string | null = null;
  if (first) text = dev ? `${first.path} [${first.code}] ${heard(first.msg)}${lineOf(first)}` : `${first.path ? `${first.path}: ` : ''}${heard(first.msg)}${lineOf(first)}`;
  const rest = p.issues.length - 1;
  // a file with warnings only was read and is in use; "the last working version" would say the edit did not land
  const serving = p.unsaved && !first && p.serving === 'last-good' ? t('Сейчас за столом: то, что в файле, без этих правок')
    : p.level === 'warn' && p.kind === 'schema' ? t('Сейчас за столом: этот файл, в нём только предупреждения')
    : p.serving === 'last-good' ? t('Сейчас за столом: последняя рабочая версия') : t('Сейчас за столом этого нет');
  return {
    level: p.level === 'error' ? t('ошибка') : t('предупреждение'),
    first: text,
    dev,
    more: rest > 0 ? t`и ещё ${rest}` : null,
    serving: p.pending ? t`${serving} · правки пока только в памяти` : serving,
    unsaved: p.unsaved
      ? t`Остались несохранённые правки от ${new Date(p.unsaved.at).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })}: сервер не смог записать файл, когда остановился. Если их взять, они заменят файл целиком, а нынешний файл останется копией в backups.`
      : null,
  };
}

/** One issue as `node tools/campaign.mjs check` prints it from the repository root; a hint goes on a second, indented line. */
export function checkLine(file: string, i: Issue): string {
  const at = i.line !== undefined ? `:${i.line}:${i.col ?? 1}` : '';
  const head = `campaign/${file}${at}${i.path ? ` ${i.path}` : ''} [${i.code}] ${heard(i.msg)}`;
  return i.hint ? `${head}\n  ${heard(i.hint)}` : head;
}

/** What «Скопировать для разработчика» puts on the clipboard: the file and all its issues. */
export function copyText(p: FileProblem): string {
  return p.issues.length ? p.issues.map((i) => checkLine(p.file, i)).join('\n') : `campaign/${p.file}`;
}

/** The badge of «Настройки»: how many files have a problem; '' draws none. */
export function problemsBadge(list: readonly FileProblem[]): string {
  const n = seriousProblems(list).length;
  return n ? String(n) : '';
}

/** The files but those that only lack the words for the players: a new ability has none for a while, and its card says so. */
export function seriousProblems(list: readonly FileProblem[]): FileProblem[] {
  return list.filter((p) => p.level === 'error' || p.issues.length === 0 || p.issues.some((i) => i.path !== '/description' || i.code !== 'missing'));
}

/** Russian plural: 1 ошибка, 2 ошибки, 5 ошибок. */
function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10;
  const dd = n % 100;
  if (d === 1 && dd !== 11) return one;
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return few;
  return many;
}

/** The heading of the list, as the mockup words it: «Файлы: 1 предупреждение», «Файлы: 2 ошибки, 1 предупреждение». */
export function problemsTitle(list: readonly FileProblem[]): string {
  const errors = list.filter((p) => p.level === 'error').length;
  const warns = list.length - errors;
  const parts: string[] = [];
  if (errors) parts.push(plural(errors, t`${errors} ошибка`, t`${errors} ошибки`, t`${errors} ошибок`));
  if (warns) parts.push(plural(warns, t`${warns} предупреждение`, t`${warns} предупреждения`, t`${warns} предупреждений`));
  return t`Файлы: ${parts.join(', ')}`;
}

/** A server notice as a toast; level error gets the error edge. */
export function showNotice(table: Table, n: Notice): void {
  const text = heard(n.text);
  table.toast(text);
  if (n.level !== 'error') return;
  // The page's toasts take plain text, so the edge goes onto the toast that has just appeared
  const shown = table.ctx.root.querySelectorAll('.net-toast');
  const last = shown[shown.length - 1];
  if (last && last.textContent === text) last.classList.add('gm-toast-error');
}

/**
 * The server sent the page here from the older link `/gm/?key=` (`OLD_LINK` of server/server.mjs): that address, key and
 * all, stays in the browser's history and in the logs on the way. The mark leaves the address bar and the GM is told.
 */
export function warnOldLink(table: Table, at: Location | undefined = globalThis.location, history: History | undefined = globalThis.history): boolean {
  if (!at || !history) return false;
  const parts = at.search.slice(1).split('&').filter((p) => p !== '');
  const rest = parts.filter((p) => p.split('=')[0] !== 'oldlink').join('&');
  if (rest.length === parts.join('&').length) return false;
  history.replaceState(null, '', at.pathname + (rest ? '?' + rest : '') + at.hash);
  showNotice(table, { level: 'error', code: 'internal', text: t('Вы вошли по старой ссылке ведущего, где ключ стоит после «?key=»: такой адрес остаётся в истории браузера. Берите ссылку ведущего из окна сервера, она начинается с /gm/enter#key=, а старую удалите из закладок.') });
  return true;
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
 * The list of files with a problem in `host`, inside the section `tab` («Настройки»), and their count as its badge.
 * A line says so while every file is fine.
 */
export function mountProblems(tab: GmTab, host: HTMLElement, table: Table): View {
  const { store } = table;
  /** The file whose issues were just copied, for the button's answer. */
  let copied: string | null = null;
  let copiedTimer = 0;
  let dead = false;

  // The wire offers no way to stop listening, so a disposed list ignores what still comes
  store.wire.on('notice', (n: Notice) => {
    if (!dead) showNotice(table, n);
  });
  warnOldLink(table);

  const resolve = (p: FileProblem, action: FileAction): void => {
    void store.resolveFile(p.file, action).then((res) => {
      if (!res.ok) table.toast(t`Не получилось: ${errorText(res)}`);
    });
  };

  const copy = (p: FileProblem): void => {
    void toClipboard(copyText(p)).then((done) => {
      if (dead) return;
      if (!done) {
        table.toast(t('Не удалось скопировать: браузер не дал доступа к буферу обмена'));
        return;
      }
      copied = p.file;
      window.clearTimeout(copiedTimer);
      copiedTimer = window.setTimeout(() => {
        copied = null;
        view.refresh();
      }, COPIED_MS);
      view.refresh();
    });
  };

  const row = (p: FileProblem, off: boolean): Tpl => {
    const r = problemRow(p);
    return html`<li class="gm-item gm-problem" data-level=${p.level}>
      <div class="gm-problem-head"><span class="gm-problem-file">${p.file || t('Папка кампании')}</span><span class="gm-problem-level">${r.level}</span></div>
      ${r.first === null ? nothing : html`<div class="gm-problem-issue">${r.dev ? html`<b class="gm-dev">${t('Для разработчика:')}</b> <code>${r.first}</code>` : r.first}${r.more ? html` <span class="gm-problem-more">${r.more}</span>` : nothing}</div>`}
      ${r.unsaved === null ? nothing : html`<div class="gm-problem-issue gm-problem-unsaved">${r.unsaved}</div>`}
      <div class="gm-problem-serving">${r.serving}</div>
      <div class="gm-problem-actions">
        ${repeat(p.actions, (a) => a, (a) => twoStep(ACTIONS[a], t('Точно?'), () => resolve(p, a), { cls: 'gm-problem-act', disabled: off }))}
        <button class="btn gm-problem-act" type="button" @click=${() => copy(p)}>${copied === p.file ? t('Скопировано') : t('Скопировать для разработчика')}</button>
      </div>
    </li>`;
  };

  const template = (): Tpl => {
    const list = store.problems();
    if (list.length === 0) return html`<p class="gm-hint gm-problems-none">${t('Файлы кампании в порядке.')}</p>`;
    const off = store.phase() !== 'ready';
    return html`<b class="gm-problems-title">${problemsTitle(list)}</b>
      <ul class="gm-problem-list">${repeat(list, (p) => p.file, (p) => row(p, off))}</ul>`;
  };

  const view = mountView(host, store, ['problems', 'phase'], template);
  // the badge follows the list while the section is closed too: it is how the GM learns of a broken file
  const badge = (): void => tab.setBadge(problemsBadge(store.problems()), 'warn');
  const offBadge = store.on('problems', badge);
  badge();
  return {
    host,
    refresh: view.refresh,
    dispose() {
      dead = true;
      window.clearTimeout(copiedTimer);
      offBadge();
      tab.setBadge('');
      view.dispose();
    },
  };
}
