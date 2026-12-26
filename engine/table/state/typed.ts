// The words a person typed in an edit that came to nothing: refused by the server, or meant for a character who is gone.
// They are shown to him once more to copy (engine/table/ui/unsaved.ts). Pure: no DOM.

/** A shorter one is typed anew sooner than read about. */
const WORTH = 20;

/** Every text of the edit long enough to be sorry for, in the order it stands there; ids and file names are no texts. */
export function typedOf(edit: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key: string): void => {
    if (typeof v === 'string') {
      const text = v.trim();
      if (key !== 'base' && text.length >= WORTH && /\s/.test(text) && !out.includes(text)) out.push(text);
    } else if (typeof v === 'object' && v !== null) {
      for (const [k, inner] of Object.entries(v)) walk(inner, k);
    }
  };
  walk(edit, '');
  return out;
}
