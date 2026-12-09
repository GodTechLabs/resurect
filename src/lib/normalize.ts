/**
 * Document-wide normalization: measures every page of a document first, then treats all pages
 * with the same targets so they look like one consistent document.
 *
 * Pixels only. Nothing is redrawn, read or invented: no OCR, no AI, no new text. The only way a page
 * can get more pixels is smooth interpolation (bicubic), which adds no detail and no content.
 * Pure functions on RGBA data so they can be tested without a screen.
 */
import { paperMap, type Pixels } from "./exact";

export type Strength = "gentle" | "standard" | "deep";
/** Fine controls, each in percent. 100 = what the Strength preset does; above 100 pushes harder; below softens. */
export interface Tune {
  lighting: number;     // 0-100    how fully uneven lighting and shadows are levelled
  ink: number;          // 0-500    how strongly faded ink is darkened toward the target
  cleanup: number;      // 0-200    how much paper stain, grain and show-through is wiped (ink is never touched)
  denoise: number;      // 0-500    noise filter strength
  sharpen: number;      // 0-500    edge sharpening
  contrast: number;     // 50-300   extra contrast between ink and paper
  brightness: number;   // -100-100 lifts or lowers the whole page
  midtones: number;     // 50-200   lightens (above 100) or darkens (below) the greys between ink and paper
  saturation: number;   // 0-200    colour strength of ink and stamps (paper stays neutral)
  warmth: number;       // -100-100 cooler (blue-white) to warmer (yellowed) paper
  despeckle: number;    // 0-200    removes isolated specks; 0 = off. Strokes and dots of letters are kept
  showThrough: number;  // 0-100    fades ghost text from the other side of the sheet (never next to real ink)
}
export const DEFAULT_TUNE: Tune = {
  lighting: 100, ink: 100, cleanup: 100, denoise: 100, sharpen: 100, contrast: 100, brightness: 0,
  midtones: 100, saturation: 100, warmth: 0, despeckle: 0, showThrough: 0,
};

export interface DocOptions {
  strength: Strength;
  paper: "white" | "original" | "cream";   // "original" = the document's own average paper tone, the same on every page
  colorMode: "original" | "grayscale" | "bw";
  removeStains: boolean;
  denoise: boolean;
  sharpen: boolean;
  scale: 1 | 1.5 | 2;
  tune?: Partial<Tune>;
  trim?: number;     // 0 = off, else the margin kept around the content as a fraction of the page (e.g. 0.05)
}

export interface Metrics {
  paper: [number, number, number];   // typical paper colour (0-255)
  unevenness: number;                // lighting spread across the page, as a fraction of paper brightness
  ink: number;                       // 0-1, how dark the darkest ink gets compared with the paper around it
  noise: number;                     // 0-1, grain on the paper
  ghost: number;                     // 0-1, share of the page covered by faint marks (show-through, stains, faded ink edges)
}
export interface Targets { paper: [number, number, number]; ink: number }
export interface PageReport {
  before: Metrics; after: Metrics;
  gain: number;            // ink strengthening factor applied (1 = none)
  inkRetained: number;     // share of ink pixels that were still ink after cleanup (1 = all)
  blank: boolean;          // the page has no real content
  operations: string[];
  warnings: string[];
}

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

/** Box-average copy no larger than `max` on the long side (used for measuring, never for output). */
export function shrink(px: Pixels, max: number): Pixels {
  const k = Math.min(1, max / Math.max(px.width, px.height));
  if (k >= 1) return px;
  const w = Math.max(1, Math.round(px.width * k)), h = Math.max(1, Math.round(px.height * k));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y / k), y1 = Math.min(px.height, Math.max(y0 + 1, Math.floor((y + 1) / k)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x / k), x1 = Math.min(px.width, Math.max(x0 + 1, Math.floor((x + 1) / k)));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const p = (yy * px.width + xx) * 4; r += px.data[p]; g += px.data[p + 1]; b += px.data[p + 2]; n++;
      }
      const o = (y * w + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

/** Brightness of each pixel compared with the paper around it: 1 = clean paper, near 0 = black ink. */
function litMap(px: Pixels, at: (x: number, y: number, k: number) => number): Float32Array {
  const { data: d, width: w, height: h } = px;
  const lit = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    let l = 0;
    for (let k = 0; k < 3; k++) l += Math.min(1, d[p + k] / Math.max(40, at(x, y, k))) / 3;
    lit[y * w + x] = l;
  }
  return lit;
}

