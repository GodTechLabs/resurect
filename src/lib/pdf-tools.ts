import {
  PDFDocument, rgb, degrees, StandardFonts, PDFName, PDFString, PDFArray,
  pushGraphicsState, popGraphicsState, concatTransformationMatrix,
  type PDFFont, type PDFPage,
} from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

export type ObjKind =
  | "text" | "stroke" | "highlight" | "rect" | "circle" | "line" | "arrow"
  | "image" | "note" | "stamp" | "link" | "redact" | "cover";

/** All coordinates are in PDF points with the origin at the TOP-LEFT of the page. */
export type FontName = "sans" | "serif" | "mono";

export interface PdfObj {
  font?: FontName;
  /** Ties retyped text to the patch covering the printed words. */
  group?: string;
  /** Where the printed words sat, for left / centre / right alignment. */
  box?: { x: number; w: number };
  /** What the retyped text looked like before any change. */
  original?: string;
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
  href?: string;
}

/** Attaches a real clickable URI annotation to a page. */
function addLinkAnnotation(doc: PDFDocument, page: PDFPage, rect: [number, number, number, number], url: string) {
  const annot = doc.context.register(
    doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: rect,
      Border: [0, 0, 0],
      F: 4,
      A: doc.context.obj({ Type: "Action", S: "URI", URI: PDFString.of(url) }),
    })
  );
  const key = PDFName.of("Annots");
  const existing = page.node.get(key);
  if (existing instanceof PDFArray) existing.push(annot);
  else page.node.set(key, doc.context.obj([annot]));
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

export type PdfOpenReason = "password" | "wrong-password" | "corrupt" | "empty" | "unknown";

export class PdfOpenError extends Error {
  reason: PdfOpenReason;
  hint?: string;
  constructor(message: string, reason: PdfOpenReason, hint?: string) {
    super(message);
    this.name = "PdfOpenError";
    this.reason = reason;
    this.hint = hint;
  }
}

/**
 * pdf.js detaches the buffer it is given, so always hand it its own copy.
 * Translates pdf.js's internal exceptions into something we can show a user.
 */
export async function openPdf(bytes: Uint8Array, password?: string) {
  if (!bytes.length) {
    throw new PdfOpenError("The file is empty.", "empty", "Nothing was stored for this document.");
  }
  // A PDF must start with %PDF- (allow a little leading junk, as readers do).
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  if (!head.includes("%PDF-")) {
    const looksLikeJson = head.trimStart().startsWith("{");
    throw new PdfOpenError(
      looksLikeJson ? "The server returned an error instead of the file." : "This file is not a PDF.",
      "corrupt",
      looksLikeJson ? "The download link may have expired — reload the page." : `It starts with "${head.slice(0, 24).replace(/[^\x20-\x7e]/g, "·")}".`
    );
  }
  try {
    return await pdfjsLib.getDocument({ data: bytes.slice(), password }).promise;
  } catch (e) {
    const err = e as { name?: string; code?: number; message?: string };
    if (err.name === "PasswordException") {
      throw err.code === 2
        ? new PdfOpenError("That password was not accepted.", "wrong-password")
        : new PdfOpenError("This PDF is password protected.", "password");
    }
    throw new PdfOpenError(
      err.message || "This PDF could not be read.",
      "corrupt",
      "The file may be damaged. Try Repair."
    );
  }
}

/** Last resort for a damaged file: let pdf-lib rebuild the object table. */
export async function repairPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes.slice(), {
    ignoreEncryption: true,
    throwOnInvalidObject: false,
    updateMetadata: false,
  });
  return doc.save({ useObjectStreams: true });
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

export interface TextLine {
  x: number; y: number; w: number; h: number; baseline: number; size: number;
  text: string; paper: string; ink: string;
  /** The patch that hides the printed words, stretched to take in every letter edge. */
  cover: { x: number; y: number; w: number; h: number };
}

