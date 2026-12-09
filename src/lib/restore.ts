import { supabase } from "@/lib/supabase";
import { clean, edgeColour, estimateSkew, findPage, type Pixels } from "@/lib/exact";
import { documentSummary, documentTargets, typicalSize, type DocOptions, type Metrics, type PageReport, type Tune } from "@/lib/normalize";

export interface RestoreOptions {
  mode: "gentle" | "standard" | "deep";
  colorMode: "original" | "grayscale" | "bw";
  paper: "white" | "original" | "cream";
  quality: "medium" | "high" | "max";
  orientation: "portrait" | "landscape" | "square";
  straighten: boolean;
  removeStains: boolean;
  removeHandMarks: boolean;
  enhancePhotos: boolean;
}
export type Settings = Omit<RestoreOptions, "orientation">;

export const DEFAULTS: Settings = {
  mode: "standard", colorMode: "original", paper: "white", quality: "high",
  straighten: true, removeStains: true, removeHandMarks: false, enhancePhotos: true,
};

export const PRESETS: { id: string; label: string; opts: Partial<Settings> }[] = [
  { id: "letter", label: "Old letter", opts: { mode: "deep", paper: "cream", colorMode: "original", removeStains: true, removeHandMarks: false } },
  { id: "receipt", label: "Faded receipt", opts: { mode: "deep", paper: "white", colorMode: "grayscale", removeStains: true } },
  { id: "cert", label: "Certificate / ID", opts: { mode: "standard", paper: "original", colorMode: "original", enhancePhotos: true, removeHandMarks: false } },
  { id: "copy", label: "Photocopy", opts: { mode: "standard", paper: "white", colorMode: "bw", removeStains: true, removeHandMarks: true } },
  { id: "vintage", label: "Keep vintage look", opts: { mode: "gentle", paper: "original", colorMode: "original", removeStains: false } },
];

/** What a loaded page turned out to be. "digital" pages already carry real, selectable text. */
export type PageKind = "scan" | "digital" | "photo";
export interface PageInput {
  name: string; blob: Blob; url: string; orientation: RestoreOptions["orientation"];
  kind?: PageKind;
  textChars?: number;      // characters of selectable text found in the PDF page
  embedded?: string;       // that text as HTML, used for editing instead of guessing from pixels
  scanScore?: number;      // 0-1 how scan-like the picture is (paper grain, uneven light, tilt-free text)
  readability?: number;    // 0-100 average OCR confidence, filled by checkEditability
  words?: number;          // words OCR could read
}

const orient = (w: number, h: number): PageInput["orientation"] =>
  w / h > 1.15 ? "landscape" : w / h < 0.87 ? "portrait" : "square";

export const toBlob = (c: HTMLCanvasElement, type = "image/png", q = 0.92) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not encode the page."))), type, q));

/** Draws an image on a white canvas, no larger than `max` on its long side. */
export async function toCanvas(src: string, max = 2200): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * k);
  c.height = Math.round(img.naturalHeight * k);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

async function page(name: string, c: HTMLCanvasElement, extra: Partial<PageInput> = {}): Promise<PageInput> {
  const blob = await toBlob(c);
  return { name, blob, url: URL.createObjectURL(blob), orientation: orient(c.width, c.height), ...extra };
}

/** How scan-like a picture is: noisy paper, uneven light or a non-white background. Digital renders are clean white. */
function scanScore(c: HTMLCanvasElement): number {
  const k = Math.min(1, 400 / Math.max(c.width, c.height));
  const t = document.createElement("canvas");
  t.width = Math.max(1, Math.round(c.width * k)); t.height = Math.max(1, Math.round(c.height * k));
  const x = t.getContext("2d", { willReadFrequently: true })!;
  x.drawImage(c, 0, 0, t.width, t.height);
  const d = x.getImageData(0, 0, t.width, t.height).data;
  const lum: number[] = [];
  for (let i = 0; i < d.length; i += 4) lum.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  const bright = lum.filter((v) => v > 150).sort((a, b) => a - b);
  if (bright.length < 50) return 0.5;
  const med = bright[bright.length >> 1];
  const spread = bright[Math.floor(bright.length * 0.9)] - bright[Math.floor(bright.length * 0.1)];
  const off = Math.max(0, 255 - med) / 40;           // paper that is not pure white
  const var_ = Math.min(1, spread / 25);               // grain and uneven light
  return Math.max(0, Math.min(1, 0.55 * var_ + 0.45 * Math.min(1, off)));
}

