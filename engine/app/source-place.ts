// Where in the scene file an error is, in dev mode: a stack counts the lines of the code the dev server gave the browser,
// and that code carries the way back to the source as a map at its end. Only a page of `--dev` uses it.

export interface Frame {
  /** The address the browser took the module from. */
  url: string;
  /** Its path without the question mark: `scenes/cave/scene.ts`. */
  file: string;
  /** Counted from 1, as the stack does. */
  line: number;
  col: number;
}

/** The frames of a stack that are the project's own code, the innermost first (Chrome and Firefox write them so). */
export function framesOf(stack: string): Frame[] {
  return [...stack.matchAll(/(https?:\/\/[^/\s]+\/([^\s?()]+?)(?:\?[^\s:()]*)?):(\d+):(\d+)/g)]
    .map(([, url, file, line, col]) => ({ url, file, line: Number(line), col: Number(col) }))
    .filter((f) => /\.ts$/.test(f.file) && !f.file.includes('node_modules'));
}

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** The numbers of one segment of a map (base 64, five bits a digit, the lowest first, the sign in the first bit). */
function numbersOf(segment: string): number[] {
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (const c of segment) {
    const d = DIGITS.indexOf(c);
    value += (d & 31) << shift;
    if (d & 32) shift += 5;
    else {
      out.push(value & 1 ? -(value >> 1) : value >> 1);
      value = shift = 0;
    }
  }
  return out;
}

/** The place in the source for a place in the served code, both from 1; null where the map tells nothing of the line. */
export function sourceOf(mappings: string, line: number, col: number): { line: number; col: number } | null {
  // the place in the source runs on from segment to segment through the whole map
  let srcLine = 0;
  let srcCol = 0;
  let found: { line: number; col: number } | null = null;
  for (const [i, row] of mappings.split(';').entries()) {
    if (i >= line) break;
    let at = 0;
    for (const segment of row.split(',')) {
      const [step = 0, , down, right] = numbersOf(segment);
      at += step;
      if (down === undefined) continue;
      srcLine += down;
      srcCol += right;
      if (i === line - 1 && (found === null || at < col)) found = { line: srcLine + 1, col: srcCol + 1 };
    }
  }
  return found;
}

export interface SourcePlace {
  file: string;
  line: number;
  col: number;
  /** The text of the line. */
  text: string;
}

/** Asks the dev server for the module again and reads its map; null when it has none. */
export async function placeInSource(frame: Frame): Promise<SourcePlace | null> {
  try {
    const code = await (await fetch(frame.url)).text();
    const map = code.match(/\/\/# sourceMappingURL=data:application\/json;(?:charset=[^;]+;)?base64,([\w+/=]+)\s*$/)?.[1];
    if (map === undefined) return null;
    const bytes = Uint8Array.from(atob(map), (c) => c.charCodeAt(0));
    const { mappings, sourcesContent } = JSON.parse(new TextDecoder().decode(bytes)) as { mappings: string; sourcesContent?: string[] };
    const at = sourceOf(mappings, frame.line, frame.col);
    return at && { file: frame.file, ...at, text: sourcesContent?.[0]?.split('\n')[at.line - 1]?.trim() ?? '' };
  } catch {
    return null;
  }
}
