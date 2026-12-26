// How a figurine of the flat map is painted: its shadow, disc, rings and the mark of its height. Pure: a canvas and numbers.

/** The rim of a disc of radius `r`. */
export const rimOf = (r: number): number => Math.max(2, r * 0.13);

interface DiscFace { img: HTMLImageElement | null; letter: string; color: string; hidden: boolean; turn: number;
  /** No hit point is left: the face lies on its side, without its colours, and the rim is dull. */
  down?: boolean;
}

/** A soft shadow of a disc of radius `r` round (x, y): dark under the disc, gone at `r * out`. */
export function paintShadow(g: CanvasRenderingContext2D, x: number, y: number, r: number, out: number, dark: number): void {
  const fall = g.createRadialGradient(x, y, r * 0.8, x, y, r * out);
  fall.addColorStop(0, `rgba(0,0,0,${dark})`);
  fall.addColorStop(0.55, `rgba(0,0,0,${dark * 0.4})`);
  fall.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fall;
  g.beginPath();
  g.arc(x, y, r * out, 0, Math.PI * 2);
  g.fill();
}

/** The shadow, the portrait (or the letter) and the rim in the figurine's colour, round (0, 0). */
export function paintDisc(g: CanvasRenderingContext2D, r: number, face: DiscFace): void {
  paintShadow(g, 0, r * 0.07, r, 1.22, 0.62);
  g.save();
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.clip();
  // the normal portrait stands upright; a turn of an effect rotates its actual pixels as well as the notch
  g.rotate(-face.turn + (face.down ? Math.PI / 2 : 0));
  const { img } = face;
  if (img) {
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const ix = (img.naturalWidth - side) / 2;
    // a portrait shows its upper part: the face
    const iy = Math.max(0, (img.naturalHeight - side) * 0.2);
    g.drawImage(img, ix, iy, side, side, -r, -r, r * 2, r * 2);
  } else {
    g.fillStyle = '#2a2f33';
    g.fillRect(-r, -r, r * 2, r * 2);
    g.fillStyle = face.color;
    g.font = `600 ${Math.round(r * 0.95)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(face.letter, 0, r * 0.04);
  }
  if (face.down) {
    g.globalCompositeOperation = 'saturation';
    g.fillStyle = '#808080';
    g.fillRect(-r, -r, r * 2, r * 2);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(14,16,17,0.5)';
    g.fillRect(-r, -r, r * 2, r * 2);
  }
  g.restore();
  const rim = rimOf(r);
  g.lineWidth = rim;
  g.strokeStyle = face.color;
  if (face.hidden) g.setLineDash([rim * 1.6, rim]);
  g.beginPath();
  g.arc(0, 0, r - rim / 2, 0, Math.PI * 2);
  g.stroke();
  // lit from above: the rim stands out as a ring whatever its colour and the map's
  const sheen = g.createLinearGradient(0, -r, 0, r);
  sheen.addColorStop(0, 'rgba(255,255,255,0.34)');
  sheen.addColorStop(0.45, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.3)');
  g.strokeStyle = sheen;
  g.stroke();
  if (face.down) {
    g.strokeStyle = 'rgba(14,16,17,0.55)';
    g.stroke();
  }
  g.setLineDash([]);
  if (r < 9) return;
  // its edges: dark on both sides, or a rim of the colour of the map or of the portrait melts into it
  const hair = Math.max(0.75, Math.min(2, r * 0.035));
  g.lineWidth = hair;
  g.strokeStyle = 'rgba(8,10,11,0.72)';
  for (const at of face.hidden ? [r - rim - hair / 2] : [r - rim - hair / 2, r - hair / 4]) {
    g.beginPath();
    g.arc(0, 0, at, 0, Math.PI * 2);
    g.stroke();
  }
}

/** A ring round a disc in a colour, on a dark edge of its own: seen on a light map as on a dark one. */
export function paintRing(g: CanvasRenderingContext2D, x: number, y: number, r: number, wide: number, color: string): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.lineWidth = wide + 2;
  g.strokeStyle = 'rgba(8,10,11,0.5)';
  g.stroke();
  g.lineWidth = wide;
  g.strokeStyle = color;
  g.stroke();
}

/** Of the figurine whose turn it is, on both views of a map: the accent of the page in a white edge. */
export const TURN_COLOR = '#e0654f';

/**
 * Whose turn it is: four wedges round a disc of radius `r`, their points to it. They stand where the corners of its cell are,
 * clear of the names over and under it, and no ring of a choice or an aim has this shape. It does not move.
 */
export function paintTurn(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const long = Math.min(16, Math.max(8, r * 0.42));
  const tip = r + rimOf(r) + 5;
  g.lineJoin = 'round';
  g.beginPath();
  for (const [dx, dy] of [[1, -1], [1, 1], [-1, 1], [-1, -1]]) {
    const ux = dx * Math.SQRT1_2;
    const uy = dy * Math.SQRT1_2;
    const out = tip + long;
    const half = long * 0.62;
    g.moveTo(x + ux * tip, y + uy * tip);
    g.lineTo(x + ux * out - uy * half, y + uy * out + ux * half);
    g.lineTo(x + ux * out + uy * half, y + uy * out - ux * half);
    g.closePath();
  }
  for (const [wide, color] of [[5, 'rgba(8,10,11,0.6)'], [3, '#fff6f0']] as const) {
    g.lineWidth = wide;
    g.strokeStyle = color;
    g.stroke();
  }
  g.fillStyle = TURN_COLOR;
  g.fill();
}

/** The number of one of several alike, «3» of «Гоблин 3», a small plate centred on (x, y) at the rim of its disc. The digits are of one width: nothing is measured at every picture. */
export function paintNumber(g: CanvasRenderingContext2D, x: number, y: number, n: number): void {
  const text = String(n);
  const w = 6 * text.length + 6;
  g.fillStyle = 'rgba(14,16,17,0.88)';
  g.beginPath();
  g.roundRect(x - w / 2, y - 6.5, w, 13, 6.5);
  g.fill();
  g.font = '700 10px system-ui, sans-serif';
  g.fillStyle = '#f2eee6';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y + 0.5);
}

/** The mark of a figurine that stands high, «↑30» (feet), a small plate centred on (x, y) at the rim of its disc. */
export function paintHeight(g: CanvasRenderingContext2D, x: number, y: number, text: string, color: string): void {
  g.font = '700 11px system-ui, sans-serif';
  const w = g.measureText(text).width + 8;
  g.fillStyle = 'rgba(14,16,17,0.88)';
  g.beginPath();
  g.roundRect(x - w / 2, y - 8, w, 16, 8);
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 1.5;
  g.stroke();
  g.fillStyle = '#f2eee6';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y + 0.5);
}