/** Turns PDF text items into simple paragraphs, keeping line breaks where the page has them. */
function embeddedHtml(items: { str: string; transform: number[]; hasEOL?: boolean }[]): string {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const lines: { y: number; text: string; size: number }[] = [];
  for (const it of items) {
    if (!it.str.trim() && !it.hasEOL) continue;
    const y = Math.round(it.transform[5] / 3), size = Math.abs(it.transform[3]) || 10;
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - y) <= 1) last.text += it.str;
    else lines.push({ y, text: it.str, size });
  }
  const body = lines.map((l) => l.size).sort((a, b) => a - b)[lines.length >> 1] || 10;
  return lines.filter((l) => l.text.trim()).map((l) => (l.size > body * 1.25 ? `<h2>${esc(l.text.trim())}</h2>` : `<p>${esc(l.text.trim())}</p>`)).join("");
}

async function fromPdf(file: File): Promise<PageInput[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  // Scans often use JBIG2/JPEG2000, which render blank without these assets.
  const doc = await pdfjs.getDocument({
    data: await file.arrayBuffer(), wasmUrl: "/pdfjs/wasm/", cMapUrl: "/pdfjs/cmaps/", cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/", iccUrl: "/pdfjs/iccs/",
  }).promise;
  const out: PageInput[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, 30); i++) {
    const p = await doc.getPage(i);
    const base = p.getViewport({ scale: 1 });
    const viewport = p.getViewport({ scale: 2000 / Math.max(base.width, base.height) });
    const c = document.createElement("canvas");
    c.width = Math.round(viewport.width);
    c.height = Math.round(viewport.height);
    await p.render({ canvas: c, viewport, background: "#fff" }).promise;
    let chars = 0, embedded = "";
    try {
      const tc = await p.getTextContent();
      chars = tc.items.reduce((n, it) => n + ("str" in it ? it.str.trim().length : 0), 0);
      if (chars >= 25) embedded = embeddedHtml(tc.items.filter((it) => "str" in it) as never);
    } catch { /* no text layer */ }
    out.push(await page(`${file.name.replace(/\.pdf$/i, "")} page ${i}`, c, {
      kind: chars >= 25 ? "digital" : "scan", textChars: chars, embedded: embedded || undefined, scanScore: scanScore(c),
    }));
  }
  return out;
}

export async function loadFiles(files: File[]): Promise<{ pages: PageInput[]; errors: string[] }> {
  const pages: PageInput[] = [];
  const errors: string[] = [];
  for (const f of files) {
    try {
      if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") pages.push(...(await fromPdf(f)));
      else {
        const url = URL.createObjectURL(f);
        try { const c = await toCanvas(url); pages.push(await page(f.name.replace(/\.[^.]+$/, ""), c, { kind: "photo", scanScore: scanScore(c) })); }
        finally { URL.revokeObjectURL(url); }
      }
    } catch {
      errors.push(`"${f.name}" could not be opened. Use a PDF, JPG or PNG.`);
    }
  }
  return { pages, errors };
}

/* ───────── AI engine (server) ───────── */

const endpoint = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/resurect-restore`;

async function call(init?: RequestInit) {
  const { data: { session } } = await supabase.auth.getSession();
  return fetch(endpoint, {
    ...init,
    headers: { Authorization: `Bearer ${session?.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY },
  });
}