/** Measures one page (on a reduced copy, so it is fast). */
export function profilePage(px: Pixels): Metrics {
  const s = shrink(px, 1000);
  const { at, tone } = paperMap(s);
  const { width: w, height: h } = s;
  const spread: number[] = [];
  for (let gy = 0; gy < 12; gy++) for (let gx = 0; gx < 12; gx++) {
    const x = ((gx + 0.5) * w) / 12, y = ((gy + 0.5) * h) / 12;
    spread.push(luma(at(x, y, 0), at(x, y, 1), at(x, y, 2)));
  }
  spread.sort((a, b) => a - b);
  const unevenness = (spread[Math.floor(spread.length * 0.95)] - spread[Math.floor(spread.length * 0.05)]) / Math.max(1, spread[spread.length >> 1]);

  const lit = litMap(s, at);
  const hist = new Uint32Array(101);
  for (let i = 0; i < lit.length; i++) hist[Math.round(lit[i] * 100)]++;
  let acc = 0, p004 = 100;
  for (let b = 0; b <= 100; b++) { acc += hist[b]; if (acc >= lit.length * 0.004) { p004 = b; break; } }

  // Grain: how much clean-paper pixels differ from the average of their four neighbours.
  let sq = 0, n = 0;
  for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) {
    const i = y * w + x, c = lit[i];
    const nb = [lit[i - 1], lit[i + 1], lit[i - w], lit[i + w]];
    if (c > 0.9 && nb.every((v) => v > 0.9)) { const r = c - (nb[0] + nb[1] + nb[2] + nb[3]) / 4; sq += r * r; n++; }
  }
  const noise = n ? Math.sqrt(sq / n / 1.25) : 0;
  let faint = 0;
  for (let b = 70; b <= 92; b++) faint += hist[b];
  return { paper: [tone[0], tone[1], tone[2]], unevenness, ink: 1 - p004 / 100, noise, ghost: faint / lit.length };
}

const CAP = { gentle: 1.5, standard: 2.6, deep: 4 };
const INK_TARGET = { gentle: 0, standard: 0.85, deep: 0.93 };

/** The shared goal for every page, from the whole document. */
export function documentTargets(profiles: Metrics[], o: DocOptions): Targets {
  const mid = (k: number) => median(profiles.map((p) => p.paper[k]));
  const paper: [number, number, number] =
    o.paper === "white" ? [255, 255, 255] : o.paper === "cream" ? [250, 243, 224] : [mid(0), mid(1), mid(2)];
  const ink = Math.max(INK_TARGET[o.strength], o.strength === "gentle" ? median(profiles.map((p) => p.ink)) : 0);
  return { paper, ink: clamp(ink, 0.3, 0.97) };
}

/** Catmull-Rom weights for the four taps around a position. */
const taps = (t: number): [number, number, number, number] => [
  -0.5 * t ** 3 + t * t - 0.5 * t, 1.5 * t ** 3 - 2.5 * t * t + 1, -1.5 * t ** 3 + 2 * t * t + 0.5 * t, 0.5 * t ** 3 - 0.5 * t * t,
];

/** Smooth (bicubic) enlargement. Adds no detail and no content. */
export function resizeBicubic(px: Pixels, nw: number, nh: number): Pixels {
  const { data: s, width: w, height: h } = px;
  const mid = new Uint8ClampedArray(nw * h * 4);
  for (let x = 0; x < nw; x++) {
    const sx = ((x + 0.5) * w) / nw - 0.5, i = Math.floor(sx), wt = taps(sx - i);
    const idx = [-1, 0, 1, 2].map((o) => clamp(i + o, 0, w - 1));
    for (let y = 0; y < h; y++) for (let k = 0; k < 4; k++) {
      let v = 0;
      for (let j = 0; j < 4; j++) v += s[(y * w + idx[j]) * 4 + k] * wt[j];
      mid[(y * nw + x) * 4 + k] = v;
    }
  }
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy = ((y + 0.5) * h) / nh - 0.5, i = Math.floor(sy), wt = taps(sy - i);
    const idx = [-1, 0, 1, 2].map((o) => clamp(i + o, 0, h - 1));
    for (let x = 0; x < nw; x++) for (let k = 0; k < 4; k++) {
      let v = 0;
      for (let j = 0; j < 4; j++) v += mid[(idx[j] * nw + x) * 4 + k] * wt[j];
      out[(y * nw + x) * 4 + k] = v;
    }
  }
  return { data: out, width: nw, height: nh };
}