/** Finds each printed line on a page image, with the colours needed to retype it. Units are PDF points. */
export async function detectLines(dataUrl: string, scale: number, lang: string): Promise<TextLine[]> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);

  const colours = (x: number, y: number, w: number, h: number) => {
    const d = ctx.getImageData(x, y, Math.max(1, w), Math.max(1, h)).data;
    const px: number[][] = [];
    for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
    px.sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]);
    const hex = (c: number[]) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
    // paper is the common light shade, ink the common dark one
    return { paper: hex(px[Math.floor(px.length * 0.8)]), ink: hex(px[Math.floor(px.length * 0.04)]) };
  };

  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const lum = (x: number, y: number) => {
    const i = (y * canvas.width + x) * 4;
    return (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
  };
  /** Grows a word box until no letter ink touches its edges, stopping short of ruled lines. */
  const inkBox = (x0: number, y0: number, x1: number, y1: number, paper: string) => {
    const dark = parseInt(paper.slice(1, 3), 16) - 50;
    const max = Math.round((y1 - y0) * 0.25);
    const box = { x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(canvas.width - 1, x1), y1: Math.min(canvas.height - 1, y1) };
    const isLetter = (fixed: number, from: number, to: number, row: boolean) => {
      let n = 0;
      for (let v = from; v <= to; v++) if (lum(row ? v : fixed, row ? fixed : v) < dark) n++;
      return n > 0 && n < (to - from) * 0.7;
    };
    for (let i = 0; i < max && box.y0 > 0 && isLetter(box.y0 - 1, box.x0, box.x1, true); i++) box.y0--;
    for (let i = 0; i < max && box.y1 < canvas.height - 1 && isLetter(box.y1 + 1, box.x0, box.x1, true); i++) box.y1++;
    for (let i = 0; i < max && box.x0 > 0 && isLetter(box.x0 - 1, box.y0, box.y1, false); i++) box.x0--;
    for (let i = 0; i < max && box.x1 < canvas.width - 1 && isLetter(box.x1 + 1, box.y0, box.y1, false); i++) box.x1++;
    return { x: (box.x0 - 2) / scale, y: (box.y0 - 2) / scale, w: (box.x1 - box.x0 + 4) / scale, h: (box.y1 - box.y0 + 4) / scale };
  };

  const Tesseract = (await import("tesseract.js")).default;
  const worker = await Tesseract.createWorker(lang, 1);
  try {
    const { data } = await worker.recognize(dataUrl, {}, { blocks: true });
    const measure = document.createElement("canvas").getContext("2d")!;
    measure.font = "100px Helvetica, Arial, sans-serif";
    return (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
      .filter((l) => l.text.trim() && l.confidence > 30)
      .flatMap((l) => {
        const gap = (l.bbox.y1 - l.bbox.y0) * 0.8;
        const groups: (typeof l.words)[] = [];
        for (const word of l.words) {
          const last = groups[groups.length - 1];
          if (last && word.bbox.x0 - last[last.length - 1].bbox.x1 < gap) last.push(word);
          else groups.push([word]);
        }
        return groups.map((words) => ({
          baseline: l.baseline,
          text: words.map((w) => w.text).join(" "),
          bbox: { x0: words[0].bbox.x0, x1: words[words.length - 1].bbox.x1, y0: l.bbox.y0, y1: l.bbox.y1 },
        }));
      })
      .map((l) => {
        const { x0, y0, x1, y1 } = l.bbox;
        const text = l.text.trim();
        const h = (y1 - y0) / scale, w = (x1 - x0) / scale;
        const fitted = (w * 100) / (measure.measureText(text).width || 1);
        const shades = colours(x0, y0, x1 - x0, y1 - y0);
        return {
          x: x0 / scale, y: y0 / scale, w, h, text,
          baseline: (l.baseline?.y0 ?? y1 - (y1 - y0) * 0.22) / scale,
          size: Math.min(h * 1.3, Math.max(h * 0.6, fitted)),
          ...shades,
          cover: inkBox(x0, y0, x1, y1, shades.paper),
        };
      });
  } finally {
    await worker.terminate();
  }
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

/**
 * The page as the reader sees it: rotated and cropped. `matrix` maps that space
 * (origin bottom-left, size width x height) into the PDF's own coordinates.
 */
function displaySpace(page: PDFPage) {
  const m = page.getMediaBox(), c = page.getCropBox();
  const x0 = Math.max(m.x, c.x), y0 = Math.max(m.y, c.y);
  const w = Math.min(m.x + m.width, c.x + c.width) - x0, h = Math.min(m.y + m.height, c.y + c.height) - y0;
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  type M = [number, number, number, number, number, number];
  const matrix: M =
    angle === 90 ? [0, 1, -1, 0, x0 + w, y0]
      : angle === 180 ? [-1, 0, 0, -1, x0 + w, y0 + h]
        : angle === 270 ? [0, -1, 1, 0, x0, y0 + h]
          : [1, 0, 0, 1, x0, y0];
  const side = angle === 90 || angle === 270;
  return { angle, matrix, width: side ? h : w, height: side ? w : h };
}

/** Runs pdf-lib drawing calls in display coordinates. */
function inDisplaySpace(page: PDFPage, draw: (width: number, height: number) => void) {
  const { matrix, width, height } = displaySpace(page);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix));
  draw(width, height);
  page.pushOperators(popGraphicsState());
}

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
    doc.getPages().forEach((p, i) => inDisplaySpace(p, (width, height) => {
      const label = String(i + startAt);
      const w = font.widthOfTextAtSize(label, 10);
      const pos =
        position === "bottom-center"
          ? { x: width / 2 - w / 2, y: 24 }
          : position === "bottom-right"
            ? { x: width - w - 40, y: 24 }
            : { x: width - w - 40, y: height - 34 };
      p.drawText(label, { ...pos, font, size: 10, color: rgb(0.35, 0.35, 0.35) });
    }));
  });

