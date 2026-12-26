// «Вышла новая версия» of the GM's «Настройки»: the last release of the project on GitHub beside the version that runs here.
// The release and not the branch: a number there may have no archive yet. The server asks, not the page: the page's rules let
// it talk to its own table alone. Nothing of the table goes out, only a request for a public page; it is asked once the GM
// has switched it on in the console, and not again for some hours. Of the answer only a tag that is a number is taken.

/** What the console gets. `tag`: the release `latest` is of, for a link. `how`: the way this copy is renewed. */
export interface NewVersion { current: string; latest: string | null; tag: string | null; newer: boolean; how: 'git' | 'docker' | 'zip' }

const EVERY_MS = 6 * 3_600_000;
/** After a failure (no internet): soon again, but not at every reload of the page. */
const RETRY_MS = 10 * 60_000;
const WAIT_MS = 5_000;
/** A release with its notes and the list of its archives is some 20 KB. */
const BYTES = 524_288;
const VERSION_RE = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;
const TAG_RE = /^v?(\d{1,5}\.\d{1,5}\.\d{1,5})$/;

/** Whether `b` comes after `a`; what is not three numbers never does. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [VERSION_RE.exec(a), VERSION_RE.exec(b)];
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) if (x[i] !== y[i]) return Number(y[i]) > Number(x[i]);
  return false;
}

/** Where GitHub tells the last release of a project, drafts and trials left out; null for a project kept elsewhere. */
export function releaseUrl(source: string): string | null {
  const at = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)\/?$/.exec(source);
  return at ? `https://api.github.com/repos/${at[1]}/${at[2]}/releases/latest` : null;
}

/** The body of an answer, given up once it is longer than BYTES: its length need not be told beforehand. */
async function bodyOf(res: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const from = res.body?.getReader();
  for (let r = await from?.read(); r && !r.done; r = await from!.read()) {
    size += r.value.length;
    if (size > BYTES) {
      await from!.cancel();
      throw new Error('too long');
    }
    parts.push(r.value);
  }
  return Buffer.concat(parts).toString('utf8');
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
  const url = releaseUrl(o.source);
  let tag: string | null = null;
  let next = 0;
  let asking: Promise<void> | null = null;

  async function ask(): Promise<void> {
    let found: string | null = null;
    try {
      const res = await (o.fetch ?? fetch)(url!, { signal: AbortSignal.timeout(WAIT_MS), redirect: 'error' });
      if (!res.ok) await res.body?.cancel();
      const said = JSON.parse(res.ok ? await bodyOf(res) : '') as { tag_name?: unknown; draft?: unknown; prerelease?: unknown };
      if (typeof said.tag_name === 'string' && TAG_RE.test(said.tag_name) && said.draft === false && said.prerelease === false) found = said.tag_name;
    } catch {
      // no internet, no release yet, or an answer that is none: asked again later, nothing to tell
    }
    tag = found ?? tag;
    next = now() + (found === null ? RETRY_MS : EVERY_MS);
  }

  return async () => {
    if (url !== null && now() >= next) await (asking ??= ask().finally(() => { asking = null; }));
    const latest = tag === null ? null : TAG_RE.exec(tag)![1];
    return { current: o.current, latest, tag, newer: latest !== null && isNewer(o.current, latest), how: o.how };
  };
}
