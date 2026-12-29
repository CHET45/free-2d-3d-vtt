// The name of a file the table gives out, made of a name a person typed: readable in the downloads folder, and safe on
// every system (no path, no sign Windows refuses, no device name, no mark that turns the text around).

/** Device names of Windows: a file may not be called so, with any ending. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
/** Control characters, the signs a file name may not hold, and the marks of writing direction and zero width. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f<>:"/\\|?*\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const LONGEST = 60;

/** `name` as the beginning of a file name; `fallback` (an id) when nothing usable is left of it. */
export function fileStem(name: string, fallback: string): string {
  const clean = name.normalize('NFC').replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  // by whole characters: a cut never splits a pair
  const cut = [...clean].slice(0, LONGEST).join('').replace(/^[. ]+|[. ]+$/g, '');
  return cut === '' || DEVICE.test(cut.split('.')[0]!.trim()) ? fallback : cut;
}

/** The archive of a character for the workshop: «Рин.character.zip»; `whole` is the GM's own, with his notes. */
export const characterArchiveName = (name: string, id: string, whole = false): string =>
  `${fileStem(name, id)}${whole ? '.gm' : ''}.character.zip`;

/**
 * The header Content-Disposition of a file given for saving: `plain` (Latin letters and digits only) for a client that
 * reads nothing else, `title` in any letters for every browser of today (RFC 6266, RFC 5987).
 */
export function attachmentHeader(plain: string, title: string): string {
  const coded = encodeURIComponent(title).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain.replace(/[^\w.-]/g, '_')}"; filename*=UTF-8''${coded}`;
}
