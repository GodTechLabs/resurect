import { PDFDocument, rgb, degrees, StandardFonts, type PDFFont } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

export type ObjKind = "text" | "stroke" | "highlight" | "rect" | "circle" | "line" | "arrow" | "image";

/** All coordinates are in PDF points with the origin at the TOP-LEFT of the page. */
export interface PdfObj {
  id: string;
  page: number;
  kind: ObjKind;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  text?: string;
  size?: number;
  bold?: boolean;
  italic?: boolean;
  strokeWidth?: number;
  points?: { x: number; y: number }[];
  dataUrl?: string;
  opacity?: number;
}

export function hexToRgb(hex: string) {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  return {
    r: parseInt(full.slice(0, 2), 16) / 255,
    g: parseInt(full.slice(2, 4), 16) / 255,
    b: parseInt(full.slice(4, 6), 16) / 255,
  };
}

/** pdf.js detaches the buffer it is given, so always hand it its own copy. */
export async function openPdf(bytes: Uint8Array) {
  return pdfjsLib.getDocument({ data: bytes.slice() }).promise;
}

export async function renderThumbnails(
  doc: pdfjsLib.PDFDocumentProxy,
  max = 60,
  scale = 0.22
): Promise<string[]> {
  const out: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, max); i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.ceil(vp.width);
    c.height = Math.ceil(vp.height);
    await page.render({ canvasContext: c.getContext("2d")!, canvas: c, viewport: vp }).promise;
    out.push(c.toDataURL("image/jpeg", 0.7));
  }
  return out;
}

/** Full plain text of every page, via the PDF's own text layer. */
export async function extractAllText(doc: pdfjsLib.PDFDocumentProxy): Promise<string[]> {
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let last = 0;
    let line = "";
    const lines: string[] = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      const y = item.transform[5] as number;
      if (last && Math.abs(y - last) > 3) {
        lines.push(line.trimEnd());
        line = "";
      }
      line += item.str + (item.hasEOL ? "" : " ");
      last = y;
    }
    if (line.trim()) lines.push(line.trimEnd());
    pages.push(lines.join("\n"));
  }
  return pages;
}

export interface SearchHit {
  page: number;
  excerpt: string;
  index: number;
}

export function searchPages(pageTexts: string[], query: string, caseSensitive = false): SearchHit[] {
  if (!query.trim()) return [];
  const hits: SearchHit[] = [];
  const needle = caseSensitive ? query : query.toLowerCase();
  pageTexts.forEach((text, i) => {
    const hay = caseSensitive ? text : text.toLowerCase();
    let from = 0;
    for (;;) {
      const at = hay.indexOf(needle, from);
      if (at === -1) break;
      hits.push({
        page: i + 1,
        index: at,
        excerpt: text.slice(Math.max(0, at - 45), at + query.length + 45).replace(/\s+/g, " ").trim(),
      });
      from = at + needle.length;
      if (hits.length > 400) return;
    }
  });
  return hits;
}

/** Rasterise one page at high DPI — what OCR runs against. */
export async function pageToDataUrl(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNum: number,
  scale = 2.2
): Promise<string> {
  const page = await doc.getPage(pageNum);
  const vp = page.getViewport({ scale });
  const c = document.createElement("canvas");
  c.width = Math.ceil(vp.width);
  c.height = Math.ceil(vp.height);
  await page.render({ canvasContext: c.getContext("2d")!, canvas: c, viewport: vp }).promise;
  return c.toDataURL("image/png");
}

export async function ocrPage(
  dataUrl: string,
  lang: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  const Tesseract = (await import("tesseract.js")).default;
  const worker = await Tesseract.createWorker(lang, 1, {
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text") onProgress?.(Math.round(m.progress * 100));
    },
  });
  try {
    const { data } = await worker.recognize(dataUrl);
    return data.text;
  } finally {
    await worker.terminate();
  }
}

/* ────────────── document-level edits (all return new bytes) ────────────── */