/**
 * Treats one page. Order: level the lighting and neutralize the colour cast, match the paper, strengthen
 * faded ink, clean paper-only grain and stains, reduce noise, optionally enlarge, then sharpen.
 * Ink is protected throughout: only pixels that are clearly paper are cleaned.
 */
export function normalizePage(px: Pixels, t: Targets, o: DocOptions): { px: Pixels; report: PageReport } {
  const { data: d, width: w, height: h } = px;
  const T: Tune = { ...DEFAULT_TUNE, ...o.tune };
  const before = profilePage(px);
  const { at, tone } = paperMap(px);
  const flat = (o.removeStains ? 1 : 0.35) * clamp(T.lighting / 100, 0, 1);
  const cleanBlend = clamp({ gentle: 0.5, standard: 0.85, deep: 1 }[o.strength] * (T.cleanup / 100), 0, 1);
  const reach = Math.max(0, (T.cleanup - 100) / 100) * 0.08;      // above 100%, slightly darker paper counts as paper
  // A page with no real ink (blank, or only paper) is left alone rather than amplifying its grain.
  const base = before.ink < 0.08 ? 1 : clamp(t.ink / Math.max(0.05, before.ink), 1, CAP[o.strength]);
  const gain = base > 1 ? 1 + (base - 1) * (T.ink / 100) : 1;
  const ops: string[] = [];
  const warnings: string[] = [];

  const lit = litMap(px, (x, y, k) => tone[k] * (1 - flat) + at(x, y, k) * flat);
  const inkBefore = new Uint8Array(w * h);
  let inkCount = 0;
  for (let i = 0; i < lit.length; i++) if (lit[i] < 0.6) { inkBefore[i] = 1; inkCount++; }

  const w01 = T.warmth / 100;   // warmth only tints the paper target; ink is untouched
  const tgt: [number, number, number] = [
    t.paper[0] * (w01 < 0 ? 1 + w01 * 0.18 : 1),
    t.paper[1] * (w01 > 0 ? 1 - w01 * 0.06 : 1),
    t.paper[2] * (w01 > 0 ? 1 - w01 * 0.30 : 1 - w01 * 0.0),
  ];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4, i = y * w + x;
    let snap = 0;
    if (o.removeStains) {
      const own = lit[i];
      if (own >= 0.75) {                                  // anything darker than this is ink or deep shadow: never cleaned
        let sum = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h) { sum += lit[yy * w + xx]; n++; }
        }
        const nearby = sum / n;
        snap = clamp((own - 0.86 + reach) / 0.08, 0, 1);
        if (nearby > 0.88 - reach) snap = 1;
        snap *= cleanBlend;
      }
    }
    const v = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const paper = Math.max(40, tone[k] * (1 - flat) + at(x, y, k) * flat);
      const light = Math.min(1, d[p + k] / paper);
      let out = 1 - (1 - light) * gain;
      out += (1 - out) * snap;
      if (T.contrast !== 100) out = (out - 0.6) * (T.contrast / 100) + 0.6;
      if (T.brightness) out += (T.brightness / 100) * 0.5;
      out = clamp(out, 0, 1);
      if (T.midtones !== 100) out = out ** (100 / T.midtones);
      v[k] = out;
    }
    const grey = 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2];
    if (T.saturation !== 100 && o.colorMode === "original") for (let k = 0; k < 3; k++) v[k] = clamp(grey + (v[k] - grey) * (T.saturation / 100), 0, 1);
    for (let k = 0; k < 3; k++) {
      let c = o.colorMode === "original" ? v[k] : grey;
      if (o.colorMode === "bw") c = clamp((grey - 0.6) * 5 + 0.5, 0, 1);
      d[p + k] = c * tgt[k];
    }
  }
  ops.push(`Levelled the lighting (paper brightness varied by ${(before.unevenness * 100).toFixed(0)}% across the page)`);
  const cast = Math.max(...before.paper) - Math.min(...before.paper);
  if (cast > 12) ops.push("Neutralized a colour cast in the paper");
  ops.push(o.paper === "original" ? "Matched the paper to this document's average tone (the same on every page)"
    : `Set the paper to ${o.paper === "white" ? "white" : "cream"}, the same on every page`);
  if (T.lighting < 100) ops.push(`Lighting correction set to ${T.lighting}%`);
  if (gain > 1.05) ops.push(`Strengthened faded ink ${gain.toFixed(1)}x so every page reaches a similar darkness`);
  if (T.contrast !== 100) ops.push(`Contrast set to ${T.contrast}%`);
  if (T.midtones !== 100) ops.push(`Midtones set to ${T.midtones}%`);
  if (T.saturation !== 100 && o.colorMode === "original") ops.push(`Colour strength set to ${T.saturation}%`);
  if (T.warmth) ops.push(`Paper tinted ${T.warmth > 0 ? "warmer" : "cooler"} (${T.warmth > 0 ? "+" : ""}${T.warmth})`);
  if (T.brightness) ops.push(`Brightness ${T.brightness > 0 ? "+" : ""}${T.brightness}`);
  if (o.removeStains) ops.push("Cleaned stains and paper grain (only where clearly paper; ink is never touched)");
  if (o.colorMode !== "original") ops.push(o.colorMode === "bw" ? "Converted to black and white" : "Converted to grayscale");

  // Show-through: faint ghost marks from the other side. Never applied within 2 pixels of real ink.
  if (T.showThrough > 0) {
    const lt1 = luma(tgt[0], tgt[1], tgt[2]);
    const thr = 1 - 0.35 * (T.showThrough / 100);
    const core = new Uint8Array(w * h);
    for (let i = 0; i < core.length; i++) if (luma(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) / lt1 < 0.5) core[i] = 1;
    const near = new Uint8Array(w * h), tmp = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 0; for (let dx = -2; dx <= 2 && !m; dx++) { const xx = x + dx; if (xx >= 0 && xx < w && core[y * w + xx]) m = 1; } tmp[y * w + x] = m; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 0; for (let dy = -2; dy <= 2 && !m; dy++) { const yy = y + dy; if (yy >= 0 && yy < h && tmp[yy * w + x]) m = 1; } near[y * w + x] = m; }
    let faded = 0;
    for (let i = 0; i < near.length; i++) {
      if (near[i]) continue;
      const r = luma(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) / lt1;
      if (r >= thr - 0.1 && r < 0.995) {
        const a = clamp((r - (thr - 0.1)) / 0.1, 0, 1);
        d[i * 4] += (tgt[0] - d[i * 4]) * a; d[i * 4 + 1] += (tgt[1] - d[i * 4 + 1]) * a; d[i * 4 + 2] += (tgt[2] - d[i * 4 + 2]) * a;
        faded++;
      }
    }
    if (faded) ops.push(`Faded ghost marks from the other side of the sheet (${T.showThrough}%)`);
  }

  // Specks: tiny isolated dark dots (dust, scanner flecks). Anything with neighbours, such as strokes, stays.
  if (T.despeckle > 0) {
    const limit = Math.max(1, Math.round((T.despeckle / 100) * 2));
    const lt0 = luma(tgt[0], tgt[1], tgt[2]) * 0.5;
    const dark = new Uint8Array(w * h);
    for (let i = 0; i < dark.length; i++) if (luma(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) < lt0) dark[i] = 1;
    let removed = 0;
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      if (!dark[i]) continue;
      let n = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) n += dark[i + dy * w + dx];
      if (n <= limit) { d[i * 4] = tgt[0]; d[i * 4 + 1] = tgt[1]; d[i * 4 + 2] = tgt[2]; removed++; }
    }
    if (removed) ops.push(`Removed ${removed} isolated specks`);
  }

  // Ink check: pixels that were ink must still be ink (clearly darker than the paper target).
  const lt = luma(tgt[0], tgt[1], tgt[2]);
  let kept = 0;
  for (let i = 0; i < inkBefore.length; i++) if (inkBefore[i] && luma(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) < lt * 0.6) kept++;
  const inkRetained = inkCount ? kept / inkCount : 1;
  if (inkCount > 200 && inkRetained < 0.9) warnings.push(`Only ${(inkRetained * 100).toFixed(0)}% of the dark marks stayed dark. Compare against the original before relying on this page.`);

  // Noise: a 3x3 filter that averages only similar neighbours, so strokes and edges stay sharp.
  if (o.denoise && T.denoise > 0 && (before.noise > 0.004 || T.denoise >= 150)) {
    const sigma = clamp(before.noise * 255 * 2, 5, 20) * { gentle: 0.7, standard: 1, deep: 1.3 }[o.strength] * (T.denoise / 100);
    const src = d.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const p = (y * w + x) * 4, c = luma(src[p], src[p + 1], src[p + 2]);
      let r = 0, g = 0, b = 0, ws = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const q = p + (dy * w + dx) * 4, e = (luma(src[q], src[q + 1], src[q + 2]) - c) / sigma, wt = Math.exp(-e * e);
        r += src[q] * wt; g += src[q + 1] * wt; b += src[q + 2] * wt; ws += wt;
      }
      d[p] = r / ws; d[p + 1] = g / ws; d[p + 2] = b / ws;
    }
    ops.push("Reduced noise with an edge-preserving filter");
  }

  let out: Pixels = px;
  if (o.scale > 1) {
    const k = Math.min(o.scale, 4200 / Math.max(w, h));
    if (k > 1.05) {
      out = resizeBicubic(px, Math.round(w * k), Math.round(h * k));
      ops.push(`Enlarged ${k.toFixed(2)}x by smooth interpolation (no detail or text is added)`);
    } else warnings.push("Page is already at the largest size; not enlarged.");
  }

  const amount = o.sharpen ? { gentle: 0.25, standard: 0.5, deep: 0.8 }[o.strength] * (T.sharpen / 100) * (1 + (out.width / w - 1) * 0.6) : 0;
  if (amount) {
    const { data: e, width: ow, height: oh } = out;
    const copy = e.slice();
    for (let y = 1; y < oh - 1; y++) for (let x = 1; x < ow - 1; x++) {
      const p = (y * ow + x) * 4;
      for (let k = 0; k < 3; k++) {
        let sum = 0, lo = 255, hi = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const v = copy[p + k + (dy * ow + dx) * 4]; sum += v; if (v < lo) lo = v; if (v > hi) hi = v;
        }
        const c = copy[p + k];
        e[p + k] = clamp(c + (c - sum / 9) * amount, lo, hi);   // never beyond the neighbourhood: no halos
      }
    }
    ops.push("Sharpened edges (limited so no halos appear)");
  }

  const ltEnd = luma(tgt[0], tgt[1], tgt[2]);
  let content = 0;
  for (let i = 0; i < out.data.length; i += 4) if (luma(out.data[i], out.data[i + 1], out.data[i + 2]) < ltEnd * 0.5) content++;
  const blank = content / (out.data.length / 4) < 0.0003;
  if (blank) warnings.push("This page looks blank.");

  if (o.trim && o.trim > 0 && !blank) {
    const t2 = trimToContent(out, o.trim, tgt);
    if (t2.width !== out.width || t2.height !== out.height) {
      ops.push(`Trimmed empty margins (${out.width}×${out.height} → ${t2.width}×${t2.height})`);
      out = t2;
    }
  }
  const after = profilePage(out);
  return { px: out, report: { before, after, gain, inkRetained, blank, operations: ops, warnings } };
}