const errorOf = async (res: Response) =>
  new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Restoration failed. Please try again.");

export async function aiAvailable(): Promise<boolean> {
  try {
    const res = await call();
    return res.ok && !!(await res.json()).configured;
  } catch { return false; }
}

export async function aiRestore(image: Blob, options: RestoreOptions, onPartial: (src: string) => void): Promise<string> {
  const fd = new FormData();
  fd.append("image", image, "page.png");
  fd.append("options", JSON.stringify(options));
  const res = await call({ method: "POST", body: fd });
  if (!res.ok || !res.body) throw await errorOf(res);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let final = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf = (buf + dec.decode(value, { stream: true })).replace(/\r\n/g, "\n");
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const data = buf.slice(0, i).split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      buf = buf.slice(i + 2);
      if (!data || data === "[DONE]") continue;
      const ev = JSON.parse(data) as { type?: string; b64_json?: string; error?: { message?: string } };
      if (ev.error || ev.type === "error") throw new Error(ev.error?.message ?? "Restoration failed.");
      if (!ev.b64_json) continue;
      const src = `data:image/png;base64,${ev.b64_json}`;
      if (ev.type?.endsWith("completed")) final = src;
      else onPartial(src);
    }
  }
  if (!final) throw new Error("The restoration didn't finish. Please try again.");
  return final;
}

export async function aiTranscribe(image: Blob): Promise<string> {
  const fd = new FormData();
  fd.append("task", "transcribe");
  fd.append("image", image, "page.jpg");
  const res = await call({ method: "POST", body: fd });
  if (!res.ok) throw await errorOf(res);
  return ((await res.json()) as { html: string }).html;
}

/* ───────── Exact engine (on this device, only adjusts pixels) ───────── */

function turned(c: HTMLCanvasElement, deg: number, fill: string) {
  const t = (deg * Math.PI) / 180, cos = Math.abs(Math.cos(t)), sin = Math.abs(Math.sin(t));
  const out = document.createElement("canvas");
  out.width = Math.round(c.width * cos + c.height * sin);
  out.height = Math.round(c.width * sin + c.height * cos);
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate(t);
  ctx.drawImage(c, -c.width / 2, -c.height / 2);
  return out;
}

export async function exactRestore(src: string, o: Settings): Promise<string> {
  let c = await toCanvas(src, o.quality === "medium" ? 1600 : o.quality === "high" ? 2200 : 3000);
  const read = (cv: HTMLCanvasElement) => {
    const ctx = cv.getContext("2d", { willReadFrequently: true })!;
    return ctx.getImageData(0, 0, cv.width, cv.height);
  };

  if (o.straighten) {
    const tilt = estimateSkew(read(c));
    if (tilt) {
      const [r, g, b] = edgeColour(read(c));
      c = turned(c, -tilt, `rgb(${r},${g},${b})`);
    }
    const box = findPage(read(c));
    if (box) {
      const cropped = document.createElement("canvas");
      cropped.width = box.w;
      cropped.height = box.h;
      cropped.getContext("2d")!.drawImage(c, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
      c = cropped;
    }
  }

  const img = read(c);
  clean(img, { strength: o.mode, colorMode: o.colorMode, paper: o.paper, removeStains: o.removeStains });
  c.getContext("2d")!.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
}

/* ───────── on-device text recognition ───────── */

export async function ocrPages(srcs: string[], onProgress: (m: string) => void, onQuality?: (i: number, confidence: number, words: number) => void): Promise<string[]> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng");
  try {
    const out: string[] = [];
    for (const [i, src] of srcs.entries()) {
      onProgress(`Reading page ${i + 1} of ${srcs.length}…`);
      const { data } = await worker.recognize(src, {}, { blocks: true });
      const words = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)));
      const kept = words.filter((w) => w.text.trim() && w.confidence > 20);
      onQuality?.(i, kept.length ? kept.reduce((n, w) => n + w.confidence, 0) / kept.length : 0, kept.length);
      out.push(layoutHtml(kept));
    }
    return out;
  } finally { await worker.terminate(); }
}

