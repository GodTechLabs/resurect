/**
 * Exact engine: cleans a page on this device by adjusting pixels only.
 * It never redraws, guesses or invents anything. Pure functions on RGBA data
 * so they can be tested without a screen.
 */

export interface Pixels { data: Uint8ClampedArray; width: number; height: number }

const luma = (d: Uint8ClampedArray, p: number) => 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];

/** Greyscale copy scaled to fit `max` pixels on the long side. */
function small(px: Pixels, max: number) {
  const k = Math.min(1, max / Math.max(px.width, px.height));
  const w = Math.max(1, Math.round(px.width * k)), h = Math.max(1, Math.round(px.height * k));
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(px.width - 1, Math.floor(x / k)), sy = Math.min(px.height - 1, Math.floor(y / k));
    g[y * w + x] = luma(px.data, (sy * px.width + sx) * 4);
  }
  return { g, w, h, k };
}

/**
 * Tilt of the text lines in degrees (positive = the page is turned clockwise),
 * or 0 when the page is already straight or there is not enough text to tell.
 */
export function estimateSkew(px: Pixels): number {
  const { g, w, h } = small(px, 700);
  // Local contrast so shadows do not count as ink: compare with a coarse blur.
  const bw = Math.max(8, Math.round(Math.max(w, h) / 24));
  const gw = Math.ceil(w / bw), gh = Math.ceil(h / bw);
  const bg = new Float32Array(gw * gh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = Math.floor(y / bw) * gw + Math.floor(x / bw);
    if (g[y * w + x] > bg[i]) bg[i] = g[y * w + x];
  }
  const xs: number[] = [], ys: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const b = bg[Math.floor(y / bw) * gw + Math.floor(x / bw)];
    if (b > 60 && g[y * w + x] < b * 0.62) { xs.push(x - w / 2); ys.push(y - h / 2); }
  }
  if (xs.length < 300) return 0;
  const step = Math.max(1, Math.floor(xs.length / 25000));
  const rows = Math.ceil(Math.hypot(w, h)) + 2;
  const score = (deg: number) => {
    const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    const bins = new Float64Array(rows);
    for (let i = 0; i < xs.length; i += step) bins[Math.round(ys[i] * c - xs[i] * s + rows / 2)]++;
    let sum = 0;
    for (let i = 1; i < rows; i++) sum += (bins[i] - bins[i - 1]) ** 2; // sharp rows = straight lines
    return sum;
  };
  let best = 0, bestScore = score(0);
  const base = bestScore;
  for (let d = -12; d <= 12; d += 0.5) { const sc = score(d); if (sc > bestScore) { bestScore = sc; best = d; } }
  const centre = best;
  for (let d = centre - 0.5; d <= centre + 0.5; d += 0.1) { const sc = score(d); if (sc > bestScore) { bestScore = sc; best = d; } }
  // Only act when the lines are clearly sharper at the new angle.
  return Math.abs(best) >= 0.3 && bestScore > base * 1.12 ? Math.round(best * 10) / 10 : 0;
}

/** Colour of the page border, used to fill the corners that appear when the page is turned. */
export function edgeColour(px: Pixels): [number, number, number] {
  const out: number[][] = [[], [], []];
  const take = (x: number, y: number) => { const p = (y * px.width + x) * 4; for (let k = 0; k < 3; k++) out[k].push(px.data[p + k]); };
  const stepX = Math.max(1, Math.floor(px.width / 200)), stepY = Math.max(1, Math.floor(px.height / 200));
  for (let x = 0; x < px.width; x += stepX) { take(x, 0); take(x, px.height - 1); }
  for (let y = 0; y < px.height; y += stepY) { take(0, y); take(px.width - 1, y); }
  return out.map((a) => a.sort((m, n) => m - n)[a.length >> 1]) as [number, number, number];
}

/**
 * Finds the page inside a photo (a bright sheet on a darker surface) and returns its box,
 * or null when the whole picture is already the page.
 */