/** Trims the visible area. Inset values are points taken off each edge. */
export const cropPages = (
  bytes: Uint8Array,
  pages: number[],
  inset: { top: number; right: number; bottom: number; left: number }
) =>
  mutate(bytes, (doc) => {
    const all = doc.getPages();
    for (const n of pages) {
      const p = all[n - 1];
      if (!p) continue;
      const { angle } = displaySpace(p);
      const { top: t, right: r, bottom: b, left: l } = inset;
      // which screen edge each of the PDF's own edges currently is
      const [left, bottom, right, top] =
        angle === 90 ? [t, l, b, r] : angle === 180 ? [r, t, l, b] : angle === 270 ? [b, r, t, l] : [l, b, r, t];
      const m = p.getMediaBox();
      p.setCropBox(m.x + left, m.y + bottom, Math.max(20, m.width - left - right), Math.max(20, m.height - bottom - top));
    }
  });

export const resetCrop = (bytes: Uint8Array) =>
  mutate(bytes, (doc) => {
    doc.getPages().forEach((p) => {
      const { width, height } = p.getSize();
      p.setCropBox(0, 0, width, height);
    });
  });

/** Lossless re-save: object streams on, metadata dropped. */
export async function optimisePdf(bytes: Uint8Array): Promise<{ bytes: Uint8Array; saved: number }> {
  const doc = await PDFDocument.load(bytes.slice(), { updateMetadata: false });
  doc.setTitle(""); doc.setAuthor(""); doc.setSubject("");
  doc.setKeywords([]); doc.setProducer(""); doc.setCreator("");
  const out = await doc.save({ useObjectStreams: true });
  return { bytes: out, saved: Math.max(0, bytes.length - out.length) };
}

/** Rasterise a page for "export as image" / "convert to PNG". */
export async function pageToBlob(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNum: number,
  scale: number,
  type: "image/png" | "image/jpeg"
): Promise<Blob> {
  const page = await doc.getPage(pageNum);
  const vp = page.getViewport({ scale });
  const c = document.createElement("canvas");
  c.width = Math.ceil(vp.width);
  c.height = Math.ceil(vp.height);
  const ctx = c.getContext("2d")!;
  if (type === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
  }
  await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise;
  return new Promise((res) => c.toBlob((b) => res(b!), type, 0.92));
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export const addWatermark = (bytes: Uint8Array, text: string, color: string, opacity: number) =>
  mutate(bytes, async (doc) => {
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const { r, g, b } = hexToRgb(color);
    doc.getPages().forEach((p) => inDisplaySpace(p, (width, height) => {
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
    }));
  });

/* ────────────── baking annotations into the PDF ────────────── */

/** Greedy word wrap against a measured font. */
export function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out.filter((l, i, a) => l || i < a.length - 1);
}

async function pickFont(doc: PDFDocument, bold?: boolean, italic?: boolean, font: FontName = "sans"): Promise<PDFFont> {
  const F = StandardFonts;
  // regular, bold, italic, bold italic
  const family = {
    sans: [F.Helvetica, F.HelveticaBold, F.HelveticaOblique, F.HelveticaBoldOblique],
    serif: [F.TimesRoman, F.TimesRomanBold, F.TimesRomanItalic, F.TimesRomanBoldItalic],
    mono: [F.Courier, F.CourierBold, F.CourierOblique, F.CourierBoldOblique],
  }[font];
  return doc.embedFont(family[(bold ? 1 : 0) + (italic ? 2 : 0)]);
}

