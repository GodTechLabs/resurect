import { supabase } from "@/lib/supabase";
import { clean, edgeColour, estimateSkew, findPage } from "@/lib/exact";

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

export interface PageInput { name: string; blob: Blob; url: string; orientation: RestoreOptions["orientation"] }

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

async function page(name: string, c: HTMLCanvasElement): Promise<PageInput> {
  const blob = await toBlob(c);
  return { name, blob, url: URL.createObjectURL(blob), orientation: orient(c.width, c.height) };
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
    out.push(await page(`${file.name.replace(/\.pdf$/i, "")} page ${i}`, c));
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
        try { pages.push(await page(f.name.replace(/\.[^.]+$/, ""), await toCanvas(url))); }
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

export async function ocrPages(srcs: string[], onProgress: (m: string) => void): Promise<string[]> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng");
  try {
    const out: string[] = [];
    for (const [i, src] of srcs.entries()) {
      onProgress(`Reading page ${i + 1} of ${srcs.length}…`);
      const { data } = await worker.recognize(src, {}, { blocks: true });
      const words = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)));
      out.push(layoutHtml(words.filter((w) => w.text.trim() && w.confidence > 20)));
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
