// A file let go over the page. The browser would open it in place of the table, so the page takes every one: a button that
// picks files takes the file dropped on it as if it were chosen there, the scene may take one (`onScene`), and anywhere
// else a line says where files go.

/** Whether the list of an `accept` attribute has this file: «image/*», «image/png», «.glb»; an empty one takes all. */
export function accepts(accept: string, file: { name: string; type: string }): boolean {
  const want = accept.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const name = file.name.toLowerCase();
  return want.length === 0 || want.some((w) => (w.startsWith('.') ? name.endsWith(w) : w.endsWith('/*') ? file.type.startsWith(w.slice(0, -1)) : file.type === w));
}

/** The kinds of an `accept` for a line of text: «png, jpeg, webp». */
export const kinds = (accept: string): string =>
  [...new Set(accept.split(',').map((s) => s.trim().replace(/^\./, '').replace(/^image\//, '')).filter((s) => s !== '' && !s.includes('/')))].join(', ');

const holdsFiles = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') === true;

function fieldUnder(target: EventTarget | null): HTMLInputElement | null {
  const el = target as Element | null;
  const field = el?.closest?.('label')?.querySelector<HTMLInputElement>('input[type="file"]') ?? null;
  return field === null || field.disabled ? null : field;
}

/**
 * `lost`: a file fell where nothing takes it, or on a button of other files (`wants`: what that one takes); `many`: several on
 * a button that takes one. `onScene`: files that fell on the canvas at a point of the screen; true when they were taken.
 */
export function guardDrops(
  lost: (wants: string | null) => void,
  many: () => void = () => {},
  onScene: (files: readonly File[], x: number, y: number) => boolean = () => false,
): () => void {
  const over = (e: DragEvent): void => {
    if (e.defaultPrevented || !holdsFiles(e)) return;
    e.preventDefault();
    // with 'none' no drop would come, and nobody would say where the file goes
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const drop = (e: DragEvent): void => {
    if (e.defaultPrevented || !holdsFiles(e)) return;
    e.preventDefault();
    const files = e.dataTransfer!.files;
    const field = fieldUnder(e.target);
    if (field === null && (e.target as Element | null)?.tagName === 'CANVAS' && files.length > 0 && onScene([...files], e.clientX, e.clientY)) return;
    if (field === null || files.length === 0) return lost(null);
    if (![...files].every((f) => accepts(field.accept, f))) return lost(field.accept);
    if (files.length > 1 && !field.multiple) return many();
    field.files = files;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  };
  window.addEventListener('dragover', over);
  window.addEventListener('drop', drop);
  return () => {
    window.removeEventListener('dragover', over);
    window.removeEventListener('drop', drop);
  };
}