/** Plain-language lines about the whole document, shown to the user and stored in the PDF. */
export function documentSummary(reports: PageReport[], t: Targets, o: DocOptions): string[] {
  const lum = (m: Metrics) => luma(m.paper[0], m.paper[1], m.paper[2]);
  const spread = (xs: number[]) => (xs.length ? Math.max(...xs) - Math.min(...xs) : 0);
  const inkSpread = (f: (r: PageReport) => number) => spread(reports.map(f));
  const lines = [
    `Measured all ${reports.length} page${reports.length === 1 ? "" : "s"} first, then treated them with the same targets.`,
    `Paper brightness differed by ${spread(reports.map((r) => lum(r.before))).toFixed(0)} levels between pages before and ${spread(reports.map((r) => lum(r.after))).toFixed(0)} after.`,
    `Ink darkness differed by ${(inkSpread((r) => r.before.ink) * 100).toFixed(0)} points before and ${(inkSpread((r) => r.after.ink) * 100).toFixed(0)} after.`,
    `Target paper colour rgb(${t.paper.map(Math.round).join(", ")}). Strength: ${o.strength}.`,
    "No words were read, retyped or redrawn. Only pixels were adjusted.",
  ];
  const warned = reports.filter((r) => r.warnings.length).length;
  if (warned) lines.push(`${warned} page${warned === 1 ? "" : "s"} need a closer look (see the notes under each page).`);
  return lines;
}

