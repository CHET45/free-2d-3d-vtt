// «Вышла новая версия» of the GM's «Настройки»: the number of the project on GitHub beside the one that runs here. The
// server asks, not the page: the page's rules let it talk to its own table alone. Nothing of the table goes out, only a
// request for a public file; it is asked while the GM's switch in the console is on, and not again for some hours.

/** What the console gets. `how`: the way this copy is renewed. */
export interface NewVersion { current: string; latest: string | null; newer: boolean; how: 'git' | 'docker' | 'zip' }

const EVERY_MS = 6 * 3_600_000;
/** After a failure (no internet): soon again, but not at every reload of the page. */
const RETRY_MS = 10 * 60_000;
const WAIT_MS = 5_000;
/** package.json of the project is under 3 KB. */
const BYTES = 65_536;
const VERSION_RE = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;

/** Whether `b` comes after `a`; what is not three numbers never does. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [VERSION_RE.exec(a), VERSION_RE.exec(b)];
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) if (x[i] !== y[i]) return Number(y[i]) > Number(x[i]);
  return false;
}

/** The address of package.json on the main branch of a project on GitHub; null for a project kept elsewhere. */
export function versionUrl(source: string): string | null {
  const at = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)\/?$/.exec(source);
  return at ? `https://raw.githubusercontent.com/${at[1]}/${at[2]}/HEAD/package.json` : null;
}

export interface NewVersionOptions {
  current: string;
  /** Where the source of this table lives (shared/source.ts). */
  source: string;
  how: NewVersion['how'];
  now?: () => number;
  fetch?: typeof fetch;
}

export function openNewVersion(o: NewVersionOptions): () => Promise<NewVersion> {
  const now = o.now ?? Date.now;
  const url = versionUrl(o.source);
  let latest: string | null = null;
  let next = 0;
  let asking: Promise<void> | null = null;

  async function ask(): Promise<void> {
    let found: string | null = null;
    try {
      const res = await (o.fetch ?? fetch)(url!, { signal: AbortSignal.timeout(WAIT_MS), redirect: 'error' });
      const text = res.ok && Number(res.headers.get('content-length') ?? 0) <= BYTES ? await res.text() : '';
      const { version } = JSON.parse(text.length <= BYTES ? text : '') as { version?: unknown };
      if (typeof version === 'string' && VERSION_RE.test(version)) found = version;
    } catch {
      // no internet, or an answer that is no package.json: asked again later, nothing to tell
    }
    latest = found ?? latest;
    next = now() + (found === null ? RETRY_MS : EVERY_MS);
  }

  return async () => {
    if (url !== null && now() >= next) await (asking ??= ask().finally(() => { asking = null; }));
    return { current: o.current, latest, newer: latest !== null && isNewer(o.current, latest), how: o.how };
  };
}