/** Burns every object onto its page. Y is flipped from top-left to PDF's bottom-left. */
export async function bakeObjects(bytes: Uint8Array, objs: PdfObj[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes.slice());
  const pages = doc.getPages();
  const fonts = new Map<string, PDFFont>();

  for (const o of objs) {
    const page = pages[o.page - 1];
    if (!page) continue;
    const { matrix, height: H } = displaySpace(page);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix));
    const { r, g, b } = hexToRgb(o.color);
    const col = rgb(r, g, b);
    const flip = (y: number) => H - y;

    switch (o.kind) {
      case "cover":
        page.drawRectangle({ x: o.x, y: flip(o.y + o.h), width: o.w, height: o.h, color: col });
        break;
      case "text": {
        if (!o.text?.trim()) break;
        const key = `${o.font ?? "sans"}${o.bold ? "b" : ""}${o.italic ? "i" : ""}`;
        let font = fonts.get(key);
        if (!font) {
          font = await pickFont(doc, o.bold, o.italic, o.font);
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
      case "redact":
        // Painted here; flattenToImages() below is what removes the content underneath.
        page.drawRectangle({ x: o.x, y: flip(o.y + o.h), width: o.w, height: o.h, color: rgb(0, 0, 0) });
        break;
      case "note": {
        const side = 18;
        page.drawRectangle({
          x: o.x, y: flip(o.y + side), width: side, height: side,
          color: col, opacity: 0.92, borderColor: rgb(0, 0, 0), borderWidth: 0.5,
        });
        let noteFont = fonts.get("b");
        if (!noteFont) { noteFont = await pickFont(doc, true); fonts.set("b", noteFont); }
        page.drawText("!", { x: o.x + 7, y: flip(o.y + side) + 5, font: noteFont, size: 10, color: rgb(0.1, 0.1, 0.1) });
        if (o.text?.trim()) {
          let body = fonts.get("");
          if (!body) { body = await pickFont(doc); fonts.set("", body); }
          const lines = wrapText(o.text, body, 9, 200);
          const boxH = lines.length * 11 + 8;
          page.drawRectangle({
            x: o.x + side + 4, y: flip(o.y + boxH), width: 208, height: boxH,
            color: col, opacity: 0.25, borderColor: col, borderWidth: 0.5,
          });
          lines.forEach((ln, i) => {
            page.drawText(ln, {
              x: o.x + side + 8, y: flip(o.y) - 11 - i * 11,
              font: body!, size: 9, color: rgb(0.1, 0.1, 0.1),
            });
          });
        }
        break;
      }
      case "stamp": {
        if (!o.text?.trim()) break;
        let sf = fonts.get("b");
        if (!sf) { sf = await pickFont(doc, true); fonts.set("b", sf); }
        const size = o.size ?? 22;
        const tw = sf.widthOfTextAtSize(o.text, size);
        const padX = 14, padY = 9;
        page.drawRectangle({
          x: o.x, y: flip(o.y + size + padY * 2), width: tw + padX * 2, height: size + padY * 2,
          borderColor: col, borderWidth: 2.5, color: col, opacity: 0.1,
        });
        page.drawText(o.text, {
          x: o.x + padX, y: flip(o.y + size + padY) + padY * 0.4,
          font: sf, size, color: col,
        });
        break;
      }
      case "link": {
        if (!o.href) break;
        page.drawRectangle({
          x: o.x, y: flip(o.y + o.h), width: o.w, height: o.h,
          borderColor: col, borderWidth: 1, opacity: 0,
        });
        page.drawLine({
          start: { x: o.x, y: flip(o.y + o.h) }, end: { x: o.x + o.w, y: flip(o.y + o.h) },
          thickness: 1, color: col,
        });
        // annotations are not affected by the drawing matrix, so map the corners ourselves
        const [a, b2, c, d, e, f] = matrix;
        const at = (u: number, v: number) => [a * u + c * v + e, b2 * u + d * v + f];
        const [x1, y1] = at(o.x, flip(o.y + o.h)), [x2, y2] = at(o.x + o.w, flip(o.y));
        addLinkAnnotation(doc, page, [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)], o.href);
        break;
      }
    }
    page.pushOperators(popGraphicsState());
  }
  const out = await doc.save();
  // A black box on top hides nothing: the words are still in the file. Rebuild it from pictures.
  return objs.some((o) => o.kind === "redact") ? flattenToImages(out) : out;
}

/**
 * Builds a brand-new PDF containing only a rendering of each page. Nothing from the
 * source file (text, hidden objects, annotations, form values, metadata) is carried over,
 * which is what makes a redaction permanent.
 */
export async function flattenToImages(bytes: Uint8Array): Promise<Uint8Array> {
  const task = pdfjsLib.getDocument({
    data: bytes.slice(), wasmUrl: "/pdfjs/wasm/", cMapUrl: "/pdfjs/cmaps/", cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/", iccUrl: "/pdfjs/iccs/",
  });
  const src = await task.promise;
  try {
    const out = await PDFDocument.create();
    const canvas = document.createElement("canvas");
    for (let i = 1; i <= src.numPages; i++) {
      const page = await src.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(200 / 72, 4000 / Math.max(base.width, base.height)) });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport, background: "#fff", intent: "print" }).promise;
      const blob = await new Promise<Blob>((res, rej) =>
        canvas.toBlob((b) => (b ? res(b) : rej(new Error("Could not apply the redaction."))), "image/jpeg", 0.9));
      const img = await out.embedJpg(await blob.arrayBuffer());
      out.addPage([base.width, base.height]).drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
      page.cleanup();
    }
    return await out.save();
  } finally {
    await task.destroy();
  }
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