export function findPage(px: Pixels): { x: number; y: number; w: number; h: number } | null {
  const { g, w, h, k } = small(px, 400);
  // The surface around the page is whatever colour the picture's border is.
  const [er, eg, eb] = edgeColour(px);
  const table = 0.299 * er + 0.587 * eg + 0.114 * eb;
  const sorted = Float32Array.from(g).sort();
  const sheet = sorted[Math.floor(sorted.length * 0.9)];
  // Not a photo of a sheet on a darker surface: the picture is already the page.
  if (sheet - table < 55) return null;
  // Anything clearly brighter than the surface is page, even when a shadow dims it.
  const thr = table + (sheet - table) * 0.25;
  const rowBright = new Float32Array(h), colBright = new Float32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y * w + x] > thr) { rowBright[y]++; colBright[x]++; }
  const span = (a: Float32Array, len: number) => {
    let s = 0, e = a.length - 1;
    while (s < a.length && a[s] < len * 0.5) s++;
    while (e > s && a[e] < len * 0.5) e--;
    return [s, e] as const;
  };
  const [y0, y1] = span(rowBright, w), [x0, x1] = span(colBright, h);
  const area = ((x1 - x0 + 1) * (y1 - y0 + 1)) / (w * h);
  if (x1 <= x0 || y1 <= y0 || area < 0.3 || area > 0.965) return null;
  const pad = 0.006 * Math.max(w, h);
  const bx = Math.max(0, x0 + pad), by = Math.max(0, y0 + pad);
  return {
    x: Math.round(bx / k), y: Math.round(by / k),
    w: Math.round((Math.min(w, x1 - pad) - bx) / k), h: Math.round((Math.min(h, y1 - pad) - by) / k),
  };
}

export interface CleanOptions {
  strength: "gentle" | "standard" | "deep";
  colorMode: "original" | "grayscale" | "bw";
  paper: "white" | "original" | "cream";
  removeStains: boolean;
}

/** Lighting and stain map: the paper's own brightness near every pixel, ignoring ink. */
export function paperMap(px: Pixels) {
  const { data: d, width: w, height: h } = px;
  const tile = Math.max(12, Math.round(Math.max(w, h) / 70));
  const gw = Math.ceil(w / tile), gh = Math.ceil(h / tile);
  const grid = new Float32Array(gw * gh * 3);
  const hist = new Uint32Array(gw * gh * 3 * 64); // 64 brightness steps per tile and channel
  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / tile) * gw;
    for (let x = 0; x < w; x++) {
      const g = (row + Math.floor(x / tile)) * 3, p = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) hist[(g + k) * 64 + (d[p + k] >> 2)]++;
    }
  }
  for (let t = 0; t < gw * gh; t++) {
    const pxCount = Math.min(tile, w - (t % gw) * tile) * Math.min(tile, h - Math.floor(t / gw) * tile);
    for (let k = 0; k < 3; k++) {
      // the 95th brightest percentile: bright specks do not count, ink does not either
      let acc = 0, bin = 63;
      for (; bin > 0; bin--) { acc += hist[(t * 3 + k) * 64 + bin]; if (acc > pxCount * 0.05) break; }
      grid[t * 3 + k] = bin * 4 + 2;
    }
  }
  const grown = grid;
  const smooth = new Float32Array(grid.length);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) for (let k = 0; k < 3; k++) {
    let s = 0, n = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      s += grown[(Math.min(gh - 1, Math.max(0, j + dj)) * gw + Math.min(gw - 1, Math.max(0, i + di))) * 3 + k]; n++;
    }
    smooth[(j * gw + i) * 3 + k] = s / n;
  }
  const at = (x: number, y: number, k: number) => {
    const fx = Math.min(gw - 1, Math.max(0, x / tile - 0.5)), fy = Math.min(gh - 1, Math.max(0, y / tile - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1);
    const dx = fx - x0, dy = fy - y0;
    const v = (i: number, j: number) => smooth[(j * gw + i) * 3 + k];
    return (v(x0, y0) * (1 - dx) + v(x1, y0) * dx) * (1 - dy) + (v(x0, y1) * (1 - dx) + v(x1, y1) * dx) * dy;
  };
  const tone = [0, 1, 2].map((k) => {
    const values = Array.from({ length: gw * gh }, (_, i) => smooth[i * 3 + k]).sort((a, b) => a - b);
    return values[values.length >> 1];
  });
  return { at, tone };
}

