import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";

export type ExportFormat = "png" | "jpeg" | "webp" | "pdf";

async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

async function toBlob(src: string, mime: string, q = 0.95): Promise<Blob> {
  const img = await loadImage(src);
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0);
  return new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error("Export failed"))), mime, q),
  );
}

export async function exportDoc(src: string, format: ExportFormat, q = 0.95): Promise<Blob> {
  if (format !== "pdf") return toBlob(src, `image/${format}`, q);
  return exportPdf([src], q, { searchable: true });
}

type Word = { text: string; x0: number; y0: number; x1: number; y1: number };

/** Recognise words on each page locally so the PDF gets a real, editable text layer. */
async function recognizeWords(srcs: string[], onProgress?: (m: string) => void): Promise<Word[][]> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, { cacheMethod: "none" });
  try {
    const out: Word[][] = [];
    for (let i = 0; i < srcs.length; i++) {
      onProgress?.(`Adding editable text layer · page ${i + 1}/${srcs.length}`);
      const r = await worker.recognize(srcs[i]!, {}, { blocks: true });
      out.push((r.data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) =>
        l.words.filter((w) => w.confidence > 40).map((w) => ({ text: w.text, ...w.bbox }))))));
    }
    return out;
  } finally { await worker.terminate(); }
}

/** Keep only characters the standard font can encode. */
function encodable(font: PDFFont, text: string) {
  return [...text].filter((ch) => { try { font.encodeText(ch); return true; } catch { return false; } }).join("");
}

/**
 * One standards-compliant PDF (unencrypted, no restrictions) with every page.
 * With `searchable`, an invisible OCR text layer is placed under each image so
 * Acrobat and other editors can select, search and edit the text.
 */
export async function exportPdf(srcs: string[], q = 0.95, opts: { searchable?: boolean; onProgress?: (m: string) => void } = {}): Promise<Blob> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Resurected document");
  pdf.setProducer("Resurect");
  pdf.setCreator("Resurect");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  let words: Word[][] = [];
  if (opts.searchable) {
    try { words = await recognizeWords(srcs, opts.onProgress); } catch { words = []; }
  }
  for (let i = 0; i < srcs.length; i++) {
    const lossless = q >= 1;
    const blob = await toBlob(srcs[i]!, lossless ? "image/png" : "image/jpeg", q);
    const buf = await blob.arrayBuffer();
    const embedded = lossless ? await pdf.embedPng(buf) : await pdf.embedJpg(buf);
    const { width: W, height: H } = embedded;
    const page = pdf.addPage([W, H]);
    for (const w of words[i] ?? []) {
      const text = encodable(font, w.text);
      if (!text) continue;
      const h = w.y1 - w.y0;
      const size = Math.max(1, h * 0.9);
      const natural = font.widthOfTextAtSize(text, size) || 1;
      // shrink the size if the font runs wider than the real word
      const fit = Math.min(size, size * ((w.x1 - w.x0) / natural));
      page.drawText(text, { x: w.x0, y: H - w.y1 + h * 0.15, size: fit, font, opacity: 0 });
    }
    page.drawImage(embedded, { x: 0, y: 0, width: W, height: H });
  }
  const bytes = await pdf.save({ useObjectStreams: false });
  return new Blob([bytes as BlobPart], { type: "application/pdf" });
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