export async function mutate(
  bytes: Uint8Array,
  fn: (doc: PDFDocument) => Promise<void> | void
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes.slice());
  await fn(doc);
  return doc.save();
}

export const rotatePage = (bytes: Uint8Array, page: number, delta: number) =>
  mutate(bytes, (doc) => {
    const p = doc.getPages()[page - 1];
    if (p) p.setRotation(degrees((p.getRotation().angle + delta + 360) % 360));
  });

export const duplicatePage = (bytes: Uint8Array, page: number) =>
  mutate(bytes, async (doc) => {
    const [copy] = await doc.copyPages(doc, [page - 1]);
    doc.insertPage(page, copy);
  });

export const deletePage = (bytes: Uint8Array, page: number) =>
  mutate(bytes, (doc) => {
    if (doc.getPageCount() > 1) doc.removePage(page - 1);
  });

export const movePage = (bytes: Uint8Array, from: number, to: number) =>
  mutate(bytes, async (doc) => {
    const count = doc.getPageCount();
    if (to < 1 || to > count || from === to) return;
    const [copy] = await doc.copyPages(doc, [from - 1]);
    doc.removePage(from - 1);
    doc.insertPage(to - 1, copy);
  });

export async function extractPages(bytes: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes.slice());
  const out = await PDFDocument.create();
  const copies = await out.copyPages(src, pages.map((p) => p - 1));
  copies.forEach((p) => out.addPage(p));
  return out.save();
}

export async function mergePdfs(a: Uint8Array, b: ArrayBuffer): Promise<Uint8Array> {
  const base = await PDFDocument.load(a.slice());
  const add = await PDFDocument.load(b);
  const copies = await base.copyPages(add, add.getPageIndices());
  copies.forEach((p) => base.addPage(p));
  return base.save();
}

export const addPageNumbers = (
  bytes: Uint8Array,
  position: "bottom-center" | "bottom-right" | "top-right",
  startAt = 1
) =>
  mutate(bytes, async (doc) => {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.getPages().forEach((p, i) => {
      const { width, height } = p.getSize();
      const label = String(i + startAt);
      const w = font.widthOfTextAtSize(label, 10);
      const pos =
        position === "bottom-center"
          ? { x: width / 2 - w / 2, y: 24 }
          : position === "bottom-right"
            ? { x: width - w - 40, y: 24 }
            : { x: width - w - 40, y: height - 34 };
      p.drawText(label, { ...pos, font, size: 10, color: rgb(0.35, 0.35, 0.35) });
    });
  });

export const addWatermark = (bytes: Uint8Array, text: string, color: string, opacity: number) =>
  mutate(bytes, async (doc) => {
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const { r, g, b } = hexToRgb(color);
    doc.getPages().forEach((p) => {
      const { width, height } = p.getSize();
      const size = Math.min(width, height) / (text.length * 0.42 || 6);
      const w = font.widthOfTextAtSize(text, size);
      p.drawText(text, {
        x: width / 2 - (w / 2) * 0.72,
        y: height / 2 - size / 2,
        font,
        size,
        color: rgb(r, g, b),
        opacity,
        rotate: degrees(45),
      });
    });
  });

/* ────────────── baking annotations into the PDF ────────────── */

async function pickFont(doc: PDFDocument, bold?: boolean, italic?: boolean): Promise<PDFFont> {
  const name =
    bold && italic
      ? StandardFonts.HelveticaBoldOblique
      : bold
        ? StandardFonts.HelveticaBold
        : italic
          ? StandardFonts.HelveticaOblique
          : StandardFonts.Helvetica;
  return doc.embedFont(name);
}