type Word = { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } };

/** Rebuilds headings, paragraphs and tables from where each word sits on the page. */
function layoutHtml(words: Word[]): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const mid = (w: Word) => (w.bbox.y0 + w.bbox.y1) / 2;
  const heights = words.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b);
  const typical = heights[Math.floor(heights.length / 2)] || 1;

  const rows: Word[][] = [];
  for (const w of [...words].sort((a, b) => mid(a) - mid(b))) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(mid(w) - mid(row[0])) < typical * 0.6) row.push(w);
    else rows.push([w]);
  }
  const lines = rows.map((row) => {
    row.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    const cells: { x0: number; x1: number; text: string }[] = [];
    for (const w of row) {
      const last = cells[cells.length - 1];
      if (last && w.bbox.x0 - last.x1 < typical * 1.5) { last.text += ` ${w.text}`; last.x1 = w.bbox.x1; }
      else cells.push({ x0: w.bbox.x0, x1: w.bbox.x1, text: w.text });
    }
    const y0 = Math.min(...row.map((w) => w.bbox.y0)), y1 = Math.max(...row.map((w) => w.bbox.y1));
    return { cells, y0, y1 };
  });

  let html = "";
  let para: string[] = [];
  let bottom = 0;
  const flush = () => { if (para.length) html += `<p>${para.join("<br>")}</p>`; para = []; };
  for (let i = 0; i < lines.length; i++) {
    let end = i;
    while (end < lines.length && lines[end].cells.length > 1) end++;
    if (end - i > 1) {
      flush();
      const block = lines.slice(i, end);
      const columns: { x0: number; x1: number }[] = [];
      for (const c of block.flatMap((l) => l.cells).sort((a, b) => a.x0 - b.x0)) {
        const last = columns[columns.length - 1];
        if (last && c.x0 <= last.x1) last.x1 = Math.max(last.x1, c.x1);
        else columns.push({ x0: c.x0, x1: c.x1 });
      }
      html += "<table><tbody>" + block.map((l) => "<tr>" + columns.map((col) =>
        `<td><p>${esc(l.cells.filter((c) => c.x0 >= col.x0 && c.x0 <= col.x1).map((c) => c.text).join(" "))}</p></td>`).join("") + "</tr>").join("") + "</tbody></table>";
      i = end - 1;
      continue;
    }
    const line = lines[i];
    const text = line.cells.map((c) => esc(c.text)).join("&emsp;&emsp;");
    if (line.y1 - line.y0 > typical * 1.6 && text.length < 80 && /\p{L}{3}/u.test(text)) { flush(); html += `<h2>${text}</h2>`; }
    else {
      if (line.y0 - bottom > typical * 0.9) flush();
      para.push(text);
    }
    bottom = line.y1;
  }
  flush();
  return html;
}

/* ───────── document engine: measures every page, then treats them all alike ───────── */

export type { PageReport, Tune };
export { DEFAULT_TUNE, suggestTune } from "@/lib/normalize";
export type PageSize = "keep" | "first" | "typical";
export type DocScale = 1 | 1.5 | 2;

/** A page as a canvas, straightened and cropped like Exact mode when asked. */
async function prepared(src: string, max: number, straighten: boolean): Promise<HTMLCanvasElement> {
  let c = await toCanvas(src, max);
  if (straighten) {
    const read = (cv: HTMLCanvasElement) => cv.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, cv.width, cv.height);
    const tilt = estimateSkew(read(c));
    if (tilt) {
      const [r, g, b] = edgeColour(read(c));
      c = turned(c, -tilt, `rgb(${r},${g},${b})`);
    }
    const box = findPage(read(c));
    if (box) {
      const cropped = document.createElement("canvas");
      cropped.width = box.w;
      cropped.height = box.h;
      cropped.getContext("2d")!.drawImage(c, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
      c = cropped;
    }
  }
  return c;
}

