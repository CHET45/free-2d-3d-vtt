// What a person typed into a field of a sheet, read as a value. Pure: no DOM, no three.js.

/** A typographic minus and an en dash are what a phone keyboard or a pasted text gives instead of a hyphen. */
const MINUS = /[\u{2212}\u{2013}]/gu;
const WHOLE = /^([+-])?\s*(\d+)$/;

/**
 * "23" sets; "+5" and "-7" change `current` when `relative`, otherwise the sign belongs to the number.
 * Whole numbers only, clamped to the range. Undefined when the text is not a number.
 */
export function parseNumber(raw: string, current: number, o: { min: number; max: number; relative?: boolean }): number | undefined {
  const found = WHOLE.exec(raw.trim().replace(MINUS, '-'));
  if (!found) return undefined;
  const amount = found[1] === '-' ? -Number(found[2]) : Number(found[2]);
  const value = o.relative && found[1] ? current + amount : amount;
  // adding zero turns a negative zero into a plain one: a field never shows "-0"
  return Math.min(o.max, Math.max(o.min, value)) + 0;
}

/** Trimmed text of at most `max` characters, counted as the server counts them; undefined when `required` and empty. */
export function parseText(raw: string, o: { max: number; required?: boolean }): string | undefined {
  // composed first: the server measures the composed text, and a letter typed as two marks would be cut too early
  let text = raw.normalize('NFC').trim();
  if (text.length > o.max) {
    text = text.slice(0, o.max);
    const last = text.charCodeAt(text.length - 1);
    // the cut went through a pair: half of it is a character nobody can draw
    if (last >= 0xd800 && last <= 0xdbff) text = text.slice(0, -1);
    text = text.trimEnd();
  }
  return o.required && text === '' ? undefined : text;
}

/** The maximum of a counter: an empty text means "no limit" (null). A sign never makes it a change. */
export function parseMax(raw: string, o: { min: number; max: number }): number | null | undefined {
  return raw.trim() === '' ? null : parseNumber(raw, 0, o);
}
