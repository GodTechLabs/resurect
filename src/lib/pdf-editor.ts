import { PDFDocument, PDFDict, PDFName, PDFRef, degrees } from "pdf-lib";

export type Box = { x: number; y: number; width: number; height: number };
export type TextRegion = Box & { id: string; text: string; size: number; font: string };
export type FormRegion = Box & { id: string; name: string; value: string; kind: string; choices: string[] };
export type Edit = Box & { id: string; kind: "text" | "replace" | "highlight" | "cover" | "image" | "draw" | "signature"; text: string; size: number; color: string; background: string; font: string; bold?: boolean; italic?: boolean; image: string; points: { x: number; y: number }[] };
export type EditorPage = {
  id: string; name: string; source: Uint8Array; sourceIndex: number; base: string;
  width: number; height: number; pixelWidth: number; pixelHeight: number;
  rotation: number; texts: TextRegion[]; forms: FormRegion[]; edits: Edit[];
};
export const MAX_EDITOR_PAGES = 60;

export function selectPageRange(pages: EditorPage[], range: string): EditorPage[] {
  const indices = new Set<number>();
  for (const part of range.split(",")) {
    const match = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part);
    if (!match) throw new Error("Use page numbers like 1-3,5.");
    const from = Number(match[1]); const to = Number(match[2] ?? match[1]);
    if (from < 1 || to < from || to > pages.length) throw new Error(`Choose pages between 1 and ${pages.length}, with ranges in ascending order.`);
    for (let i=from; i<=to; i++) indices.add(i-1);
  }
  return [...indices].sort((a,b)=>a-b).flatMap(i=>pages[i]?[pages[i]]:[]);
}

