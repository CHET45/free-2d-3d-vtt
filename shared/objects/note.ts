// The sections of an object's texts: the line for players and the GM's notes. Plain text with three marks only — a line
// «# Заголовок» heads a section, an empty line parts paragraphs, lines «- пункт» make a list. Nothing else is read:
// not Markdown, not HTML, so a page draws the blocks as text and never inserts markup.

export type NoteBlock =
  | { kind: 'head'; text: string }
  | { kind: 'para'; text: string }
  | { kind: 'list'; items: string[] };

const HEAD = /^#(?:\s+(.*))?$/;
const ITEM = /^-\s+(.*)$/;

/** The blocks of a text, in order; a text without marks is one paragraph that keeps its line breaks. */
export function noteBlocks(text: string): NoteBlock[] {
  const out: NoteBlock[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length > 0) out.push({ kind: 'para', text: para.join('\n') });
    if (list.length > 0) out.push({ kind: 'list', items: list });
    para = [];
    list = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      flush();
      continue;
    }
    const head = HEAD.exec(line);
    if (head) {
      flush();
      const t = (head[1] ?? '').trim();
      if (t !== '') out.push({ kind: 'head', text: t });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      if (para.length > 0) flush();
      list.push(item[1].trim());
      continue;
    }
    if (list.length > 0) flush();
    para.push(line);
  }
  flush();
  return out;
}

/**
 * Notes written in a scene's gm.ts as «heading → text» become one text of sections; a string stays as it is. An empty
 * heading gives its text without one; an empty text keeps its heading alone.
 */
export function notesText(notes: string | Readonly<Record<string, string>>): string {
  if (typeof notes === 'string') return notes;
  return Object.entries(notes)
    .map(([head, body]) => [head.trim() === '' ? '' : `# ${head.trim()}`, body.trim()].filter((s) => s !== '').join('\n'))
    .filter((s) => s !== '')
    .join('\n\n');
}