/** Burns every object onto its page. Y is flipped from top-left to PDF's bottom-left. */
export async function bakeObjects(bytes: Uint8Array, objs: PdfObj[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes.slice());
  const pages = doc.getPages();
  const fonts = new Map<string, PDFFont>();

  for (const o of objs) {
    const page = pages[o.page - 1];
    if (!page) continue;
    const H = page.getSize().height;
    const { r, g, b } = hexToRgb(o.color);
    const col = rgb(r, g, b);
    const flip = (y: number) => H - y;

    switch (o.kind) {
      case "text": {
        if (!o.text?.trim()) break;
        const key = `${o.bold ? "b" : ""}${o.italic ? "i" : ""}`;
        let font = fonts.get(key);
        if (!font) {
          font = await pickFont(doc, o.bold, o.italic);
          fonts.set(key, font);
        }
        const size = o.size ?? 14;
        o.text.split("\n").forEach((line, i) => {
          page.drawText(line, {
            x: o.x,
            y: flip(o.y) - size - i * size * 1.2,
            font,
            size,
            color: col,
          });
        });
        break;
      }
      case "highlight":
        page.drawRectangle({
          x: o.x,
          y: flip(o.y + o.h),
          width: o.w,
          height: o.h,
          color: col,
          opacity: o.opacity ?? 0.35,
        });
        break;
      case "rect":
        page.drawRectangle({
          x: o.x,
          y: flip(o.y + o.h),
          width: o.w,
          height: o.h,
          borderColor: col,
          borderWidth: o.strokeWidth ?? 2,
        });
        break;
      case "circle":
        page.drawEllipse({
          x: o.x + o.w / 2,
          y: flip(o.y + o.h / 2),
          xScale: Math.abs(o.w / 2),
          yScale: Math.abs(o.h / 2),
          borderColor: col,
          borderWidth: o.strokeWidth ?? 2,
        });
        break;
      case "line":
        page.drawLine({
          start: { x: o.x, y: flip(o.y) },
          end: { x: o.x + o.w, y: flip(o.y + o.h) },
          thickness: o.strokeWidth ?? 2,
          color: col,
        });
        break;
      case "arrow": {
        const x2 = o.x + o.w;
        const y2 = o.y + o.h;
        page.drawLine({
          start: { x: o.x, y: flip(o.y) },
          end: { x: x2, y: flip(y2) },
          thickness: o.strokeWidth ?? 2,
          color: col,
        });
        const ang = Math.atan2(y2 - o.y, x2 - o.x);
        const head = 10 + (o.strokeWidth ?? 2) * 2;
        [ang - Math.PI / 7, ang + Math.PI / 7].forEach((a) => {
          page.drawLine({
            start: { x: x2, y: flip(y2) },
            end: { x: x2 - head * Math.cos(a), y: flip(y2 - head * Math.sin(a)) },
            thickness: o.strokeWidth ?? 2,
            color: col,
          });
        });
        break;
      }
      case "stroke":
        if (!o.points || o.points.length < 2) break;
        for (let i = 1; i < o.points.length; i++) {
          page.drawLine({
            start: { x: o.points[i - 1].x, y: flip(o.points[i - 1].y) },
            end: { x: o.points[i].x, y: flip(o.points[i].y) },
            thickness: o.strokeWidth ?? 3,
            color: col,
          });
        }
        break;
      case "image": {
        if (!o.dataUrl) break;
        const isPng = o.dataUrl.startsWith("data:image/png");
        const raw = await fetch(o.dataUrl).then((res) => res.arrayBuffer());
        const img = isPng ? await doc.embedPng(raw) : await doc.embedJpg(raw);
        page.drawImage(img, { x: o.x, y: flip(o.y + o.h), width: o.w, height: o.h });
        break;
      }
    }
  }
  return doc.save();
}

export function downloadBytes(bytes: Uint8Array, filename: string, mime = "application/pdf") {
  const blob = new Blob([bytes.slice() as unknown as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function downloadText(text: string, filename: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** "1-3, 7, 10-12" → [1,2,3,7,10,11,12] */
export function parsePageRange(input: string, max: number): number[] {
  const out = new Set<number>();
  for (const part of input.split(",")) {
    const seg = part.trim();
    if (!seg) continue;
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(seg);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y);
      for (let i = a; i <= b; i++) if (i >= 1 && i <= max) out.add(i);
    } else {
      const n = Number(seg);
      if (n >= 1 && n <= max) out.add(n);
    }
  }
  return [...out].sort((a, b) => a - b);
}
