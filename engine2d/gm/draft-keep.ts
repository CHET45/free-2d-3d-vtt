// The map being set up and not saved yet outlives a reload of the page: it is kept in this tab of the browser, by the
// scene, with the state of the map it began from, and offered when «Настроить карту» opens again (map-editor.ts).

import { draftBody, sameDraft, type MapDraft } from './map-draft.ts';

/** `sessionStorage` behind a try: a browser may refuse it, or have no room left. */
export interface TabStore {
  get(key: string): string | null;
  set(key: string, value: string | null): void;
}

export const tabStore: TabStore = {
  get(key) {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      if (value === null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, value);
    } catch {
      // the draft lives as long as the page then, which asks before it is left
    }
  },
};

/** `rev`: the map the draft would be saved over; `at`: when it was last changed, ms. */
export interface KeptDraft { rev: string; at: number; draft: MapDraft }

export interface DraftKeep {
  /** The draft left from before; null when there is none, or when it says no more than the map as saved. */
  left(saved: MapDraft): KeptDraft | null;
  /** The draft has changed: written a moment later, since a drag changes it at every step. */
  changed(rev: string, draft: MapDraft, saved: MapDraft): void;
  /** Writes what waits: the page is being left. */
  flush(): void;
  /** Saved, or thrown away by the GM. */
  drop(): void;
}

/** The form of what is kept: a draft of an older table is not read. */
const FORM = 1;
const WAIT_MS = 300;

export function createDraftKeep(scene: string, tab: TabStore = tabStore, now: () => number = Date.now): DraftKeep {
  const key = `dnd3d-map-draft:${scene}`;
  let waits: ReturnType<typeof setTimeout> | undefined;
  let last: { rev: string; draft: MapDraft; saved: MapDraft } | null = null;

  const flush = (): void => {
    clearTimeout(waits);
    if (last === null) return;
    const { rev, draft, saved } = last;
    last = null;
    tab.set(key, sameDraft(draft, saved) ? null : JSON.stringify({ form: FORM, rev, at: now(), draft }));
  };
  const drop = (): void => {
    clearTimeout(waits);
    last = null;
    tab.set(key, null);
  };

  return {
    left(saved) {
      const text = tab.get(key);
      if (text === null) return null;
      try {
        const { form, rev, at, draft } = JSON.parse(text) as KeptDraft & { form: number };
        // `draftBody` goes through all of it: a draft it cannot read is of no use to the editor either
        if (form === FORM && typeof rev === 'string' && draftBody(draft) && !sameDraft(draft, saved)) return { rev, at, draft };
      } catch {
        // cut short or of another table
      }
      drop();
      return null;
    },
    changed(rev, draft, saved) {
      last = { rev, draft, saved };
      clearTimeout(waits);
      waits = setTimeout(flush, WAIT_MS);
    },
    flush,
    drop,
  };
}