/** A page turned a quarter turn clockwise, as a new input (the original file is never touched). */
export async function rotatedPage(p: PageInput): Promise<PageInput> {
  const src = await toCanvas(p.url, 6000);
  const c = document.createElement("canvas");
  c.width = src.height;
  c.height = src.width;
  const ctx = c.getContext("2d")!;
  ctx.translate(c.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(src, 0, 0);
  const blob = await toBlob(c);
  return { name: p.name, blob, url: URL.createObjectURL(blob), orientation: orient(c.width, c.height) };
}

/** A worker that does the pixel work off the main thread. Close it when finished. */
function openWorker() {
  const worker = new Worker(new URL("./normalize.worker.ts", import.meta.url), { type: "module" });
  let job = 0;
  const call = <T,>(msg: Record<string, unknown>, transfer: Transferable[] = []) => new Promise<T>((resolve, reject) => {
    const id = ++job;
    const on = (e: MessageEvent) => {
      if (e.data.id !== id) return;
      worker.removeEventListener("message", on);
      if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data as T);
    };
    worker.addEventListener("message", on);
    worker.postMessage({ ...msg, id }, transfer);
  });
  return { call, close: () => worker.terminate() };
}

const grab = (c: HTMLCanvasElement): Pixels => {
  const im = c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
  return { data: im.data, width: im.width, height: im.height };
};
const canvasOf = (px: Pixels) => {
  const c = document.createElement("canvas");
  c.width = px.width;
  c.height = px.height;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
  return c;
};

/** Measures every page (used for suggestions, and as pass 1 of the normalization). */
export async function profileDocument(srcs: string[], straighten: boolean, onStatus: (m: string) => void = () => {}): Promise<Metrics[]> {
  const w = openWorker();
  try {
    const out: Metrics[] = [];
    for (const [i, src] of srcs.entries()) {
      onStatus(`Measuring page ${i + 1} of ${srcs.length}…`);
      const px = grab(await prepared(src, 1000, straighten));
      out.push((await w.call<{ metrics: Metrics }>({ type: "profile", px }, [px.data.buffer])).metrics);
    }
    return out;
  } finally { w.close(); }
}

export interface DocExtras { trim: number; size: PageSize }

/**
 * Document-wide normalization. Pass 1 measures every page. Pass 2 treats each page with the same
 * targets, so pages scanned under different light, on different paper, look like one document.
 * Pass 3 (optional) gives every page the same dimensions. Heavy work runs in a Web Worker.
 * Pixels only: no AI, no text reading, nothing redrawn.
 */