export function movePage(pages: EditorPage[], id: string, direction: -1 | 1) {
  const index = pages.findIndex(p => p.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= pages.length) return pages;
  const result = [...pages];
  const a = result[index]; const b = result[target];
  if (a && b) { result[index] = b; result[target] = a; }
  return result;
}
export function removePage(pages: EditorPage[], id: string) {
  return pages.length > 1 ? pages.filter(p => p.id !== id) : pages;
}
export function screenPoint(x: number, y: number, width: number, height: number, rotation: number) {
  switch (((rotation % 360) + 360) % 360) {
    case 90: return { x: y * width, y: (1 - x) * height };
    case 180: return { x: (1 - x) * width, y: (1 - y) * height };
    case 270: return { x: (1 - y) * width, y: x * height };
    default: return { x: x * width, y: y * height };
  }
}
export async function openEditorPdf(file: File, remaining: number): Promise<EditorPage[]> {
  if (file.size > 50 * 1024 * 1024) throw new Error("Please use a PDF smaller than 50 MB.");
  const source = new Uint8Array(await file.arrayBuffer());
  const library = await PDFDocument.load(source); // Reject encrypted files; never bypass their protection.
  if (library.getPageCount() > remaining) throw new Error(`This editor supports ${MAX_EDITOR_PAGES} pages per session. Split your PDF first; no pages were imported.`);
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  const task = pdfjs.getDocument({ data: source.slice(), wasmUrl: "/pdfjs/wasm/", cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/", iccUrl: "/pdfjs/iccs/" });
  const doc = await task.promise;
  const pages: EditorPage[] = [];
  try {
    for (let index = 0; index < doc.numPages; index++) {
      const page = await doc.getPage(index + 1);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1800 / Math.max(original.width, original.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("Your browser cannot display this PDF.");
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const content = await page.getTextContent();
      const texts: TextRegion[] = [];
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const t = pdfjs.Util.transform(viewport.transform, item.transform);
        const height = Math.hypot(t[2] ?? 0, t[3] ?? 0);
        texts.push({ id: crypto.randomUUID(), text: item.str, x: t[4] ?? 0, y: (t[5] ?? 0) - height, width: Math.max(item.width * viewport.scale, 6), height: height * 1.2, size: height, font: content.styles[item.fontName]?.fontFamily ?? "sans-serif" });
      }
      const forms: FormRegion[] = [];
      for (const field of await page.getAnnotations()) {
        if (field.subtype !== "Widget" || !Array.isArray(field.rect) || field.fieldType === "Sig") continue;
        const [x1 = 0,y1 = 0] = viewport.convertToViewportPoint(field.rect[0],field.rect[1]);
        const [x2 = 0,y2 = 0] = viewport.convertToViewportPoint(field.rect[2],field.rect[3]);
        forms.push({ id: String(field.id), name: String(field.fieldName ?? "Field"), value: String(field.fieldValue ?? ""), kind: String(field.fieldType), choices: Array.isArray(field.options) ? field.options.map((o: { displayValue: string }) => o.displayValue) : [], x: Math.min(x1,x2), y: Math.min(y1,y2), width: Math.abs(x2-x1), height: Math.abs(y2-y1) });
      }
      pages.push({ id: crypto.randomUUID(), name: `${file.name} · ${index + 1}`, source, sourceIndex: index, base: canvas.toDataURL("image/png"), width: original.width, height: original.height, pixelWidth: canvas.width, pixelHeight: canvas.height, rotation: 0, texts, forms, edits: [] });
      page.cleanup();
    }
  } finally { await task.destroy(); }
  return pages;
}

export async function paintPage(page: EditorPage, canvas: HTMLCanvasElement) {
  canvas.width = page.pixelWidth; canvas.height = page.pixelHeight;
  const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("Your browser cannot render edits.");
  const base = new Image(); base.src = page.base; await base.decode(); ctx.drawImage(base, 0, 0);
  for (const edit of page.edits) {
    ctx.save();
    ctx.fillStyle = edit.color; ctx.strokeStyle = edit.color;
    if (edit.kind === "replace" || edit.kind === "cover") {
      ctx.fillStyle = edit.background; ctx.fillRect(edit.x, edit.y, edit.width, edit.height); ctx.fillStyle = edit.color;
    }
    if (["text", "replace", "signature"].includes(edit.kind)) {
      ctx.font = `${edit.italic ? "italic" : "normal"} ${edit.bold ? "bold" : "normal"} ${edit.size}px ${edit.kind === "signature" ? "cursive" : edit.font}`;
      ctx.textBaseline = "top";
      // Do not squeeze text into its old box: the chosen size and weight must stay visible.
      edit.text.split("\n").forEach((line, i) => ctx.fillText(line, edit.x, edit.y + i * edit.size * 1.2));
    } else if (edit.kind === "highlight") {
      ctx.globalAlpha = 0.3; ctx.fillRect(edit.x, edit.y, edit.width, edit.height);
    } else if (edit.kind === "image") {
      const img = new Image(); img.src = edit.image; await img.decode(); ctx.drawImage(img, edit.x, edit.y, edit.width, edit.height);
    } else if (edit.kind === "draw") {
      ctx.lineWidth = edit.size; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.beginPath();
      edit.points.forEach((point,i) => i === 0 ? ctx.moveTo(point.x,point.y) : ctx.lineTo(point.x,point.y)); ctx.stroke();
    }
    ctx.restore();
  }
}

/** Edited pages are flattened: replaced text is not left hidden underneath the new text. */
export async function buildEditorPdf(pages: EditorPage[], render: (p: EditorPage) => Promise<string>): Promise<Uint8Array> {
  if (!pages.length) throw new Error("There are no pages to export.");
  const out = await PDFDocument.create();
  const loaded = new Map<Uint8Array, PDFDocument>();
  for (const p of pages) {
    if (p.edits.length) {
      const png = await out.embedPng(await render(p));
      const page = out.addPage([p.width, p.height]);
      page.drawImage(png, { x: 0, y: 0, width: p.width, height: p.height });
      page.setRotation(degrees(p.rotation));
    } else {
      let doc = loaded.get(p.source);
      if (!doc) {
        doc = await PDFDocument.load(p.source);
        // pdf-lib flatten() can leave dangling Widget references. Capture and remove only widgets, preserving links/comments.
        const widgets = doc.getPages().map(page => ({ page, refs: page.node.Annots()?.asArray().filter((ref): ref is PDFRef => {
          const dict = doc?.context.lookup(ref);
          return ref instanceof PDFRef && dict instanceof PDFDict && dict.get(PDFName.of("Subtype")) === PDFName.of("Widget");
        }) ?? [] }));
        doc.getForm().flatten();
        for (const {page,refs} of widgets) for (const ref of refs) page.node.removeAnnot(ref);
        loaded.set(p.source,doc);
      }
      const [copy] = await out.copyPages(doc,[p.sourceIndex]);
      if (!copy) throw new Error("Could not export this page.");
      copy.setRotation(degrees((copy.getRotation().angle + p.rotation) % 360));
      out.addPage(copy);
    }
  }
  return out.save();
}