/** Crops to the printed content plus a margin (a fraction of the content size). Returns the input when nothing is found. */
export function trimToContent(px: Pixels, margin: number, paper: [number, number, number]): Pixels {
  const { data: d, width: w, height: h } = px;
  const lt = luma(paper[0], paper[1], paper[2]) * 0.6;
  const rows = new Uint32Array(h), cols = new Uint32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    if (luma(d[p], d[p + 1], d[p + 2]) < lt) { rows[y]++; cols[x]++; }
  }
  const need = 2;   // one stray dark pixel is not content
  let y0 = 0, y1 = h - 1, x0 = 0, x1 = w - 1;
  while (y0 < h && rows[y0] < need) y0++;
  while (y1 > y0 && rows[y1] < need) y1--;
  while (x0 < w && cols[x0] < need) x0++;
  while (x1 > x0 && cols[x1] < need) x1--;
  if (y0 >= y1 || x0 >= x1) return px;
  const pad = Math.round(margin * Math.max(x1 - x0, y1 - y0));
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const nw = x1 - x0 + 1, nh = y1 - y0 + 1;
  if (nw === w && nh === h) return px;
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) out.set(d.subarray(((y + y0) * w + x0) * 4, ((y + y0) * w + x0 + nw) * 4), y * nw * 4);
  return { data: out, width: nw, height: nh };
}