export async function normalizeDocument(
  srcs: string[], o: Settings, scale: DocScale, tune: Partial<Tune>, extra: DocExtras,
  onStatus: (m: string) => void,
  onPage: (index: number, url: string, report: PageReport) => void,
): Promise<{ summary: string[]; reports: PageReport[] }> {
  const opts: DocOptions = {
    strength: o.mode, paper: o.paper, colorMode: o.colorMode, removeStains: o.removeStains, denoise: true, sharpen: true, scale, tune, trim: extra.trim,
  };
  const w = openWorker();
  try {
    const profiles = await profileDocument(srcs, o.straighten, onStatus);
    const targets = documentTargets(profiles, opts);
    const max = o.quality === "medium" ? 1600 : o.quality === "high" ? 2200 : 3000;
    const reports: PageReport[] = [];
    const done: { px: Pixels }[] = [];
    for (const [i, src] of srcs.entries()) {
      onStatus(`Normalizing page ${i + 1} of ${srcs.length}…`);
      const px = grab(await prepared(src, max, o.straighten));
      const out = await w.call<{ px: Pixels; report: PageReport }>({ type: "normalize", px, targets, opts }, [px.data.buffer]);
      reports.push(out.report);
      done.push({ px: out.px });
      onPage(i, canvasOf(out.px).toDataURL("image/png"), out.report);
    }
    const summary = documentSummary(reports, targets, opts);
    if (extra.size !== "keep" && done.length > 1) {
      const dims = done.map((d) => ({ width: d.px.width, height: d.px.height }));
      const goal = extra.size === "first" ? dims[0] : typicalSize(dims);
      const paper = targets.paper.map(Math.round) as [number, number, number];
      for (const [i, d] of done.entries()) {
        onStatus(`Matching page size ${i + 1} of ${done.length}…`);
        const px = { data: new Uint8ClampedArray(d.px.data), width: d.px.width, height: d.px.height };
        const fitted = await w.call<{ px: Pixels }>({ type: "fit", px, width: goal.width, height: goal.height, paper }, [px.data.buffer]);
        onPage(i, canvasOf(fitted.px).toDataURL("image/png"), reports[i]);
      }
      summary.push(`Every page was fitted to the same size (${goal.width}×${goal.height}) without cropping.`);
    }
    const blanks = reports.map((r, i) => (r.blank ? i + 1 : 0)).filter(Boolean);
    if (blanks.length) summary.push(`Looks blank: page${blanks.length > 1 ? "s" : ""} ${blanks.join(", ")}. You can leave them out of the download.`);
    return { summary, reports };
  } finally {
    w.close();
  }
}

/* ───────── scan detection ───────── */

export interface ScanAssessment {
  tone: "info" | "warn" | "good";
  headline: string;
  details: string[];
  needsOcr: number;      // pages with no selectable text
  digital: number;       // pages that already have real text
  lowReadability: number[]; // 1-based pages OCR could barely read
}

/** Reads what the loaded pages are and what that means for editing, in plain words. */
export function assessScan(pages: PageInput[]): ScanAssessment | null {
  if (!pages.length) return null;
  const scans = pages.filter((p) => p.kind !== "digital");
  const digital = pages.length - scans.length;
  const checked = scans.filter((p) => p.readability !== undefined);
  const low = pages.flatMap((p, i) => (p.kind !== "digital" && p.readability !== undefined && p.readability < 60 ? [i + 1] : []));
  const details: string[] = [];
  const faint = scans.filter((p) => (p.scanScore ?? 0) > 0.55).length;
  if (faint) details.push(`${faint} page${faint > 1 ? "s show" : " shows"} typical scan signs: grain, uneven light or off-white paper.`);
  if (digital) details.push(`${digital} page${digital > 1 ? "s have" : " has"} real selectable text, so editing uses that text exactly, with no guessing from pixels.`);
  if (checked.length) {
    const avg = Math.round(checked.reduce((n, p) => n + (p.readability ?? 0), 0) / checked.length);
    details.push(`Reading check: ${avg}% average confidence across ${checked.length} page${checked.length > 1 ? "s" : ""}.`);
  }
  if (low.length) details.push(`Page${low.length > 1 ? "s" : ""} ${low.join(", ")} read poorly. Run the Document engine first (try 2×), then edit.`);
  if (scans.length && !checked.length) details.push("Press Check editability to see how well each page can be read before you edit.");
  if (!scans.length) return { tone: "good", headline: "Real text found. This file is already editable.", details, needsOcr: 0, digital, lowReadability: low };
  const headline = digital
    ? `Mixed file: ${scans.length} scanned page${scans.length > 1 ? "s" : ""} and ${digital} digital`
    : scans.every((p) => p.kind === "photo")
      ? `${scans.length > 1 ? "These are pictures" : "This is a picture"}, not text`
      : `Scanned document: ${scans.length} page${scans.length > 1 ? "s" : ""} with no selectable text`;
  return { tone: low.length ? "warn" : "info", headline, details, needsOcr: scans.length, digital, lowReadability: low };
}