/** Evens out the lighting, removes stains, lifts faded ink and sharpens. Changes pixels only. */
export function clean(px: Pixels, o: CleanOptions): void {
  const { data: d, width: w, height: h } = px;
  const { at, tone } = paperMap(px);
  const flatten = o.removeStains ? 1 : 0.35;
  const target = o.paper === "white" ? [255, 255, 255] : o.paper === "cream" ? [250, 243, 224] : tone;
  const base = { gentle: 1.08, standard: 1.3, deep: 1.6 }[o.strength];

  // How strong is the ink once the lighting is level? Faded pages get stretched toward full black.
  const hist = new Uint32Array(101);
  const sample = Math.max(1, Math.floor((w * h) / 120000));
  let counted = 0;
  for (let i = 0; i < w * h; i += sample) {
    const p = i * 4, x = i % w, y = (i - x) / w;
    let l = 0;
    for (let k = 0; k < 3; k++) l += Math.min(1, d[p + k] / Math.max(40, at(x, y, k))) / 3;
    hist[Math.round(l * 100)]++; counted++;
  }
  let acc = 0, ink = 100;
  for (let b = 0; b <= 100; b++) { acc += hist[b]; if (acc >= counted * 0.004) { ink = b; break; } }
  const strength = Math.max(0.05, 1 - ink / 100); // 1 = black ink, small = very faded
  const cap = { gentle: 1.5, standard: 2.6, deep: 4 }[o.strength];
  const gain = Math.min(cap, Math.max(base, 0.9 / strength));

  // Brightness of every pixel compared with the paper around it (1 = clean paper).
  const lit = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    let l = 0;
    for (let k = 0; k < 3; k++) l += Math.min(1, d[p + k] / Math.max(40, tone[k] * (1 - flatten) + at(x, y, k) * flatten)) / 3;
    lit[y * w + x] = l;
  }

  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    // Stain, shadow remnants and grain: pixels that are only slightly darker than a clean
    // neighbourhood become paper. Real ink (clearly darker, or part of a stroke) is untouched.
    let snap = 0;
    if (o.removeStains) {
      const own = lit[y * w + x];
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) { sum += lit[yy * w + xx]; n++; }
      }
      const mean = sum / n;
      snap = Math.min(1, Math.max(0, (own - 0.86) / 0.08));
      if (own > 0.75 && mean > 0.88) snap = 1;
    }
    const v = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const paper = Math.max(40, tone[k] * (1 - flatten) + at(x, y, k) * flatten);
      const light = Math.min(1, d[p + k] / paper);
      let out = 1 - (1 - light) * gain;
      out += (1 - out) * snap;
      v[k] = Math.max(0, Math.min(1, out));
    }
    const grey = 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2];
    for (let k = 0; k < 3; k++) {
      let c = o.colorMode === "original" ? v[k] : grey;
      if (o.colorMode === "bw") c = Math.min(1, Math.max(0, (grey - 0.6) * 5 + 0.5));
      d[p + k] = c * target[k];
    }
  }

  const amount = { gentle: 0, standard: 0.5, deep: 0.9 }[o.strength];
  if (amount) {
    const copy = d.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const p = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) {
        const avg = (copy[p + k - 4] + copy[p + k + 4] + copy[p + k - w * 4] + copy[p + k + w * 4]) / 4;
        d[p + k] = copy[p + k] + (copy[p + k] - avg) * amount;
      }
    }
  }
}