/** Scales a page to fit inside W×H (never cropping) and centres it on paper-coloured background. */
export function fitToSize(px: Pixels, W: number, H: number, paper: [number, number, number]): Pixels {
  if (px.width === W && px.height === H) return px;
  const k = Math.min(W / px.width, H / px.height);
  const nw = Math.max(1, Math.min(W, Math.round(px.width * k))), nh = Math.max(1, Math.min(H, Math.round(px.height * k)));
  const src = k < 0.5 ? shrink(px, Math.max(nw, nh) * 2) : px;
  const scaled = nw === src.width && nh === src.height ? src : resizeBicubic(src, nw, nh);
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { out[i * 4] = paper[0]; out[i * 4 + 1] = paper[1]; out[i * 4 + 2] = paper[2]; out[i * 4 + 3] = 255; }
  const ox = Math.floor((W - nw) / 2), oy = Math.floor((H - nh) / 2);
  for (let y = 0; y < nh; y++) out.set(scaled.data.subarray(y * nw * 4, (y + 1) * nw * 4), ((y + oy) * W + ox) * 4);
  return { data: out, width: W, height: H };
}

/** The page size most pages already have: the page of median area. */
export function typicalSize(sizes: { width: number; height: number }[]): { width: number; height: number } {
  const sorted = [...sizes].sort((a, b) => a.width * a.height - b.width * b.height);
  return sorted[sorted.length >> 1];
}

/** Settings suggested by measuring the pages, with a reason for each. */
export function suggestTune(profiles: Metrics[]): { tune: Partial<Tune>; notes: string[] } {
  const m = (f: (p: Metrics) => number) => median(profiles.map(f));
  const unev = m((p) => p.unevenness), ink = m((p) => p.ink), noise = m((p) => p.noise), ghost = m((p) => p.ghost);
  const tune: Partial<Tune> = {};
  const notes: string[] = [];
  if (unev > 0.2) { tune.lighting = 100; notes.push(`Strong shadows or uneven light (${(unev * 100).toFixed(0)}%): full lighting correction.`); }
  else if (unev < 0.06) { tune.lighting = 70; notes.push("Lighting is already even: gentle correction."); }
  if (ink < 0.35) { tune.ink = 260; tune.contrast = 135; notes.push(`Very faded ink (${(ink * 100).toFixed(0)}% dark): strong ink boost and extra contrast.`); }
  else if (ink < 0.6) { tune.ink = 160; tune.contrast = 112; notes.push(`Somewhat faded ink (${(ink * 100).toFixed(0)}% dark): moderate ink boost.`); }
  else notes.push("Ink is already strong: normal ink setting.");
  if (noise > 0.02) { tune.denoise = 240; tune.sharpen = 70; notes.push(`Grainy scan (${(noise * 100).toFixed(1)}%): strong noise reduction, softer sharpening.`); }
  else if (noise > 0.01) { tune.denoise = 150; notes.push("Some grain: extra noise reduction."); }
  else if (noise < 0.004) { tune.denoise = 50; tune.sharpen = 130; notes.push("Very clean scan: light noise reduction, crisper edges."); }
  if (ghost > 0.05) { tune.showThrough = 55; tune.cleanup = 130; notes.push(`Many faint marks (${(ghost * 100).toFixed(0)}% of the page): show-through fading and extra paper cleanup.`); }
  if (!notes.length) notes.push("Nothing stands out; defaults are fine.");
  return { tune, notes };
}
