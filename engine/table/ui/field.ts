// An input that keeps the user's text while live updates re-render the panel around it:
// the DOM input itself holds the draft, the model value is written into it only when that is safe.

import { noChange } from 'lit-html';
import { AsyncDirective, directive } from 'lit-html/async-directive.js';
import { PartType, type ElementPart, type PartInfo } from 'lit-html/directive.js';
import { holdLate } from './late.ts';

export interface FieldOptions<T> {
  /** Model value: the store view, which already includes unconfirmed edits. */
  value: T;
  format?(v: T): string;
  /** Undefined: not acceptable. `current` is the model value, for relative input ("-7"). */
  parse?(text: string, current: T): T | undefined;
  /** `shown`: the model value this input last showed, the one the user's edit started from. `text`: as typed. */
  commit(v: T, shown: T, text: string): void;
  /** The user left a text `parse` does not take: the field goes back to the model value, and he has to hear why. */
  refused?(text: string): void;
  /** Whether this text says something also when the value stays as shown: «+5» at the maximum may heal by the server's number. */
  anyway?(text: string): boolean;
  /** Also commit while typing, after this many ms of silence (notes only). Such a field is never rewritten while it has focus. */
  debounce?: number;
  /** After Enter keep the focus, show the new value and select it (quick HP). Without it Enter commits and blurs. */
  reset?: boolean;
}
type El = HTMLInputElement | HTMLTextAreaElement;

class Field extends AsyncDirective {
  private el: El | null = null;
  private o!: FieldOptions<unknown>;
  private dirty = false;
  /** The model value last written into the input, or the value last committed from it. */
  private shown: unknown = undefined;
  private reselect = false;
  private timer = 0;
  /** Takes back the promise to save when the page goes, or null: a text is saved then, a number half typed is not. */
  private late: (() => void) | null = null;

  constructor(info: PartInfo) {
    super(info);
    if (info.type !== PartType.ELEMENT) throw new Error('field() is an element directive');
  }
  render(_o: FieldOptions<any>): unknown {
    return noChange;
  }
  override update(part: ElementPart, [o]: [FieldOptions<any>]): unknown {
    this.o = o;
    if (!this.el) this.listen((this.el = part.element as El));
    const focused = document.activeElement === this.el;
    // A focused field the user has changed, or one that saves while typing, is theirs until they leave it.
    if (!(focused && (this.dirty || o.debounce))) this.show();
    if (this.reselect && focused) this.el.select();
    this.reselect = false;
    return noChange;
  }
  /** The panel around the field is taken away under the hand: some browsers send no `blur` then. */
  override disconnected(): void {
    if (this.late) this.commit();
  }
  private settled(): void {
    this.late?.();
    this.late = null;
  }
  private text(v: unknown): string {
    return (this.o.format ?? String)(v);
  }
  private show(): void {
    const el = this.el as El;
    const text = this.text(this.o.value);
    if (el.value !== text) el.value = text;
    this.shown = this.o.value;
    el.removeAttribute('aria-invalid');
    this.dirty = false;
    this.settled();
  }
  /** Returns false when the text is not acceptable. */
  private commit(): boolean {
    window.clearTimeout(this.timer);
    this.settled();
    if (!this.dirty) return true;
    const el = this.el as El;
    const v = this.o.parse ? this.o.parse(el.value, this.o.value) : el.value;
    if (v === undefined) {
      el.setAttribute('aria-invalid', 'true');
      return false;
    }
    this.dirty = false;
    if (v !== this.o.value || this.o.anyway?.(el.value)) {
      this.o.commit(v, this.shown, el.value);
      // a field that saves while typing goes on from what it sent, not from what it showed first
      this.shown = v;
    }
    if (this.o.reset) el.value = this.text(v);
    return true;
  }
  private listen(el: El): void {
    el.addEventListener('input', () => {
      this.dirty = true;
      if (this.o.debounce || el instanceof HTMLTextAreaElement) {
        this.settled();
        this.late = holdLate(() => void (el.isConnected ? this.commit() : this.settled()));
      }
      if (!this.o.debounce) return;
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.commit(), this.o.debounce);
    });
    el.addEventListener('blur', () => {
      if (!this.commit()) this.o.refused?.(el.value);
      // unacceptable text falls back to the model value
      this.show();
    });
    el.addEventListener('keydown', (e) => {
      const key = (e as KeyboardEvent).key;
      if (key === 'Enter' && !(el instanceof HTMLTextAreaElement)) {
        if (!this.commit()) return;
        if (this.o.reset) {
          el.select();
          // the next render may rewrite the text (a clamped value)
          this.reselect = true;
        } else el.blur();
      } else if (key === 'Escape') {
        // the tool mode and the drawer do not see this Escape
        e.stopPropagation();
        this.dirty = false;
        this.show();
        el.blur();
      }
    });
  }
}
export const field = directive(Field) as <T>(o: FieldOptions<T>) => unknown;
