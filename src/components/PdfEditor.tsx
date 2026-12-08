import { useCallback, useEffect, useRef, useState } from "react";
import type * as pdfjsLib from "pdfjs-dist";
import {
  ChevronLeft, ChevronRight, ZoomIn, ZoomOut, RotateCw, Download, FileText,
  Image as ImageIcon, Type, Pen, Highlighter, Square, Circle, Minus, MoveRight,
  Maximize2, Search, Scissors, Copy, Trash2, Bold, Italic, MousePointer,
  ScanText, Layers, Settings, Undo2, Redo2, Save, X, Loader2, ArrowUp,
  ArrowDown, Droplet, Hash, FilePlus, Check, Eraser,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  type PdfObj, openPdf, renderThumbnails, extractAllText, searchPages, type SearchHit,
  pageToDataUrl, ocrPage, rotatePage, duplicatePage, deletePage, movePage,
  extractPages, mergePdfs, addPageNumbers, addWatermark, bakeObjects,
  downloadBytes, downloadText, parsePageRange, hexToRgb,
} from "@/lib/pdf-tools";

type Tool = "select" | "text" | "draw" | "highlight" | "rect" | "circle" | "line" | "arrow" | "image" | "eraser";
type SidePanel = "tools" | "pages" | "search";

const TOOLS: { id: Tool; icon: React.ReactNode; label: string }[] = [
  { id: "select", icon: <MousePointer className="h-4 w-4" />, label: "Select" },
  { id: "text", icon: <Type className="h-4 w-4" />, label: "Text" },
  { id: "draw", icon: <Pen className="h-4 w-4" />, label: "Draw" },
  { id: "highlight", icon: <Highlighter className="h-4 w-4" />, label: "Highlight" },
  { id: "rect", icon: <Square className="h-4 w-4" />, label: "Rectangle" },
  { id: "circle", icon: <Circle className="h-4 w-4" />, label: "Ellipse" },
  { id: "line", icon: <Minus className="h-4 w-4" />, label: "Line" },
  { id: "arrow", icon: <MoveRight className="h-4 w-4" />, label: "Arrow" },
  { id: "image", icon: <ImageIcon className="h-4 w-4" />, label: "Image" },
  { id: "eraser", icon: <Eraser className="h-4 w-4" />, label: "Erase" },
];

const SWATCHES = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#3b82f6", "#8b5cf6", "#ec4899", "#000000"];
const HL_SWATCHES = ["#fef08a", "#86efac", "#93c5fd", "#f9a8d4", "#fca5a5", "#c4b5fd"];
const OCR_LANGS = [
  { code: "eng", label: "English" }, { code: "fra", label: "French" },
  { code: "spa", label: "Spanish" }, { code: "deu", label: "German" },
  { code: "por", label: "Portuguese" }, { code: "ita", label: "Italian" },
  { code: "hat", label: "Haitian Creole" }, { code: "ara", label: "Arabic" },
  { code: "chi_sim", label: "Chinese" }, { code: "rus", label: "Russian" },
];

interface Props {
  storageUrl: string | null;
  fileName?: string;
  onSaveBytes?: (bytes: Uint8Array) => Promise<void>;
}

