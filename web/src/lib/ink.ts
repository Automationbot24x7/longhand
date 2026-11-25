// Draws a signature's bytes as handwriting. Every byte turns the pen; the
// stroke drifts left to right like a name written across a line, so a
// 65-byte classical signature is a short flick and a 4,627-byte ML-DSA-87
// signature is a long, knotted line of ink. Same bytes, same drawing, always.
import { hexToBytes, type Hex } from "viem";

export type InkOptions = {
  width: number;
  height: number;
  /** Horizontal distance per byte. Use the same value for two signatures to compare their real lengths. */
  step?: number;
  pad?: number;
};

export type Stroke = { d: string; w: number }[];

export function inkStrokes(sig: Hex | Uint8Array, o: InkOptions): Stroke {
  const bytes = typeof sig === "string" ? hexToBytes(sig) : sig;
  const pad = o.pad ?? 12;
  const n = Math.max(bytes.length, 1);
  const step = o.step ?? (o.width - pad * 2) / n;
  const base = o.height / 2;
  const amp = o.height * 0.36;
  let x = pad;
  let y = base;
  let ang = -0.6;
  const pts: [number, number][] = [[x, y]];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    ang += ((b & 0x7f) / 127 - 0.5) * 1.9 * (b & 0x80 ? 1 : -1);
    const r = 2.2 + (b % 13) * 0.55;
    x += step + Math.cos(ang) * r * 0.55;
    y += Math.sin(ang) * r;
    y += (base - y) * 0.05;
    if (y < base - amp) y = base - amp + (base - amp - y) * 0.3;
    if (y > base + amp) y = base + amp - (y - base - amp) * 0.3;
    pts.push([x, y]);
  }
  // Smooth with quadratic curves through midpoints; vary the nib width in short runs.
  const out: Stroke = [];
  const run = 28;
  for (let s = 0; s + 1 < pts.length; s += run) {
    const seg = pts.slice(s, Math.min(s + run + 1, pts.length));
    let d = `M${seg[0][0].toFixed(1)},${seg[0][1].toFixed(1)}`;
    for (let k = 1; k < seg.length - 1; k++) {
      const mx = (seg[k][0] + seg[k + 1][0]) / 2;
      const my = (seg[k][1] + seg[k + 1][1]) / 2;
      d += ` Q${seg[k][0].toFixed(1)},${seg[k][1].toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
    }
    const last = seg[seg.length - 1];
    d += ` L${last[0].toFixed(1)},${last[1].toFixed(1)}`;
    const b = bytes[Math.min(s, bytes.length - 1)] ?? 128;
    out.push({ d, w: 0.55 + (b / 255) * 1.35 });
  }
  return out;
}

/** Where the pen ended, for sizing a comparison strip. */
export function inkLength(bytes: number, step: number, pad = 12): number {
  return pad * 2 + bytes * step;
}
