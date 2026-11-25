// Draws a signature's bytes as cursive handwriting. Every byte becomes one
// looped letter stroke: its high bits set the letter's height (short like an
// "e" or tall like an "l"), its low bits the size of the loop, and a few
// patterns dip below the line like a "g". Letters run left to right in lines
// across a page, at the same size for every signature, so a 64-byte classical
// signature is one short word and a 4,627-byte ML-DSA-87 signature fills a
// page. Same bytes, same handwriting, always.
import { hexToBytes, type Hex } from "viem";

export type InkOptions = {
  /** Page width in drawing units. */
  width?: number;
  /** Letters per line. Keep it the same to compare two signatures honestly. */
  perLine?: number;
  /** Distance between baselines. */
  lineHeight?: number;
  /** Points per letter (5 is smooth, 3 is fine for thumbnails). */
  detail?: number;
  margin?: number;
};

export type InkPage = { lines: { d: string; w: number }[]; width: number; height: number };

export function inkPage(sig: Hex | Uint8Array, o: InkOptions = {}): InkPage {
  const bytes = typeof sig === "string" ? hexToBytes(sig) : sig;
  const width = o.width ?? 960;
  const perLine = o.perLine ?? 300;
  const lh = o.lineHeight ?? 15;
  const detail = o.detail ?? 5;
  const margin = o.margin ?? 14;
  const W = (width - margin * 2) / perLine; // advance per letter
  const r = W / (2 * Math.PI);
  const nLines = Math.max(1, Math.ceil(bytes.length / perLine));
  const height = margin * 2 + nLines * lh;

  const lines: { d: string; w: number }[] = [];
  for (let li = 0; li < nLines; li++) {
    const row = bytes.slice(li * perLine, (li + 1) * perLine);
    const base = margin + li * lh + lh * 0.68;
    let x0 = margin;
    const pts: [number, number][] = [];
    for (let k = 0; k < row.length; k++) {
      const b = row[k];
      const tall = 0.9 + (((b >> 4) & 7) / 7) * 2.7; // letter height
      const loop = 1.15 + ((b & 7) / 7) * 1.7; // loop size (prolate cycloid: loops when > 1)
      const down = (b & 0x88) === 0x88 ? -0.85 : 1; // descender
      const d = r * loop;
      for (let s = 0; s < detail; s++) {
        const t = (s / detail) * 2 * Math.PI;
        // Prolate cycloid: the shape of cursive loops.
        const lx = r * t - d * Math.sin(t);
        const ly = (r - d * Math.cos(t)) * tall * down;
        const y = base - (ly - (r - d) * tall * down) * 0.9;
        const slant = (base - y) * 0.28; // italic lean
        pts.push([x0 + lx + slant, y]);
      }
      x0 += W;
    }
    pts.push([x0, base]);
    let path = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let k = 1; k < pts.length - 1; k++) {
      const mx = (pts[k][0] + pts[k + 1][0]) / 2;
      const my = (pts[k][1] + pts[k + 1][1]) / 2;
      path += `Q${pts[k][0].toFixed(1)},${pts[k][1].toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
    }
    const seed = row[0] ?? 128;
    lines.push({ d: path, w: 0.5 + (seed / 255) * 0.45 });
  }
  return { lines, width, height };
}