export function PdfEditor({ storageUrl, fileName = "document", onSaveBytes }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pageWrapRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const mergeInputRef = useRef<HTMLInputElement>(null);

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1.2);
  const [pageSize, setPageSize] = useState({ w: 612, h: 792 });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<string[]>([]);

  const [tool, setTool] = useState<Tool>("select");
  const [panel, setPanel] = useState<SidePanel>("tools");
  const [objs, setObjs] = useState<PdfObj[]>([]);
  const [past, setPast] = useState<PdfObj[][]>([]);
  const [future, setFuture] = useState<PdfObj[][]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const [color, setColor] = useState("#ef4444");
  const [hlColor, setHlColor] = useState("#fef08a");
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [fontSize, setFontSize] = useState(14);
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);

  const draft = useRef<PdfObj | null>(null);
  const dragRef = useRef<{ id: string; dx: number; dy: number; resize?: boolean } | null>(null);
  const [, forceDraw] = useState(0);

  const [pageTexts, setPageTexts] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [result, setResult] = useState<{ title: string; text: string } | null>(null);
  const [ocrLang, setOcrLang] = useState("eng");
  const [ocrPct, setOcrPct] = useState(0);
  const [modal, setModal] = useState<"split" | "watermark" | "numbers" | null>(null);
  const [splitRange, setSplitRange] = useState("");
  const [wmText, setWmText] = useState("CONFIDENTIAL");
  const [wmColor, setWmColor] = useState("#ef4444");
  const [wmOpacity, setWmOpacity] = useState(0.18);
  const [numPos, setNumPos] = useState<"bottom-center" | "bottom-right" | "top-right">("bottom-center");

  /* ───────────────────── loading ───────────────────── */

  const loadBytes = useCallback(async (next: Uint8Array, keepPage = true) => {
    const doc = await openPdf(next);
    setBytes(next.slice());
    setPdfDoc(doc);
    setPageCount(doc.numPages);
    setPageTexts(null);
    setPage((p) => (keepPage ? Math.min(p, doc.numPages) : 1));
    void renderThumbnails(doc).then(setThumbs);
    return doc;
  }, []);

  useEffect(() => {
    if (!storageUrl) return;
    setLoading(true);
    fetch(storageUrl)
      .then((r) => r.arrayBuffer())
      .then((buf) => loadBytes(new Uint8Array(buf), false))
      .catch(() => toast.error("Could not load this PDF"))
      .finally(() => setLoading(false));
  }, [storageUrl, loadBytes]);

  /* ───────────────────── canvas rendering ───────────────────── */

  const paint = useCallback(async () => {
    if (!pdfDoc || !canvasRef.current) return;
    const p = await pdfDoc.getPage(page);
    const vp = p.getViewport({ scale });
    const base = p.getViewport({ scale: 1 });
    setPageSize({ w: base.width, h: base.height });
    const canvas = canvasRef.current;
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext("2d")!;
    await p.render({ canvasContext: ctx, canvas, viewport: vp }).promise;

    const all = draft.current ? [...objs, draft.current] : objs;
    for (const o of all.filter((x) => x.page === page)) {
      ctx.save();
      ctx.strokeStyle = o.color;
      ctx.fillStyle = o.color;
      ctx.lineWidth = (o.strokeWidth ?? 2) * scale;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      const X = o.x * scale, Y = o.y * scale, W = o.w * scale, Hh = o.h * scale;
      switch (o.kind) {
        case "highlight":
          ctx.globalAlpha = o.opacity ?? 0.35;
          ctx.fillRect(X, Y, W, Hh);
          break;
        case "rect":
          ctx.strokeRect(X, Y, W, Hh);
          break;
        case "circle":
          ctx.beginPath();
          ctx.ellipse(X + W / 2, Y + Hh / 2, Math.abs(W / 2), Math.abs(Hh / 2), 0, 0, Math.PI * 2);
          ctx.stroke();
          break;
        case "line":
          ctx.beginPath();
          ctx.moveTo(X, Y);
          ctx.lineTo(X + W, Y + Hh);
          ctx.stroke();
          break;
        case "arrow": {
          const x2 = X + W, y2 = Y + Hh;
          ctx.beginPath();
          ctx.moveTo(X, Y);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          const a = Math.atan2(y2 - Y, x2 - X);
          const head = (10 + (o.strokeWidth ?? 2) * 2) * scale;
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - head * Math.cos(a - Math.PI / 7), y2 - head * Math.sin(a - Math.PI / 7));
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - head * Math.cos(a + Math.PI / 7), y2 - head * Math.sin(a + Math.PI / 7));
          ctx.stroke();
          break;
        }
        case "stroke":
          if (!o.points || o.points.length < 2) break;
          ctx.beginPath();
          ctx.moveTo(o.points[0].x * scale, o.points[0].y * scale);
          o.points.slice(1).forEach((pt) => ctx.lineTo(pt.x * scale, pt.y * scale));
          ctx.stroke();
          break;
      }
      if (o.id === selected && o.kind !== "text" && o.kind !== "image") {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = "#2563eb";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        const bx = Math.min(X, X + W) - 4, by = Math.min(Y, Y + Hh) - 4;
        ctx.strokeRect(bx, by, Math.abs(W) + 8, Math.abs(Hh) + 8);
      }
      ctx.restore();
    }
  }, [pdfDoc, page, scale, objs, selected]);

  useEffect(() => { void paint(); }, [paint]);

  /* ───────────────────── object helpers ───────────────────── */

  const commit = useCallback((next: PdfObj[]) => {
    setPast((p) => [...p.slice(-40), objs]);
    setFuture([]);
    setObjs(next);
    setDirty(true);
  }, [objs]);

  const addObj = useCallback((o: PdfObj) => commit([...objs, o]), [commit, objs]);
  const updateObj = useCallback((id: string, patch: Partial<PdfObj>) => {
    setObjs((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
    setDirty(true);
  }, []);
  const removeObj = useCallback((id: string) => {
    commit(objs.filter((o) => o.id !== id));
    setSelected(null);
  }, [commit, objs]);

  function undo() {
    if (!past.length) return;
    setFuture((f) => [objs, ...f]);
    setObjs(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
  }
  function redo() {
    if (!future.length) return;
    setPast((p) => [...p, objs]);
    setObjs(future[0]);
    setFuture((f) => f.slice(1));
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
      if ((e.key === "Delete" || e.key === "Backspace") && selected) { e.preventDefault(); removeObj(selected); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      if (e.key === "Escape") setSelected(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* ───────────────────── pointer interaction ───────────────────── */

  function posOf(e: React.PointerEvent) {
    const r = (pageWrapRef.current as HTMLElement).getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  }

  function hitTest(x: number, y: number) {
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i];
      if (o.page !== page) continue;
      const x1 = Math.min(o.x, o.x + o.w) - 5, x2 = Math.max(o.x, o.x + o.w) + 5;
      const y1 = Math.min(o.y, o.y + o.h) - 5, y2 = Math.max(o.y, o.y + o.h) + 5;
      if (o.kind === "stroke" && o.points) {
        if (o.points.some((p) => Math.hypot(p.x - x, p.y - y) < 8)) return o;
        continue;
      }
      if (x >= x1 && x <= x2 && y >= y1 && y <= y2) return o;
    }
    return null;
  }

  function onDown(e: React.PointerEvent) {
    if (!pdfDoc) return;
    const { x, y } = posOf(e);
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);

    if (tool === "eraser") {
      const hit = hitTest(x, y);
      if (hit) removeObj(hit.id);
      return;
    }
    if (tool === "select") {
      const hit = hitTest(x, y);
      setSelected(hit?.id ?? null);
      if (hit) dragRef.current = { id: hit.id, dx: x - hit.x, dy: y - hit.y };
      return;
    }
    if (tool === "image") { imageInputRef.current?.click(); return; }
    if (tool === "text") {
      const o: PdfObj = {
        id: crypto.randomUUID(), page, kind: "text", x, y, w: 160, h: fontSize * 1.4,
        color, text: "", size: fontSize, bold, italic,
      };
      addObj(o);
      setSelected(o.id);
      setTool("select");
      setTimeout(() => document.getElementById(`t-${o.id}`)?.focus(), 30);
      return;
    }
    const kind = tool === "draw" ? "stroke" : tool === "highlight" ? "highlight" : tool;
    draft.current = {
      id: crypto.randomUUID(), page, kind: kind as PdfObj["kind"],
      x, y, w: 0, h: 0,
      color: tool === "highlight" ? hlColor : color,
      strokeWidth, opacity: tool === "highlight" ? 0.35 : 1,
      points: tool === "draw" ? [{ x, y }] : undefined,
    };
  }

  function onMove(e: React.PointerEvent) {
    const { x, y } = posOf(e);
    if (dragRef.current) {
      const d = dragRef.current;
      const o = objs.find((v) => v.id === d.id);
      if (!o) return;
      if (d.resize) updateObj(d.id, { w: Math.max(20, x - o.x), h: Math.max(20, y - o.y) });
      else updateObj(d.id, { x: x - d.dx, y: y - d.dy });
      return;
    }
    if (!draft.current) return;
    if (draft.current.kind === "stroke") draft.current.points!.push({ x, y });
    else { draft.current.w = x - draft.current.x; draft.current.h = y - draft.current.y; }
    forceDraw((n) => n + 1);
    void paint();
  }

  function onUp() {
    if (dragRef.current) {
      dragRef.current = null;
      setPast((p) => [...p.slice(-40), objs]);
      return;
    }
    const d = draft.current;
    draft.current = null;
    if (!d) return;
    if (d.kind === "stroke") {
      if ((d.points?.length ?? 0) < 2) return;
      const xs = d.points!.map((p) => p.x), ys = d.points!.map((p) => p.y);
      d.x = Math.min(...xs); d.y = Math.min(...ys);
      d.w = Math.max(...xs) - d.x; d.h = Math.max(...ys) - d.y;
    } else if (Math.abs(d.w) < 4 && Math.abs(d.h) < 4) return;
    if (d.w < 0 && d.kind !== "line" && d.kind !== "arrow") { d.x += d.w; d.w = -d.w; }
    if (d.h < 0 && d.kind !== "line" && d.kind !== "arrow") { d.y += d.h; d.h = -d.h; }
    addObj(d);
    setSelected(d.id);
  }

  function onImagePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\/(png|jpe?g)$/.test(file.type)) { toast.error("Use a PNG or JPEG image"); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new window.Image();
      img.onload = () => {
        const max = 260;
        const ratio = Math.min(max / img.width, max / img.height, 1);
        const o: PdfObj = {
          id: crypto.randomUUID(), page, kind: "image",
          x: 60, y: 60, w: img.width * ratio, h: img.height * ratio,
          color: "#000000", dataUrl: reader.result as string,
        };
        addObj(o);
        setSelected(o.id);
        setTool("select");
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  }

  /* ───────────────────── document operations ───────────────────── */

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    try { await fn(); }
    catch (err) { toast.error(err instanceof Error ? err.message : `${label} failed`); }
    finally { setBusy(null); }
  }

  const docOp = (label: string, fn: (b: Uint8Array) => Promise<Uint8Array>, done: string) =>
    run(label, async () => {
      if (!bytes) return;
      await loadBytes(await fn(bytes));
      toast.success(done);
    });

  async function ensureText() {
    if (pageTexts) return pageTexts;
    if (!pdfDoc) return [];
    const t = await extractAllText(pdfDoc);
    setPageTexts(t);
    return t;
  }

  const doExtract = () => run("Extracting text", async () => {
    const t = await ensureText();
    const joined = t.map((p, i) => `── Page ${i + 1} ──\n${p || "(no selectable text)"}`).join("\n\n");
    setResult({ title: "Extracted text", text: joined });
    if (!t.some((p) => p.trim())) toast.info("No text layer found — try OCR for scanned pages.");
  });

  const doOcr = () => run("Running OCR", async () => {
    if (!pdfDoc) return;
    setOcrPct(0);
    const img = await pageToDataUrl(pdfDoc, page);
    const text = await ocrPage(img, ocrLang, setOcrPct);
    setResult({ title: `OCR — page ${page}`, text: text.trim() || "(nothing recognised)" });
    toast.success("OCR complete");
  });

  const doSearch = () => run("Searching", async () => {
    const t = await ensureText();
    const found = searchPages(t, query);
    setHits(found);
    if (!found.length) toast.info(`No matches for "${query}"`);
  });

  const doSplit = () => run("Splitting", async () => {
    if (!bytes) return;
    const pages = parsePageRange(splitRange, pageCount);
    if (!pages.length) { toast.error("Enter pages like 1-3, 5"); return; }
    downloadBytes(await extractPages(bytes, pages), `${fileName}-pages-${splitRange.replace(/\s/g, "")}.pdf`);
    setModal(null);
    toast.success(`Exported ${pages.length} page${pages.length > 1 ? "s" : ""}`);
  });

  function onMergePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !bytes) return;
    void run("Merging", async () => {
      const merged = await mergePdfs(bytes, await file.arrayBuffer());
      await loadBytes(merged);
      toast.success(`Merged ${file.name}`);
    });
  }

  const flatten = useCallback(async () => {
    if (!bytes) return null;
    return objs.length ? bakeObjects(bytes, objs) : bytes;
  }, [bytes, objs]);

  const doDownload = () => run("Preparing download", async () => {
    const out = await flatten();
    if (out) { downloadBytes(out, `${fileName}.pdf`); toast.success("Downloaded"); }
  });

  const doSave = () => run("Saving", async () => {
    const out = await flatten();
    if (!out || !onSaveBytes) return;
    await onSaveBytes(out);
    await loadBytes(out);
    setObjs([]); setPast([]); setFuture([]); setDirty(false);
    toast.success("Saved to your document");
  });

  /* ───────────────────── render ───────────────────── */

  if (!storageUrl) {
    return <div className="flex h-full items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-400 text-sm">No PDF loaded.</div>;
  }

  const sel = objs.find((o) => o.id === selected) ?? null;
  const cursor = tool === "select" ? "default" : tool === "text" ? "text" : tool === "eraser" ? "not-allowed" : "crosshair";

  const SectionLabel = ({ children }: { children: React.ReactNode }) => (
    <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-2">{children}</p>
  );

  return (
    <div className="flex h-full bg-gray-100 dark:bg-gray-900 overflow-hidden">
      <input ref={imageInputRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={onImagePicked} />
      <input ref={mergeInputRef} type="file" accept="application/pdf" className="hidden" onChange={onMergePicked} />

      {/* ═══ SIDEBAR ═══ */}
      <aside className="w-60 shrink-0 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700 flex flex-col overflow-hidden">
        <div className="flex border-b border-gray-200 dark:border-gray-700 shrink-0">
          {([["tools", <Settings key="s" className="h-3.5 w-3.5" />, "Tools"],
             ["pages", <Layers key="l" className="h-3.5 w-3.5" />, "Pages"],
             ["search", <Search key="q" className="h-3.5 w-3.5" />, "Search"]] as const).map(([id, icon, label]) => (
            <button key={id} onClick={() => setPanel(id)}
              className={cn("flex-1 py-2 flex flex-col items-center gap-0.5 text-[10px] font-medium transition-colors",
                panel === id ? "text-blue-600 border-b-2 border-blue-600" : "text-gray-500 hover:text-gray-700 dark:hover:text-gray-300")}>
              {icon}{label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto">
          {panel === "tools" && (
            <div className="p-3 space-y-4">
              <div>
                <SectionLabel>Editing tools</SectionLabel>
                <div className="grid grid-cols-2 gap-1.5">
                  {TOOLS.map((t) => (
                    <button key={t.id} onClick={() => { setTool(t.id); setSelected(null); }}
                      className={cn("flex flex-col items-center gap-1 p-2 rounded-lg text-[10px] font-medium border transition-all",
                        tool === t.id
                          ? "bg-blue-50 dark:bg-blue-900/40 border-blue-300 dark:border-blue-600 text-blue-700 dark:text-blue-300"
                          : "border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700")}>
                      {t.icon}{t.label}
                    </button>
                  ))}
                </div>
              </div>

              {(tool === "text" || sel?.kind === "text") && (
                <div>
                  <SectionLabel>Text</SectionLabel>
                  <div className="flex items-center gap-1.5 mb-2">
                    <input type="number" min={6} max={96}
                      value={sel?.kind === "text" ? sel.size ?? fontSize : fontSize}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setFontSize(v);
                        if (sel?.kind === "text") updateObj(sel.id, { size: v, h: v * 1.4 });
                      }}
                      className="w-14 text-xs px-1.5 py-1 border border-gray-200 dark:border-gray-600 rounded bg-white dark:bg-gray-700 outline-none" />
                    <span className="text-xs text-gray-400">pt</span>
                    <button onClick={() => { const v = !(sel?.kind === "text" ? sel.bold : bold); setBold(v); if (sel?.kind === "text") updateObj(sel.id, { bold: v }); }}
                      className={cn("p-1.5 rounded border", (sel?.kind === "text" ? sel.bold : bold) ? "bg-blue-100 border-blue-300 text-blue-700" : "border-gray-200 dark:border-gray-600 text-gray-500")}>
                      <Bold className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => { const v = !(sel?.kind === "text" ? sel.italic : italic); setItalic(v); if (sel?.kind === "text") updateObj(sel.id, { italic: v }); }}
                      className={cn("p-1.5 rounded border", (sel?.kind === "text" ? sel.italic : italic) ? "bg-blue-100 border-blue-300 text-blue-700" : "border-gray-200 dark:border-gray-600 text-gray-500")}>
                      <Italic className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {tool === "highlight" ? (
                <div>
                  <SectionLabel>Highlight colour</SectionLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {HL_SWATCHES.map((c) => (
                      <button key={c} onClick={() => setHlColor(c)} style={{ background: c }}
                        className={cn("h-6 w-6 rounded-full border-2 transition-all", hlColor === c ? "border-blue-500 scale-110" : "border-transparent hover:scale-105")} />
                    ))}
                  </div>
                </div>
              ) : tool !== "select" && tool !== "eraser" && (
                <div>
                  <SectionLabel>Colour &amp; width</SectionLabel>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {SWATCHES.map((c) => (
                      <button key={c} onClick={() => { setColor(c); if (sel) updateObj(sel.id, { color: c }); }} style={{ background: c }}
                        className={cn("h-6 w-6 rounded-full border-2 transition-all", color === c ? "border-blue-500 scale-110" : "border-transparent hover:scale-105")} />
                    ))}
                    <input type="color" value={color} onChange={(e) => { setColor(e.target.value); if (sel) updateObj(sel.id, { color: e.target.value }); }}
                      className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent" />
                  </div>
                  {tool !== "text" && (
                    <div className="flex items-center gap-2">
                      <input type="range" min={1} max={20} value={strokeWidth}
                        onChange={(e) => { const v = Number(e.target.value); setStrokeWidth(v); if (sel) updateObj(sel.id, { strokeWidth: v }); }}
                        className="flex-1 h-1.5" />
                      <span className="text-xs text-gray-400 w-5">{strokeWidth}</span>
                    </div>
                  )}
                </div>
              )}

              <div>
                <SectionLabel>Recognise text</SectionLabel>
                <select value={ocrLang} onChange={(e) => setOcrLang(e.target.value)}
                  className="w-full text-xs px-2 py-1.5 mb-2 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none">
                  {OCR_LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                </select>
                <button onClick={doOcr} disabled={!!busy}
                  className="w-full flex items-center justify-center gap-2 px-2.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors">
                  <ScanText className="h-3.5 w-3.5" />
                  {busy === "Running OCR" ? `OCR ${ocrPct}%` : "OCR this page"}
                </button>
                <button onClick={doExtract} disabled={!!busy}
                  className="w-full mt-1.5 flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 transition-colors">
                  <FileText className="h-3.5 w-3.5 text-blue-500" /> Extract all text
                </button>
              </div>

              <div>
                <SectionLabel>Document</SectionLabel>
                <div className="space-y-0.5">
                  {[
                    { icon: <FilePlus className="h-3.5 w-3.5" />, label: "Merge another PDF", onClick: () => mergeInputRef.current?.click() },
                    { icon: <Scissors className="h-3.5 w-3.5" />, label: "Split / export pages", onClick: () => { setSplitRange(`${page}`); setModal("split"); } },
                    { icon: <Hash className="h-3.5 w-3.5" />, label: "Add page numbers", onClick: () => setModal("numbers") },
                    { icon: <Droplet className="h-3.5 w-3.5" />, label: "Add watermark", onClick: () => setModal("watermark") },
                  ].map((it) => (
                    <button key={it.label} onClick={it.onClick} disabled={!!busy}
                      className="w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 disabled:opacity-50 transition-colors">
                      <span className="text-blue-500">{it.icon}</span>{it.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {panel === "pages" && (
            <div className="p-2 space-y-2">
              {thumbs.map((src, i) => {
                const n = i + 1;
                return (
                  <div key={n} className={cn("rounded-lg border-2 overflow-hidden group relative transition-all",
                    page === n ? "border-blue-500" : "border-transparent hover:border-gray-300")}>
                    <button onClick={() => setPage(n)} className="w-full block">
                      <img src={src} alt={`Page ${n}`} className="w-full" />
                    </button>
                    <div className={cn("text-[10px] py-1 text-center", page === n ? "text-blue-600 font-bold" : "text-gray-500")}>{n}</div>
                    <div className="absolute top-1 right-1 flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      {[
                        { icon: <ArrowUp className="h-3 w-3" />, t: "Move up", d: () => docOp("Moving", (b) => movePage(b, n, n - 1), "Page moved"), off: n === 1 },
                        { icon: <ArrowDown className="h-3 w-3" />, t: "Move down", d: () => docOp("Moving", (b) => movePage(b, n, n + 1), "Page moved"), off: n === pageCount },
                        { icon: <RotateCw className="h-3 w-3" />, t: "Rotate", d: () => docOp("Rotating", (b) => rotatePage(b, n, 90), "Page rotated") },
                        { icon: <Copy className="h-3 w-3" />, t: "Duplicate", d: () => docOp("Duplicating", (b) => duplicatePage(b, n), "Page duplicated") },
                        { icon: <Trash2 className="h-3 w-3" />, t: "Delete", d: () => docOp("Deleting", (b) => deletePage(b, n), "Page deleted"), off: pageCount <= 1, danger: true },
                      ].map((a, k) => (
                        <button key={k} title={a.t} disabled={a.off || !!busy} onClick={a.d}
                          className={cn("p-1 bg-white dark:bg-gray-700 rounded shadow border border-gray-200 dark:border-gray-600 disabled:opacity-30 transition-colors",
                            a.danger ? "hover:text-red-500" : "hover:text-blue-600")}>
                          {a.icon}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {pageCount > thumbs.length && <p className="text-[10px] text-gray-400 text-center py-2">+ {pageCount - thumbs.length} more pages</p>}
            </div>
          )}

          {panel === "search" && (
            <div className="p-3">
              <SectionLabel>Find in document</SectionLabel>
              <div className="flex gap-1">
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search text…"
                  onKeyDown={(e) => e.key === "Enter" && doSearch()}
                  className="flex-1 min-w-0 text-xs px-2.5 py-2 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none focus:border-blue-400" />
                <button onClick={doSearch} disabled={!!busy || !query.trim()}
                  className="px-3 py-2 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors">
                  {busy === "Searching" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Go"}
                </button>
              </div>
              {hits.length > 0 && (
                <>
                  <p className="text-[10px] text-gray-400 mt-3 mb-1.5">{hits.length} match{hits.length > 1 ? "es" : ""}</p>
                  <div className="space-y-1">
                    {hits.slice(0, 200).map((h, i) => (
                      <button key={i} onClick={() => setPage(h.page)}
                        className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors">
                        <span className="text-[10px] font-bold text-blue-600">Page {h.page}</span>
                        <p className="text-[11px] text-gray-600 dark:text-gray-400 leading-snug line-clamp-2">…{h.excerpt}…</p>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* ═══ MAIN ═══ */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 shrink-0">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
          <div className="flex items-center gap-1 text-xs">
            <input type="number" min={1} max={pageCount} value={page}
              onChange={(e) => setPage(Math.max(1, Math.min(pageCount, Number(e.target.value) || 1)))}
              className="w-11 text-center border border-gray-200 dark:border-gray-600 rounded px-1 py-0.5 bg-white dark:bg-gray-700 outline-none" />
            <span className="text-gray-400">/ {pageCount}</span>
          </div>
          <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={page === pageCount}
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>

          <div className="w-px h-5 bg-gray-200 dark:bg-gray-600" />
          <button onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)"
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30"><Undo2 className="h-4 w-4" /></button>
          <button onClick={redo} disabled={!future.length} title="Redo (Ctrl+Shift+Z)"
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30"><Redo2 className="h-4 w-4" /></button>
          {selected && (
            <button onClick={() => removeObj(selected)} title="Delete selected"
              className="p-1.5 rounded hover:bg-red-50 text-red-500"><Trash2 className="h-4 w-4" /></button>
          )}

          <div className="w-px h-5 bg-gray-200 dark:bg-gray-600" />
          <button onClick={() => setScale((s) => Math.max(0.3, +(s - 0.15).toFixed(2)))}
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700"><ZoomOut className="h-4 w-4" /></button>
          <span className="text-xs w-11 text-center">{Math.round(scale * 100)}%</span>
          <button onClick={() => setScale((s) => Math.min(4, +(s + 0.15).toFixed(2)))}
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700"><ZoomIn className="h-4 w-4" /></button>
          <button onClick={() => setScale(1.2)} title="Reset zoom"
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700"><Maximize2 className="h-4 w-4" /></button>
          <button onClick={() => docOp("Rotating", (b) => rotatePage(b, page, 90), "Page rotated")} disabled={!!busy} title="Rotate this page"
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40"><RotateCw className="h-4 w-4" /></button>

          <div className="flex-1" />
          {busy && <span className="text-xs text-blue-500 flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />{busy}…</span>}
          {dirty && !busy && <span className="text-xs text-amber-500 font-medium">Unsaved edits</span>}

          {onSaveBytes && (
            <button onClick={doSave} disabled={!!busy || !dirty}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-40 transition-colors">
              <Save className="h-3.5 w-3.5" /> Save
            </button>
          )}
          <button onClick={doDownload} disabled={!!busy}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg transition-colors">
            <Download className="h-3.5 w-3.5" /> Download
          </button>
        </div>

        <div className="flex-1 overflow-auto bg-gray-200 dark:bg-gray-950 p-6 flex justify-center items-start">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-gray-400 mt-20"><Loader2 className="h-5 w-5 animate-spin" /> Loading PDF…</div>
          ) : (
            <div ref={pageWrapRef} className="relative shadow-2xl bg-white touch-none"
              style={{ cursor, width: pageSize.w * scale, height: pageSize.h * scale }}
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
              <canvas ref={canvasRef} className="block absolute inset-0" />

              {objs.filter((o) => o.page === page && o.kind === "text").map((o) => (
                <div key={o.id} className={cn("absolute group", selected === o.id && "ring-2 ring-blue-500")}
                  style={{ left: o.x * scale, top: o.y * scale, minWidth: 40 }}
                  onPointerDown={(e) => { e.stopPropagation(); setSelected(o.id); }}>
                  <div id={`t-${o.id}`} contentEditable suppressContentEditableWarning
                    onBlur={(e) => updateObj(o.id, { text: e.currentTarget.innerText })}
                    onPointerDown={(e) => e.stopPropagation()}
                    data-ph="Type…"
                    className="outline-none whitespace-pre leading-tight empty:before:content-[attr(data-ph)] empty:before:text-gray-400"
                    style={{
                      fontSize: (o.size ?? 14) * scale, color: o.color,
                      fontWeight: o.bold ? 700 : 400, fontStyle: o.italic ? "italic" : "normal",
                      fontFamily: "Helvetica, Arial, sans-serif",
                    }}>
                    {o.text}
                  </div>
                  {selected === o.id && (
                    <>
                      <div title="Drag to move"
                        onPointerDown={(e) => { e.stopPropagation(); const p = posOf(e); dragRef.current = { id: o.id, dx: p.x - o.x, dy: p.y - o.y }; }}
                        className="absolute -top-5 left-0 px-1.5 h-4 bg-blue-500 text-white text-[9px] rounded cursor-move flex items-center">⠿ move</div>
                      <button onClick={() => removeObj(o.id)}
                        className="absolute -top-5 -right-5 bg-red-500 text-white rounded-full p-0.5"><X className="h-3 w-3" /></button>
                    </>
                  )}
                </div>
              ))}

              {objs.filter((o) => o.page === page && o.kind === "image").map((o) => (
                <div key={o.id} className={cn("absolute", selected === o.id && "ring-2 ring-blue-500")}
                  style={{ left: o.x * scale, top: o.y * scale, width: o.w * scale, height: o.h * scale }}
                  onPointerDown={(e) => { e.stopPropagation(); setSelected(o.id); const p = posOf(e); dragRef.current = { id: o.id, dx: p.x - o.x, dy: p.y - o.y }; }}>
                  <img src={o.dataUrl} alt="" className="w-full h-full object-contain pointer-events-none" draggable={false} />
                  {selected === o.id && (
                    <>
                      <div title="Drag to resize"
                        onPointerDown={(e) => { e.stopPropagation(); dragRef.current = { id: o.id, dx: 0, dy: 0, resize: true }; }}
                        className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 bg-blue-500 border-2 border-white rounded-sm cursor-se-resize" />
                      <button onClick={() => removeObj(o.id)}
                        className="absolute -top-2.5 -right-2.5 bg-red-500 text-white rounded-full p-0.5"><X className="h-3 w-3" /></button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ═══ RESULT DRAWER ═══ */}
      {result && (
        <aside className="w-80 shrink-0 bg-white dark:bg-gray-800 border-l border-gray-200 dark:border-gray-700 flex flex-col">
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-gray-200 dark:border-gray-700">
            <span className="text-xs font-bold text-gray-700 dark:text-gray-200">{result.title}</span>
            <button onClick={() => setResult(null)} className="text-gray-400 hover:text-gray-600"><X className="h-4 w-4" /></button>
          </div>
          <textarea readOnly value={result.text}
            className="flex-1 p-3 text-[11px] leading-relaxed font-mono bg-gray-50 dark:bg-gray-900 text-gray-700 dark:text-gray-300 resize-none outline-none" />
          <div className="flex gap-2 p-3 border-t border-gray-200 dark:border-gray-700">
            <button onClick={() => { void navigator.clipboard.writeText(result.text); toast.success("Copied"); }}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
              <Check className="h-3.5 w-3.5" /> Copy
            </button>
            <button onClick={() => downloadText(result.text, `${fileName}.txt`)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors">
              <Download className="h-3.5 w-3.5" /> .txt
            </button>
          </div>
        </aside>
      )}

      {/* ═══ MODALS ═══ */}
      {modal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setModal(null)}>
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl p-5 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
            {modal === "split" && (
              <>
                <h3 className="font-bold text-sm mb-1 text-gray-900 dark:text-white">Export pages</h3>
                <p className="text-xs text-gray-500 mb-3">Pulls the pages you list into a new PDF. Document has {pageCount} pages.</p>
                <input autoFocus value={splitRange} onChange={(e) => setSplitRange(e.target.value)} placeholder="e.g. 1-3, 7, 10-12"
                  onKeyDown={(e) => e.key === "Enter" && doSplit()}
                  className="w-full text-sm px-3 py-2 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none focus:border-blue-400 mb-3" />
                <div className="flex gap-2">
                  <button onClick={() => setModal(null)} className="flex-1 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">Cancel</button>
                  <button onClick={doSplit} disabled={!!busy} className="flex-1 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">Export</button>
                </div>
              </>
            )}
            {modal === "watermark" && (
              <>
                <h3 className="font-bold text-sm mb-1 text-gray-900 dark:text-white">Add watermark</h3>
                <p className="text-xs text-gray-500 mb-3">Stamps diagonally across every page.</p>
                <input autoFocus value={wmText} onChange={(e) => setWmText(e.target.value)} placeholder="DRAFT"
                  className="w-full text-sm px-3 py-2 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none focus:border-blue-400 mb-3" />
                <div className="flex items-center gap-3 mb-3">
                  <input type="color" value={wmColor} onChange={(e) => setWmColor(e.target.value)} className="h-8 w-12 rounded border-0 cursor-pointer bg-transparent" />
                  <span className="text-xs text-gray-500">Opacity</span>
                  <input type="range" min={5} max={60} value={wmOpacity * 100} onChange={(e) => setWmOpacity(Number(e.target.value) / 100)} className="flex-1" />
                  <span className="text-xs text-gray-400 w-8">{Math.round(wmOpacity * 100)}%</span>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setModal(null)} className="flex-1 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">Cancel</button>
                  <button disabled={!!busy || !wmText.trim()}
                    onClick={() => { setModal(null); void docOp("Adding watermark", (b) => addWatermark(b, wmText, wmColor, wmOpacity), "Watermark added"); }}
                    className="flex-1 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">Apply</button>
                </div>
              </>
            )}
            {modal === "numbers" && (
              <>
                <h3 className="font-bold text-sm mb-1 text-gray-900 dark:text-white">Add page numbers</h3>
                <p className="text-xs text-gray-500 mb-3">Numbers every page in the document.</p>
                <div className="space-y-1.5 mb-3">
                  {([["bottom-center", "Bottom centre"], ["bottom-right", "Bottom right"], ["top-right", "Top right"]] as const).map(([v, l]) => (
                    <label key={v} className="flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700">
                      <input type="radio" checked={numPos === v} onChange={() => setNumPos(v)} />
                      <span className="text-sm text-gray-700 dark:text-gray-300">{l}</span>
                    </label>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setModal(null)} className="flex-1 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">Cancel</button>
                  <button disabled={!!busy}
                    onClick={() => { setModal(null); void docOp("Numbering", (b) => addPageNumbers(b, numPos), "Page numbers added"); }}
                    className="flex-1 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">Apply</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export { hexToRgb };
