import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as pdfjsLib from "pdfjs-dist";
import {
  ChevronLeft, ChevronRight, ZoomIn, ZoomOut, RotateCw, Download, FileText,
  Image as ImageIcon, Type, Pen, Highlighter, Square, Circle, Minus, MoveRight,
  Search, Scissors, Copy, Trash2, Bold, Italic, MousePointer, ScanText, Layers,
  Settings, Undo2, Redo2, Save, X, Loader2, ArrowUp, ArrowDown, Droplet, Hash,
  FilePlus, Check, Eraser, StickyNote, Stamp, Link2, PenLine, EyeOff, Crop,
  Gauge, FileImage, Moon, Sun, MoveUp, MoveDown, Lock, Wrench, MoveHorizontal,
  AlignLeft, AlignCenter, AlignRight,
} from "lucide-react";
import { useLocation } from "react-router-dom";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  type PdfObj, PdfOpenError, openPdf, repairPdf, renderThumbnails, extractAllText,
  searchPages, type SearchHit, pageToDataUrl, pageToBlob, downloadBlob, ocrPage,
  rotatePage, duplicatePage, deletePage, movePage, extractPages, mergePdfs,
  addPageNumbers, addWatermark, cropPages, resetCrop, optimisePdf, bakeObjects,
  downloadBytes, downloadText, parsePageRange, detectLines, type TextLine, type FontName,
} from "@/lib/pdf-tools";

type Tool =
  | "select" | "text" | "draw" | "highlight" | "rect" | "circle" | "line" | "arrow"
  | "image" | "note" | "stamp" | "link" | "redact" | "signature" | "eraser" | "edit";
type SidePanel = "tools" | "pages" | "search";
type Modal = "split" | "watermark" | "numbers" | "crop" | "images" | "signature" | "password" | null;

const TOOLS: { id: Tool; icon: React.ReactNode; label: string }[] = [
  { id: "select", icon: <MousePointer className="h-4 w-4" />, label: "Select" },
  { id: "edit", icon: <PenLine className="h-4 w-4" />, label: "Edit text" },
  { id: "text", icon: <Type className="h-4 w-4" />, label: "Text" },
  { id: "draw", icon: <Pen className="h-4 w-4" />, label: "Draw" },
  { id: "highlight", icon: <Highlighter className="h-4 w-4" />, label: "Highlight" },
  { id: "note", icon: <StickyNote className="h-4 w-4" />, label: "Note" },
  { id: "stamp", icon: <Stamp className="h-4 w-4" />, label: "Stamp" },
  { id: "signature", icon: <PenLine className="h-4 w-4" />, label: "Sign" },
  { id: "link", icon: <Link2 className="h-4 w-4" />, label: "Link" },
  { id: "rect", icon: <Square className="h-4 w-4" />, label: "Box" },
  { id: "circle", icon: <Circle className="h-4 w-4" />, label: "Ellipse" },
  { id: "line", icon: <Minus className="h-4 w-4" />, label: "Line" },
  { id: "arrow", icon: <MoveRight className="h-4 w-4" />, label: "Arrow" },
  { id: "image", icon: <ImageIcon className="h-4 w-4" />, label: "Image" },
  { id: "redact", icon: <EyeOff className="h-4 w-4" />, label: "Redact" },
  { id: "eraser", icon: <Eraser className="h-4 w-4" />, label: "Erase" },
];

const DRAG_TOOLS = new Set<Tool>(["draw", "highlight", "rect", "circle", "line", "arrow", "link", "redact"]);
const SWATCHES = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#3b82f6", "#8b5cf6", "#ec4899", "#000000"];
const HL_SWATCHES = ["#fef08a", "#86efac", "#93c5fd", "#f9a8d4", "#fca5a5", "#c4b5fd"];
const STAMPS = ["APPROVED", "DRAFT", "CONFIDENTIAL", "REVIEWED", "URGENT", "PAID", "VOID", "COPY"];
const CSS_FONT: Record<FontName, string> = {
  sans: "Helvetica, Arial, sans-serif", serif: "'Times New Roman', Times, serif", mono: "'Courier New', Courier, monospace",
};
const signature_ = (o: PdfObj) => [o.x, o.y, o.text?.trim(), o.size, !!o.bold, !!o.italic, o.font ?? "sans", o.color].join("|");

/** Width of typed text in PDF points. */
function textWidth(o: PdfObj, text = o.text ?? "") {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = `${o.italic ? "italic " : ""}${o.bold ? "bold " : ""}100px ${CSS_FONT[o.font ?? "sans"]}`;
  return Math.max(0, ...text.split("\n").map((l) => ctx.measureText(l).width)) * (o.size ?? 14) / 100;
}

const OCR_LANGS = [
  { code: "eng", label: "English" }, { code: "fra", label: "French" },
  { code: "spa", label: "Spanish" }, { code: "deu", label: "German" },
  { code: "por", label: "Portuguese" }, { code: "ita", label: "Italian" },
  { code: "hat", label: "Haitian Creole" }, { code: "ara", label: "Arabic" },
  { code: "chi_sim", label: "Chinese" }, { code: "rus", label: "Russian" },
];

interface Snapshot { objs: PdfObj[]; bytes: Uint8Array }

interface Props {
  load: (() => Promise<Uint8Array>) | null;
  fileName?: string;
  onSaveBytes?: (bytes: Uint8Array) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}

export function PdfEditor({ load, fileName = "document", onSaveBytes, onDirtyChange }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const mergeInputRef = useRef<HTMLInputElement>(null);

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1.1);
  const [fit, setFit] = useState<"none" | "width" | "page">("none");
  const [night, setNight] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState<PdfOpenError | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [visible, setVisible] = useState<Set<number>>(new Set([1]));

  const location = useLocation();
  const [tool, setTool] = useState<Tool>((location.state as { editText?: boolean } | null)?.editText ? "edit" : "select");
  const [lines, setLines] = useState<Record<number, TextLine[]>>({});
  const [panel, setPanel] = useState<SidePanel>("tools");
  const [objs, setObjs] = useState<PdfObj[]>([]);
  const [past, setPast] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const [color, setColor] = useState("#ef4444");
  const [hlColor, setHlColor] = useState("#fef08a");
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [fontSize, setFontSize] = useState(14);
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);
  const [font, setFont] = useState<FontName>("sans");
  const [stampText, setStampText] = useState("APPROVED");
  const [signature, setSignature] = useState<string | null>(() => localStorage.getItem("resurect-signature"));

  const draft = useRef<PdfObj | null>(null);
  const dragRef = useRef<{ id: string; dx: number; dy: number; resize?: boolean; moved?: boolean } | null>(null);
  const [tick, setTick] = useState(0);

  const [pageTexts, setPageTexts] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [result, setResult] = useState<{ title: string; text: string } | null>(null);
  const [ocrLang, setOcrLang] = useState("eng");
  const [ocrPct, setOcrPct] = useState(0);
  const [modal, setModal] = useState<Modal>(null);
  const [splitRange, setSplitRange] = useState("");
  const [wmText, setWmText] = useState("CONFIDENTIAL");
  const [wmColor, setWmColor] = useState("#ef4444");
  const [wmOpacity, setWmOpacity] = useState(0.18);
  const [numPos, setNumPos] = useState<"bottom-center" | "bottom-right" | "top-right">("bottom-center");
  const [crop, setCrop] = useState({ top: 0, right: 0, bottom: 0, left: 0, all: true });
  const [imgFmt, setImgFmt] = useState<"image/png" | "image/jpeg">("image/png");
  const [imgDpi, setImgDpi] = useState(2);
  const [imgRange, setImgRange] = useState("");

  const pageCount = sizes.length;

  /* ───────────── loading ───────────── */

  const adopt = useCallback(async (next: Uint8Array, pw?: string, keepPage = true) => {
    const doc = await openPdf(next, pw);
    const dims: { w: number; h: number }[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
      dims.push({ w: vp.width, h: vp.height });
    }
    setBytes(next.slice());
    setPdfDoc(doc);
    setSizes(dims);
    setPageTexts(null);
    setLines({});
    setFatal(null);
    setPage((p) => (keepPage ? Math.min(p, doc.numPages) : 1));
    void renderThumbnails(doc).then(setThumbs);
    return doc;
  }, []);

  const start = useCallback(async (pw?: string) => {
    if (!load) return;
    setLoading(true);
    try {
      await adopt(await load(), pw, false);
    } catch (e) {
      const err = e instanceof PdfOpenError ? e : new PdfOpenError((e as Error).message, "unknown");
      setFatal(err);
      if (err.reason === "password" || err.reason === "wrong-password") setModal("password");
    } finally {
      setLoading(false);
    }
  }, [load, adopt]);

  useEffect(() => { void start(); }, [start]);

  const tryRepair = () => run("Repairing", async () => {
    if (!load) return;
    const raw = await load();
    await adopt(await repairPdf(raw), undefined, false);
    toast.success("File repaired and opened");
  });

  /* ───────────── which pages are on screen ───────────── */

  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !pageCount) return;
    const io = new IntersectionObserver(
      (entries) => {
        setVisible((prev) => {
          const next = new Set(prev);
          let top: number | null = null;
          for (const e of entries) {
            const n = Number((e.target as HTMLElement).dataset.page);
            if (e.isIntersecting) { next.add(n); if (top === null || n < top) top = n; }
            else next.delete(n);
          }
          if (top !== null) setPage(top);
          return next;
        });
      },
      { root, rootMargin: "400px 0px" }
    );
    root.querySelectorAll("[data-page]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [pageCount]);

  // Fit-to-width / fit-to-page recalculation
  useEffect(() => {
    if (fit === "none" || !sizes.length || !scrollRef.current) return;
    const box = scrollRef.current.getBoundingClientRect();
    const { w, h } = sizes[Math.min(page, sizes.length) - 1];
    setScale(fit === "width" ? (box.width - 64) / w : Math.min((box.width - 64) / w, (box.height - 64) / h));
  }, [fit, sizes, page]);

  function goToPage(n: number) {
    setPage(n);
    scrollRef.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ───────────── object helpers ───────────── */

  function remember() {
    if (!bytes) return;
    setPast((p) => [...p.slice(-30), { objs, bytes }]);
    setFuture([]);
  }

  const commit = useCallback((next: PdfObj[]) => {
    remember();
    setObjs(next);
    setDirty(true);
  }, [objs, bytes]);

  const addObj = useCallback((o: PdfObj) => commit([...objs, o]), [commit, objs]);
  const updateObj = useCallback((id: string, patch: Partial<PdfObj>) => {
    setObjs((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
    setDirty(true);
  }, []);
  const removeObj = useCallback((id: string) => {
    // removing retyped text also removes its patch, bringing the original back
    const group = objs.find((o) => o.id === id)?.group;
    commit(objs.filter((o) => o.id !== id && (!group || o.group !== group)));
    setSelected(null);
  }, [commit, objs]);

  function arrange(dir: "front" | "back") {
    if (!selected) return;
    const o = objs.find((v) => v.id === selected);
    if (!o) return;
    const rest = objs.filter((v) => v.id !== selected);
    commit(dir === "front" ? [...rest, o] : [o, ...rest]);
  }

  async function restore(to: Snapshot) {
    setSelected(null);
    setObjs(to.objs);
    if (to.bytes === bytes) { setDirty(true); return; }
    setLines({});
    // The file itself changed since then: put that version back, and save it if nothing is pending.
    await run("Restoring", async () => {
      await adopt(to.bytes);
      if (!to.objs.length && onSaveBytes) { await onSaveBytes(to.bytes); setDirty(false); }
      else setDirty(true);
    });
  }
  function undo() {
    if (!past.length || !bytes || busy) return;
    setFuture((f) => [{ objs, bytes }, ...f]);
    setPast((p) => p.slice(0, -1));
    void restore(past[past.length - 1]);
  }
  function redo() {
    if (!future.length || !bytes || busy) return;
    setPast((p) => [...p, { objs, bytes }]);
    setFuture((f) => f.slice(1));
    void restore(future[0]);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
      if ((e.key === "Delete" || e.key === "Backspace") && selected) { e.preventDefault(); removeObj(selected); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      const nudged = objs.find((o) => o.id === selected && o.kind === "text");
      if (nudged && e.key.startsWith("Arrow")) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 0.5;
        updateObj(nudged.id, {
          x: nudged.x + (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0),
          y: nudged.y + (e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0),
        });
      }
      if (e.key === "Escape") { setSelected(null); setTool("select"); }
      if (e.key === "PageDown") goToPage(Math.min(pageCount, page + 1));
      if (e.key === "PageUp") goToPage(Math.max(1, page - 1));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* ───────────── pointer interaction ───────────── */

  // Read the current page the first time Edit text is used on it.
  const reading = useRef(new Set<number>());
  useEffect(() => {
    if (tool !== "edit" || !pdfDoc || lines[page] || reading.current.has(page)) return;
    reading.current.add(page);
    const id = toast.loading(`Finding the text on page ${page}…`);
    void (async () => {
      try {
        const found = await detectLines(await pageToDataUrl(pdfDoc, page), 2.2, ocrLang);
        setLines((all) => ({ ...all, [page]: found }));
        if (found.length) toast.success("Click any boxed line to retype it.", { id });
        else toast.info("No printed text found on this page. Use the Text tool to type on it.", { id });
      } catch (e) {
        toast.error(`Could not read the page: ${(e as Error).message}`, { id });
      } finally {
        reading.current.delete(page);
      }
    })();
  }, [tool, pdfDoc, page, lines, ocrLang]);

  useEffect(() => {
    onDirtyChange?.(dirty);
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, onDirtyChange]);

  // Opening a line and changing nothing must leave the printed original untouched.
  useEffect(() => {
    const idle = objs.filter((o) => o.original && o.id !== selected && o.original === signature_(o));
    if (!idle.length) return;
    const groups = new Set(idle.map((o) => o.group));
    const next = objs.filter((o) => !o.group || !groups.has(o.group));
    setObjs(next);
    setPast((p) => p.slice(0, -1));
    if (!next.length) setDirty(false);
  }, [objs, selected]);

  /** Covers the printed line with paper colour and puts editable text in its place. */
  function editLine(pageNum: number, line: TextLine) {
    const cover: PdfObj = { id: crypto.randomUUID(), page: pageNum, kind: "cover", group: `${pageNum}:${line.x}:${line.y}`, ...line.cover, color: line.paper };
    const text: PdfObj = { id: crypto.randomUUID(), page: pageNum, kind: "text", x: line.x, y: line.baseline - line.size, w: line.w, h: line.size * 1.4, color: line.ink, text: line.text, size: line.size, font, group: cover.group, box: { x: line.x, w: line.w } };
    text.original = signature_(text);
    commit([...objs, cover, text]);
    setSelected(text.id);
    setTimeout(() => document.getElementById(`t-${text.id}`)?.focus(), 30);
  }

  function hitTest(pageNum: number, x: number, y: number) {
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i];
      if (o.page !== pageNum || o.kind === "cover") continue;
      if (o.kind === "stroke" && o.points) {
        if (o.points.some((p) => Math.hypot(p.x - x, p.y - y) < 8)) return o;
        continue;
      }
      const x1 = Math.min(o.x, o.x + o.w) - 5, x2 = Math.max(o.x, o.x + o.w) + 5;
      const y1 = Math.min(o.y, o.y + o.h) - 5, y2 = Math.max(o.y, o.y + o.h) + 5;
      if (x >= x1 && x <= x2 && y >= y1 && y <= y2) return o;
    }
    return null;
  }

  function onDown(pageNum: number, x: number, y: number) {
    if (tool === "edit") { setSelected(null); return; }
    if (tool === "eraser") {
      const hit = hitTest(pageNum, x, y);
      if (hit) removeObj(hit.id);
      return;
    }
    if (tool === "select") {
      const hit = hitTest(pageNum, x, y);
      setSelected(hit?.id ?? null);
      if (hit) dragRef.current = { id: hit.id, dx: x - hit.x, dy: y - hit.y };
      return;
    }
    if (tool === "image") { imageInputRef.current?.click(); return; }
    if (tool === "signature") {
      if (!signature) { setModal("signature"); return; }
      placeImage(signature, pageNum, x, y, 180);
      return;
    }
    if (tool === "note") {
      const o: PdfObj = { id: crypto.randomUUID(), page: pageNum, kind: "note", x, y, w: 18, h: 18, color: "#fde047", text: "" };
      addObj(o); setSelected(o.id); setTool("select");
      setTimeout(() => document.getElementById(`note-${o.id}`)?.focus(), 30);
      return;
    }
    if (tool === "stamp") {
      const o: PdfObj = { id: crypto.randomUUID(), page: pageNum, kind: "stamp", x, y, w: stampText.length * 15 + 28, h: 40, color, text: stampText, size: 22 };
      addObj(o); setSelected(o.id); setTool("select");
      return;
    }
    if (tool === "text") {
      const o: PdfObj = { id: crypto.randomUUID(), page: pageNum, kind: "text", x, y, w: 160, h: fontSize * 1.4, color, text: "", size: fontSize, bold, italic };
      addObj(o); setSelected(o.id); setTool("select");
      setTimeout(() => document.getElementById(`t-${o.id}`)?.focus(), 30);
      return;
    }
    const kind = tool === "draw" ? "stroke" : tool;
    draft.current = {
      id: crypto.randomUUID(), page: pageNum, kind: kind as PdfObj["kind"], x, y, w: 0, h: 0,
      color: tool === "highlight" ? hlColor : tool === "redact" ? "#000000" : color,
      strokeWidth, opacity: tool === "highlight" ? 0.35 : 1,
      points: tool === "draw" ? [{ x, y }] : undefined,
    };
  }

  function onMove(x: number, y: number) {
    if (dragRef.current) {
      const d = dragRef.current;
      const o = objs.find((v) => v.id === d.id);
      if (!o) return;
      if (!d.moved) { d.moved = true; remember(); }
      if (d.resize) updateObj(d.id, { w: Math.max(20, x - o.x), h: Math.max(14, y - o.y) });
      else updateObj(d.id, { x: x - d.dx, y: y - d.dy });
      return;
    }
    if (!draft.current) return;
    if (draft.current.kind === "stroke") draft.current.points!.push({ x, y });
    else { draft.current.w = x - draft.current.x; draft.current.h = y - draft.current.y; }
    setTick((n) => n + 1);
  }

  function onUp() {
    if (dragRef.current) { dragRef.current = null; return; }
    const d = draft.current;
    draft.current = null;
    if (!d) return;
    if (d.kind === "stroke") {
      if ((d.points?.length ?? 0) < 2) return;
      const xs = d.points!.map((p) => p.x), ys = d.points!.map((p) => p.y);
      d.x = Math.min(...xs); d.y = Math.min(...ys);
      d.w = Math.max(...xs) - d.x; d.h = Math.max(...ys) - d.y;
    } else if (Math.abs(d.w) < 4 && Math.abs(d.h) < 4) return;
    if (d.kind !== "line" && d.kind !== "arrow") {
      if (d.w < 0) { d.x += d.w; d.w = -d.w; }
      if (d.h < 0) { d.y += d.h; d.h = -d.h; }
    }
    if (d.kind === "link") {
      const url = window.prompt("Link to which address?", "https://");
      if (!url || url === "https://") return;
      d.href = url;
      d.color = "#2563eb";
    }
    addObj(d);
    setSelected(d.id);
    setTool("select");
  }

  function placeImage(dataUrl: string, pageNum: number, x: number, y: number, maxW = 260) {
    const img = new window.Image();
    img.onload = () => {
      const r = Math.min(maxW / img.width, maxW / img.height, 1);
      const o: PdfObj = {
        id: crypto.randomUUID(), page: pageNum, kind: "image",
        x, y, w: img.width * r, h: img.height * r, color: "#000", dataUrl,
      };
      addObj(o); setSelected(o.id); setTool("select");
    };
    img.src = dataUrl;
  }

  function onImagePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\/(png|jpe?g)$/.test(file.type)) { toast.error("Use a PNG or JPEG image"); return; }
    const reader = new FileReader();
    reader.onload = () => placeImage(reader.result as string, page, 60, 60);
    reader.readAsDataURL(file);
  }

  /* ───────────── document operations ───────────── */

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    try { await fn(); }
    catch (err) { toast.error(err instanceof Error ? err.message : `${label} failed`); }
    finally { setBusy(null); }
  }

  const docOp = (label: string, fn: (b: Uint8Array) => Promise<Uint8Array>, done: string) =>
    run(label, async () => {
      if (!bytes) return;
      const next = await fn(bytes);
      remember();
      await adopt(next);
      setDirty(true);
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
    setResult({ title: "Extracted text", text: t.map((p, i) => `── Page ${i + 1} ──\n${p || "(no selectable text)"}`).join("\n\n") });
    if (!t.some((p) => p.trim())) toast.info("No text layer — try OCR instead.");
  });

  const doOcr = () => run("Running OCR", async () => {
    if (!pdfDoc) return;
    setOcrPct(0);
    const text = await ocrPage(await pageToDataUrl(pdfDoc, page), ocrLang, setOcrPct);
    setResult({ title: `OCR — page ${page}`, text: text.trim() || "(nothing recognised)" });
    toast.success("OCR complete");
  });

  const doSearch = () => run("Searching", async () => {
    const found = searchPages(await ensureText(), query);
    setHits(found);
    if (!found.length) toast.info(`No matches for "${query}"`);
  });

  const doSplit = () => run("Splitting", async () => {
    if (!bytes) return;
    const pages = parsePageRange(splitRange, pageCount);
    if (!pages.length) { toast.error("Enter pages like 1-3, 5"); return; }
    // from the edited file, so pending redactions can't be left out
    downloadBytes(await extractPages((await flatten())!, pages), `${fileName}-pages.pdf`);
    setModal(null);
    toast.success(`Exported ${pages.length} page${pages.length > 1 ? "s" : ""}`);
  });

  const doImages = () => run("Rendering images", async () => {
    if (!pdfDoc) return;
    const pages = imgRange.trim() ? parsePageRange(imgRange, pageCount) : [page];
    if (!pages.length) { toast.error("Enter pages like 1-3, 5"); return; }
    const ext = imgFmt === "image/png" ? "png" : "jpg";
    const src = objs.length ? await openPdf((await flatten())!) : pdfDoc;
    for (const n of pages) downloadBlob(await pageToBlob(src, n, imgDpi, imgFmt), `${fileName}-p${n}.${ext}`);
    if (src !== pdfDoc) void src.loadingTask.destroy();
    setModal(null);
    toast.success(`Saved ${pages.length} image${pages.length > 1 ? "s" : ""}`);
  });

  const doOptimise = () => run("Optimising", async () => {
    if (!bytes) return;
    const { bytes: out, saved } = await optimisePdf(bytes);
    await adopt(out);
    toast.success(saved > 0 ? `Saved ${(saved / 1024).toFixed(0)} KB` : "Already compact — no savings available");
  });

  function onMergePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !bytes) return;
    void run("Merging", async () => {
      const next = await mergePdfs(bytes, await file.arrayBuffer());
      remember();
      await adopt(next);
      setDirty(true);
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
    if (!onSaveBytes) return;
    if (objs.some((o) => o.kind === "redact") && !window.confirm(
      "Saving applies your redactions permanently. The content under them is deleted, and every page of this document becomes an image (text will no longer be selectable). This replaces the saved file. Continue?",
    )) return;
    const out = await flatten();
    if (!out) return;
    await onSaveBytes(out);
    const kept = Object.fromEntries(Object.entries(lines).map(([n, list]) => [n, list.flatMap((l) => {
      const o = objs.find((v) => v.kind === "text" && v.group === `${n}:${l.x}:${l.y}`);
      if (!o || o.original === signature_(o)) return [l];
      const text = o.text?.trim() ?? "";
      if (!text) return [];
      // the clickable box and its patch move to wherever the words are now
      const size = o.size ?? l.size, w = textWidth(o), baseline = o.y + size;
      const y = baseline - size * 0.8;
      return [{ ...l, x: o.x, y, w, h: size, baseline, size, text, ink: o.color, cover: { x: o.x - 1, y: y - size * 0.1, w: w + 2, h: size * 1.2 } }];
    })]));
    await adopt(out);
    setLines(kept);
    setObjs([]); setDirty(false);
    toast.success("Saved");
  });

  // The check mark: wait for the typed text to land, then write the file.
  const [saveNow, setSaveNow] = useState(false);
  useEffect(() => {
    if (!saveNow) return;
    setSaveNow(false);
    if (onSaveBytes && objs.some((o) => !o.original || o.original !== signature_(o))) void doSave();
  }, [saveNow]);
  const finishEdit = () => { setSelected(null); setSaveNow(true); };

  /* ───────────── render ───────────── */

  const sel = objs.find((o) => o.id === selected) ?? null;
  const liveObjs = useMemo(() => (draft.current ? [...objs, draft.current] : objs), [objs, tick]);

  if (!load) {
    return <div className="flex h-full items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-400 text-sm">No PDF attached to this document.</div>;
  }

  if (fatal && fatal.reason !== "password" && fatal.reason !== "wrong-password") {
    return (
      <div className="flex h-full items-center justify-center bg-gray-50 dark:bg-gray-900 p-8">
        <div className="max-w-md text-center">
          <div className="text-4xl mb-3">📄</div>
          <h3 className="font-bold text-gray-900 dark:text-white mb-1">{fatal.message}</h3>
          {fatal.hint && <p className="text-sm text-gray-500 mb-5">{fatal.hint}</p>}
          <div className="flex gap-2 justify-center">
            <button onClick={() => void start()} disabled={!!busy}
              className="px-4 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700">
              Try again
            </button>
            <button onClick={tryRepair} disabled={!!busy}
              className="flex items-center gap-1.5 px-4 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wrench className="h-3.5 w-3.5" />} Repair file
            </button>
          </div>
        </div>
      </div>
    );
  }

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
                <div className="grid grid-cols-3 gap-1.5">
                  {TOOLS.map((t) => (
                    <button key={t.id} onClick={() => { setTool(t.id); setSelected(null); }}
                      className={cn("flex flex-col items-center gap-1 p-2 rounded-lg text-[9px] font-medium border transition-all",
                        tool === t.id
                          ? "bg-blue-50 dark:bg-blue-900/40 border-blue-300 dark:border-blue-600 text-blue-700 dark:text-blue-300"
                          : "border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700")}>
                      {t.icon}{t.label}
                    </button>
                  ))}
                </div>
              </div>

              {tool === "redact" && (
                <p className="text-[10px] text-gray-500 leading-snug">
                  Drag over what to remove. It is deleted for good when you Save or Download, and the pages become images so nothing can be recovered.
                </p>
              )}

              {tool === "stamp" && (
                <div>
                  <SectionLabel>Stamp</SectionLabel>
                  <div className="grid grid-cols-2 gap-1">
                    {STAMPS.map((s) => (
                      <button key={s} onClick={() => setStampText(s)}
                        className={cn("px-2 py-1.5 text-[10px] font-bold rounded border transition-colors",
                          stampText === s ? "bg-blue-50 border-blue-300 text-blue-700" : "border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-400")}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {tool === "signature" && (
                <div>
                  <SectionLabel>Signature</SectionLabel>
                  {signature ? (
                    <>
                      <div className="border border-gray-200 dark:border-gray-600 rounded-lg p-2 bg-white mb-1.5">
                        <img src={signature} alt="Your signature" className="w-full h-12 object-contain" />
                      </div>
                      <p className="text-[10px] text-gray-400 mb-1.5">Click the page to place it.</p>
                    </>
                  ) : <p className="text-[10px] text-gray-400 mb-1.5">Draw a signature once and reuse it.</p>}
                  <button onClick={() => setModal("signature")}
                    className="w-full py-1.5 text-xs border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">
                    {signature ? "Redraw" : "Draw signature"}
                  </button>
                </div>
              )}

              {(tool === "text" || sel?.kind === "text" || sel?.kind === "stamp") && (
                <div>
                  <SectionLabel>Text</SectionLabel>
                  <div className="flex items-center gap-1.5">
                    <input type="number" min={6} max={96}
                      value={sel && (sel.kind === "text" || sel.kind === "stamp") ? sel.size ?? fontSize : fontSize}
                      onChange={(e) => { const v = Number(e.target.value); setFontSize(v); if (sel) updateObj(sel.id, { size: v, h: v * 1.4 }); }}
                      className="w-14 text-xs px-1.5 py-1 border border-gray-200 dark:border-gray-600 rounded bg-white dark:bg-gray-700 outline-none" />
                    <span className="text-xs text-gray-400">pt</span>
                    <select aria-label="Font" value={(sel?.kind === "text" ? sel.font : font) ?? "sans"}
                      onChange={(e) => { const v = e.target.value as FontName; setFont(v); if (sel?.kind === "text") updateObj(sel.id, { font: v }); }}
                      className="text-xs py-1 border border-gray-200 dark:border-gray-600 rounded bg-white dark:bg-gray-700">
                      <option value="sans">Arial</option><option value="serif">Times</option><option value="mono">Courier</option>
                    </select>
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
                        className={cn("h-6 w-6 rounded-full border-2", hlColor === c ? "border-blue-500 scale-110" : "border-transparent hover:scale-105")} />
                    ))}
                  </div>
                </div>
              ) : tool !== "select" && tool !== "eraser" && tool !== "redact" && (
                <div>
                  <SectionLabel>Colour &amp; width</SectionLabel>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {SWATCHES.map((c) => (
                      <button key={c} onClick={() => { setColor(c); if (sel) updateObj(sel.id, { color: c }); }} style={{ background: c }}
                        className={cn("h-6 w-6 rounded-full border-2", color === c ? "border-blue-500 scale-110" : "border-transparent hover:scale-105")} />
                    ))}
                    <input type="color" value={color} onChange={(e) => { setColor(e.target.value); if (sel) updateObj(sel.id, { color: e.target.value }); }}
                      className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent" />
                  </div>
                  {DRAG_TOOLS.has(tool) && (
                    <div className="flex items-center gap-2">
                      <input type="range" min={1} max={20} value={strokeWidth}
                        onChange={(e) => { const v = Number(e.target.value); setStrokeWidth(v); if (sel) updateObj(sel.id, { strokeWidth: v }); }}
                        className="flex-1 h-1.5" />
                      <span className="text-xs text-gray-400 w-5">{strokeWidth}</span>
                    </div>
                  )}
                </div>
              )}

              {sel && (
                <div>
                  <SectionLabel>Arrange object</SectionLabel>
                  <div className="flex gap-1.5">
                    <button onClick={() => arrange("front")} className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">
                      <MoveUp className="h-3 w-3" /> Front
                    </button>
                    <button onClick={() => arrange("back")} className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">
                      <MoveDown className="h-3 w-3" /> Back
                    </button>
                    <button onClick={() => removeObj(sel.id)} className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] border border-red-200 text-red-500 rounded-lg hover:bg-red-50">
                      <Trash2 className="h-3 w-3" /> Delete
                    </button>
                  </div>
                </div>
              )}

              <div>
                <SectionLabel>Recognise text</SectionLabel>
                <select value={ocrLang} onChange={(e) => setOcrLang(e.target.value)}
                  className="w-full text-xs px-2 py-1.5 mb-2 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none">
                  {OCR_LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                </select>
                <button onClick={doOcr} disabled={!!busy}
                  className="w-full flex items-center justify-center gap-2 px-2.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white">
                  <ScanText className="h-3.5 w-3.5" />{busy === "Running OCR" ? `OCR ${ocrPct}%` : "OCR this page"}
                </button>
                <button onClick={doExtract} disabled={!!busy}
                  className="w-full mt-1.5 flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300">
                  <FileText className="h-3.5 w-3.5 text-blue-500" /> Extract all text
                </button>
              </div>

              <div>
                <SectionLabel>Document</SectionLabel>
                <div className="space-y-0.5">
                  {[
                    { icon: <FilePlus className="h-3.5 w-3.5" />, label: "Merge another PDF", onClick: () => mergeInputRef.current?.click() },
                    { icon: <Scissors className="h-3.5 w-3.5" />, label: "Split / export pages", onClick: () => { setSplitRange(`${page}`); setModal("split"); } },
                    { icon: <Crop className="h-3.5 w-3.5" />, label: "Crop pages", onClick: () => setModal("crop") },
                    { icon: <FileImage className="h-3.5 w-3.5" />, label: "Export as images", onClick: () => { setImgRange(`${page}`); setModal("images"); } },
                    { icon: <Hash className="h-3.5 w-3.5" />, label: "Add page numbers", onClick: () => setModal("numbers") },
                    { icon: <Droplet className="h-3.5 w-3.5" />, label: "Add watermark", onClick: () => setModal("watermark") },
                    { icon: <Gauge className="h-3.5 w-3.5" />, label: "Optimise file size", onClick: doOptimise },
                    { icon: <Wrench className="h-3.5 w-3.5" />, label: "Repair document", onClick: tryRepair },
                  ].map((it) => (
                    <button key={it.label} onClick={it.onClick} disabled={!!busy}
                      className="w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 disabled:opacity-50">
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
                  <div key={n} className={cn("rounded-lg border-2 overflow-hidden group relative",
                    page === n ? "border-blue-500" : "border-transparent hover:border-gray-300")}>
                    <button onClick={() => goToPage(n)} className="w-full block">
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
                          className={cn("p-1 bg-white dark:bg-gray-700 rounded shadow border border-gray-200 dark:border-gray-600 disabled:opacity-30",
                            a.danger ? "hover:text-red-500" : "hover:text-blue-600")}>
                          {a.icon}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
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
                  className="px-3 py-2 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50">
                  {busy === "Searching" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Go"}
                </button>
              </div>
              {hits.length > 0 && (
                <>
                  <p className="text-[10px] text-gray-400 mt-3 mb-1.5">{hits.length} match{hits.length > 1 ? "es" : ""}</p>
                  <div className="space-y-1">
                    {hits.slice(0, 200).map((h, i) => (
                      <button key={i} onClick={() => goToPage(h.page)}
                        className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/30">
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
        <div className="flex items-center gap-1.5 px-3 py-2 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 shrink-0 flex-wrap">
          <button onClick={() => goToPage(Math.max(1, page - 1))} disabled={page === 1}
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
          <div className="flex items-center gap-1 text-xs">
            <input type="number" min={1} max={pageCount} value={page}
              onChange={(e) => goToPage(Math.max(1, Math.min(pageCount, Number(e.target.value) || 1)))}
              className="w-11 text-center border border-gray-200 dark:border-gray-600 rounded px-1 py-0.5 bg-white dark:bg-gray-700 outline-none" />
            <span className="text-gray-400">/ {pageCount}</span>
          </div>
          <button onClick={() => goToPage(Math.min(pageCount, page + 1))} disabled={page === pageCount}
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>

          <div className="w-px h-5 bg-gray-200 dark:bg-gray-600 mx-0.5" />
          <button onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)" className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30"><Undo2 className="h-4 w-4" /></button>
          <button onClick={redo} disabled={!future.length} title="Redo" className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30"><Redo2 className="h-4 w-4" /></button>

          <div className="w-px h-5 bg-gray-200 dark:bg-gray-600 mx-0.5" />
          <button onClick={() => { setFit("none"); setScale((s) => Math.max(0.25, +(s - 0.15).toFixed(2))); }} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700"><ZoomOut className="h-4 w-4" /></button>
          <span className="text-xs w-11 text-center">{Math.round(scale * 100)}%</span>
          <button onClick={() => { setFit("none"); setScale((s) => Math.min(5, +(s + 0.15).toFixed(2))); }} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700"><ZoomIn className="h-4 w-4" /></button>
          <button onClick={() => setFit(fit === "width" ? "none" : "width")} title="Fit width"
            className={cn("p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700", fit === "width" && "bg-blue-100 text-blue-600")}><MoveHorizontal className="h-4 w-4" /></button>
          <button onClick={() => setFit(fit === "page" ? "none" : "page")} title="Fit page"
            className={cn("p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700", fit === "page" && "bg-blue-100 text-blue-600")}><Square className="h-4 w-4" /></button>
          <button onClick={() => setNight((v) => !v)} title="Reading mode" className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700">
            {night ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button onClick={() => docOp("Rotating", (b) => rotatePage(b, page, 90), "Page rotated")} disabled={!!busy} title="Rotate page"
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40"><RotateCw className="h-4 w-4" /></button>

          <div className="flex-1" />
          {busy && <span className="text-xs text-blue-500 flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />{busy}…</span>}
          {dirty && !busy && <span className="text-xs text-amber-500 font-medium">Unsaved edits</span>}
          {onSaveBytes && (
            <button onClick={doSave} disabled={!!busy || !dirty}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-40">
              <Save className="h-3.5 w-3.5" /> Save
            </button>
          )}
          <button onClick={doDownload} disabled={!!busy}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg">
            <Download className="h-3.5 w-3.5" /> Download
          </button>
        </div>

        <div ref={scrollRef} className={cn("flex-1 overflow-auto p-6 space-y-5", night ? "bg-black" : "bg-gray-200 dark:bg-gray-950")}>
          {loading ? (
            <div className="flex items-center justify-center gap-2 text-sm text-gray-400 mt-20"><Loader2 className="h-5 w-5 animate-spin" /> Loading PDF…</div>
          ) : (
            sizes.map((size, i) => (
              <PageView
                key={i + 1}
                pageNum={i + 1}
                size={size}
                scale={scale}
                night={night}
                active={visible.has(i + 1)}
                pdfDoc={pdfDoc}
                objs={liveObjs.filter((o) => o.page === i + 1)}
                selected={selected}
                tool={tool}
                lines={tool === "edit" ? lines[i + 1]?.filter((l) => !objs.some((o) => o.group === `${i + 1}:${l.x}:${l.y}`)) : undefined}
                onEditLine={editLine}
                onDown={onDown}
                onMove={onMove}
                onUp={onUp}
                onSelect={setSelected}
                onDone={finishEdit}
                onUpdate={updateObj}
                onRemove={removeObj}
                startDrag={(id, dx, dy, resize) => { dragRef.current = { id, dx, dy, resize }; }}
              />
            ))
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
              className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">
              <Check className="h-3.5 w-3.5" /> Copy
            </button>
            <button onClick={() => downloadText(result.text, `${fileName}.txt`)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-lg">
              <Download className="h-3.5 w-3.5" /> .txt
            </button>
          </div>
        </aside>
      )}

      {/* ═══ MODALS ═══ */}
      {modal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => modal !== "password" && setModal(null)}>
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl p-5 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
            {modal === "password" && (
              <>
                <h3 className="font-bold text-sm mb-1 flex items-center gap-2 text-gray-900 dark:text-white"><Lock className="h-4 w-4 text-amber-500" /> Password required</h3>
                <p className="text-xs text-gray-500 mb-3">{fatal?.reason === "wrong-password" ? "That password was not accepted. Try again." : "This PDF is protected. Enter its password to open it."}</p>
                <input autoFocus type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { setModal(null); void start(password); } }}
                  className="w-full text-sm px-3 py-2 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none focus:border-blue-400 mb-3" />
                <button onClick={() => { setModal(null); void start(password); }} disabled={!password}
                  className="w-full py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">Unlock</button>
              </>
            )}
            {modal === "signature" && <SignaturePad onDone={(d) => { setSignature(d); localStorage.setItem("resurect-signature", d); setModal(null); setTool("signature"); toast.success("Signature saved — click the page to place it"); }} onCancel={() => setModal(null)} />}
            {modal === "split" && (
              <>
                <h3 className="font-bold text-sm mb-1 text-gray-900 dark:text-white">Export pages</h3>
                <p className="text-xs text-gray-500 mb-3">Pulls the pages you list into a new PDF. {pageCount} pages total.</p>
                <input autoFocus value={splitRange} onChange={(e) => setSplitRange(e.target.value)} placeholder="e.g. 1-3, 7, 10-12"
                  onKeyDown={(e) => e.key === "Enter" && doSplit()}
                  className="w-full text-sm px-3 py-2 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none focus:border-blue-400 mb-3" />
                <ModalButtons onCancel={() => setModal(null)} onOk={doSplit} okLabel="Export" busy={!!busy} />
              </>
            )}
            {modal === "images" && (
              <>
                <h3 className="font-bold text-sm mb-1 text-gray-900 dark:text-white">Export as images</h3>
                <p className="text-xs text-gray-500 mb-3">Saves each page as a picture file.</p>
                <input value={imgRange} onChange={(e) => setImgRange(e.target.value)} placeholder={`Pages — e.g. 1-3 (blank = page ${page})`}
                  className="w-full text-sm px-3 py-2 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none focus:border-blue-400 mb-2.5" />
                <div className="flex gap-2 mb-2.5">
                  {(["image/png", "image/jpeg"] as const).map((f) => (
                    <button key={f} onClick={() => setImgFmt(f)}
                      className={cn("flex-1 py-1.5 text-xs rounded-lg border", imgFmt === f ? "bg-blue-50 border-blue-300 text-blue-700" : "border-gray-200 dark:border-gray-600 text-gray-500")}>
                      {f === "image/png" ? "PNG" : "JPEG"}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-xs text-gray-500">Quality</span>
                  <input type="range" min={1} max={4} step={0.5} value={imgDpi} onChange={(e) => setImgDpi(Number(e.target.value))} className="flex-1" />
                  <span className="text-xs text-gray-400 w-10">{imgDpi}×</span>
                </div>
                <ModalButtons onCancel={() => setModal(null)} onOk={doImages} okLabel="Export" busy={!!busy} />
              </>
            )}
            {modal === "crop" && (
              <>
                <h3 className="font-bold text-sm mb-1 text-gray-900 dark:text-white">Crop pages</h3>
                <p className="text-xs text-gray-500 mb-3">Points trimmed from each edge (72 points = 1 inch).</p>
                <div className="grid grid-cols-2 gap-2 mb-3">
                  {(["top", "right", "bottom", "left"] as const).map((side) => (
                    <label key={side} className="text-xs text-gray-500">
                      <span className="capitalize">{side}</span>
                      <input type="number" min={0} value={crop[side]} onChange={(e) => setCrop({ ...crop, [side]: Number(e.target.value) })}
                        className="w-full mt-0.5 text-sm px-2 py-1.5 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none" />
                    </label>
                  ))}
                </div>
                <label className="flex items-center gap-2 mb-3 cursor-pointer">
                  <input type="checkbox" checked={crop.all} onChange={(e) => setCrop({ ...crop, all: e.target.checked })} />
                  <span className="text-xs text-gray-600 dark:text-gray-400">Apply to all pages (otherwise page {page} only)</span>
                </label>
                <div className="flex gap-2">
                  <button onClick={() => { setModal(null); void docOp("Resetting crop", resetCrop, "Crop reset"); }}
                    className="flex-1 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">Reset</button>
                  <button disabled={!!busy}
                    onClick={() => { setModal(null); const pages = crop.all ? Array.from({ length: pageCount }, (_, i) => i + 1) : [page]; void docOp("Cropping", (b) => cropPages(b, pages, crop), "Pages cropped"); }}
                    className="flex-1 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">Crop</button>
                </div>
              </>
            )}
            {modal === "watermark" && (
              <>
                <h3 className="font-bold text-sm mb-1 text-gray-900 dark:text-white">Add watermark</h3>
                <p className="text-xs text-gray-500 mb-3">Stamps diagonally across every page.</p>
                <input autoFocus value={wmText} onChange={(e) => setWmText(e.target.value)}
                  className="w-full text-sm px-3 py-2 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none focus:border-blue-400 mb-3" />
                <div className="flex items-center gap-3 mb-3">
                  <input type="color" value={wmColor} onChange={(e) => setWmColor(e.target.value)} className="h-8 w-12 rounded border-0 cursor-pointer bg-transparent" />
                  <span className="text-xs text-gray-500">Opacity</span>
                  <input type="range" min={5} max={60} value={wmOpacity * 100} onChange={(e) => setWmOpacity(Number(e.target.value) / 100)} className="flex-1" />
                  <span className="text-xs text-gray-400 w-8">{Math.round(wmOpacity * 100)}%</span>
                </div>
                <ModalButtons onCancel={() => setModal(null)} busy={!!busy}
                  onOk={() => { setModal(null); void docOp("Adding watermark", (b) => addWatermark(b, wmText, wmColor, wmOpacity), "Watermark added"); }} okLabel="Apply" />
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
                <ModalButtons onCancel={() => setModal(null)} busy={!!busy}
                  onOk={() => { setModal(null); void docOp("Numbering", (b) => addPageNumbers(b, numPos), "Page numbers added"); }} okLabel="Apply" />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ModalButtons({ onCancel, onOk, okLabel, busy }: { onCancel: () => void; onOk: () => void; okLabel: string; busy: boolean }) {
  return (
    <div className="flex gap-2">
      <button onClick={onCancel} className="flex-1 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">Cancel</button>
      <button onClick={onOk} disabled={busy} className="flex-1 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">{okLabel}</button>
    </div>
  );
}

/* ───────────── one page ───────────── */

interface PageViewProps {
  pageNum: number;
  size: { w: number; h: number };
  scale: number;
  night: boolean;
  active: boolean;
  pdfDoc: pdfjsLib.PDFDocumentProxy | null;
  objs: PdfObj[];
  selected: string | null;
  tool: Tool;
  lines?: TextLine[];
  onEditLine: (page: number, line: TextLine) => void;
  onDown: (page: number, x: number, y: number) => void;
  onMove: (x: number, y: number) => void;
  onUp: () => void;
  onSelect: (id: string | null) => void;
  onDone: () => void;
  onUpdate: (id: string, patch: Partial<PdfObj>) => void;
  onRemove: (id: string) => void;
  startDrag: (id: string, dx: number, dy: number, resize?: boolean) => void;
}

function PageView({
  pageNum, size, scale, night, active, pdfDoc, objs, selected, tool,
  onDown, onMove, onUp, onSelect, onUpdate, onRemove, startDrag, lines, onEditLine, onDone,
}: PageViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const taskRef = useRef<{ cancel: () => void } | null>(null);
  const W = size.w * scale;
  const H = size.h * scale;

  useEffect(() => {
    if (!active || !pdfDoc || !canvasRef.current) return;
    let dead = false;
    (async () => {
      const p = await pdfDoc.getPage(pageNum);
      if (dead || !canvasRef.current) return;
      const vp = p.getViewport({ scale });
      const canvas = canvasRef.current;
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext("2d")!;
      taskRef.current?.cancel();
      const task = p.render({ canvasContext: ctx, canvas, viewport: vp });
      taskRef.current = task;
      try { await task.promise; } catch { return; }
      if (dead) return;
      drawObjects(ctx, objs, scale, selected);
    })();
    return () => { dead = true; };
  }, [active, pdfDoc, pageNum, scale, objs, selected]);

  function pos(e: React.PointerEvent) {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  }

  const cursor = tool === "select" ? "default"
    : tool === "text" || tool === "note" ? "text"
      : tool === "eraser" ? "not-allowed" : "crosshair";

  return (
    <div data-page={pageNum} className="flex justify-center">
      <div ref={wrapRef} className="relative shadow-2xl bg-white touch-none shrink-0"
        style={{ width: W, height: H, cursor }}
        onPointerDown={(e) => { const p = pos(e); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); onDown(pageNum, p.x, p.y); }}
        onPointerMove={(e) => { const p = pos(e); onMove(p.x, p.y); }}
        onPointerUp={onUp}
        onPointerCancel={onUp}>
        <canvas ref={canvasRef} className="block absolute inset-0" style={night ? { filter: "invert(1) hue-rotate(180deg)" } : undefined} />
        {!active && <div className="absolute inset-0 flex items-center justify-center text-xs text-gray-300">Page {pageNum}</div>}

        {lines?.map((l) => (
          <button key={`${l.x}-${l.y}`} type="button" title={`Edit: ${l.text}`} aria-label={`Edit line: ${l.text}`}
            onPointerDown={(e) => e.stopPropagation()} onClick={() => onEditLine(pageNum, l)}
            className="absolute border border-dashed border-blue-400 hover:bg-blue-400/20 cursor-text"
            style={{ left: l.x * scale, top: l.y * scale, width: l.w * scale, height: l.h * scale }} />
        ))}

        {objs.filter((o) => o.kind === "text").map((o) => {
          const size = o.size ?? 14;
          const right = o.x + textWidth(o), top = o.y + size * 0.25, bottom = o.y + size;
          const clash = lines?.some((l) => Math.min(right, l.x + l.w) - Math.max(o.x, l.x) > 1.5
            && Math.min(bottom, l.y + l.h) - Math.max(top, l.y) > Math.min(size, l.h) * 0.3);
          const nudge = (dx: number, dy: number) => onUpdate(o.id, { x: o.x + dx, y: o.y + dy });
          const tool_ = (on?: boolean) => cn("h-6 min-w-6 px-1 rounded flex items-center justify-center", on ? "bg-blue-100 text-blue-700" : "hover:bg-gray-100 text-gray-700");
          return (
          <div key={o.id} className={cn("absolute group", selected === o.id && (clash ? "ring-2 ring-red-500" : "ring-2 ring-blue-500"))}
            style={{ left: o.x * scale, top: o.y * scale, minWidth: 40 }}
            onPointerDown={(e) => { e.stopPropagation(); onSelect(o.id); }}>
            <div id={`t-${o.id}`} contentEditable suppressContentEditableWarning data-ph="Type…"
              onBlur={(e) => onUpdate(o.id, { text: e.currentTarget.innerText })}
              onKeyDown={(e) => {
                if (e.altKey && e.key.startsWith("Arrow")) {
                  e.preventDefault();
                  nudge(e.key === "ArrowLeft" ? -0.5 : e.key === "ArrowRight" ? 0.5 : 0, e.key === "ArrowUp" ? -0.5 : e.key === "ArrowDown" ? 0.5 : 0);
                  return;
                }
                if (e.key !== "Escape" && !(e.key === "Enter" && !e.shiftKey)) return;
                e.preventDefault(); e.stopPropagation();
                e.currentTarget.blur();
                if (e.key === "Enter") onDone(); else onSelect(null);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="outline-none whitespace-pre leading-tight empty:before:content-[attr(data-ph)] empty:before:text-gray-400"
              style={{
                fontSize: (o.size ?? 14) * scale, color: o.color,
                fontWeight: o.bold ? 700 : 400, fontStyle: o.italic ? "italic" : "normal",
                fontFamily: CSS_FONT[o.font ?? "sans"],
              }}>
              {o.text}
            </div>
            {selected === o.id && (
              <>
                <div onPointerDown={(e) => e.stopPropagation()}
                  className={cn("absolute z-20 w-max flex items-center gap-0.5 whitespace-nowrap rounded-lg border border-gray-200 bg-white p-1 shadow-lg text-xs",
                    o.y * scale < 90 ? "top-full mt-1" : "bottom-full mb-1")}
                  style={{ left: Math.min(0, W - o.x * scale - 440) }}>
                  <div title="Drag to move (arrow keys nudge; hold Alt while typing)"
                    onPointerDown={(e) => { e.stopPropagation(); const p = pos(e); startDrag(o.id, p.x - o.x, p.y - o.y); }}
                    className="px-1.5 h-6 bg-blue-500 text-white rounded cursor-move flex items-center">⠿</div>
                  <select aria-label="Text font" value={o.font ?? "sans"} onChange={(e) => onUpdate(o.id, { font: e.target.value as FontName })}
                    className="h-6 rounded border border-gray-200 bg-white text-gray-700">
                    <option value="sans">Arial</option><option value="serif">Times</option><option value="mono">Courier</option>
                  </select>
                  <button className={tool_()} title="Smaller" aria-label="Smaller" onClick={() => onUpdate(o.id, { size: Math.max(4, size - 0.5), y: o.y + 0.5 })}>A−</button>
                  <span className="w-7 text-center text-gray-500">{Math.round(size * 10) / 10}</span>
                  <button className={tool_()} title="Bigger" aria-label="Bigger" onClick={() => onUpdate(o.id, { size: size + 0.5, y: o.y - 0.5 })}>A+</button>
                  <button className={tool_(o.bold)} title="Bold" aria-label="Bold" onClick={() => onUpdate(o.id, { bold: !o.bold })}><Bold className="h-3.5 w-3.5" /></button>
                  <button className={tool_(o.italic)} title="Italic" aria-label="Italic" onClick={() => onUpdate(o.id, { italic: !o.italic })}><Italic className="h-3.5 w-3.5" /></button>
                  <input type="color" aria-label="Text colour" title="Text colour" value={o.color} onChange={(e) => onUpdate(o.id, { color: e.target.value })}
                    className="h-6 w-6 cursor-pointer border-0 bg-transparent p-0" />
                  {o.box && ([["Left", AlignLeft, 0], ["Centre", AlignCenter, 0.5], ["Right", AlignRight, 1]] as const).map(([name, Icon, k]) => (
                    <button key={name} className={tool_()} title={`Align ${name.toLowerCase()}`} aria-label={`Align ${name.toLowerCase()}`}
                      onClick={() => onUpdate(o.id, { x: o.box!.x + (o.box!.w - textWidth(o)) * k })}><Icon className="h-3.5 w-3.5" /></button>
                  ))}
                  <button onPointerDown={(e) => e.stopPropagation()} onClick={onDone} title="Save and close (Enter)"
                    className="px-2 h-6 bg-emerald-600 text-white text-xs font-semibold rounded flex items-center gap-1"><Check className="h-3.5 w-3.5" /> Save</button>
                  <button onPointerDown={(e) => e.stopPropagation()} onClick={() => onRemove(o.id)}
                    title={o.group ? "Put the original back" : "Delete"} aria-label={o.group ? "Put the original back" : "Delete"}
                    className="h-6 w-6 bg-red-500 text-white rounded flex items-center justify-center"><X className="h-3 w-3" /></button>
                  {clash && <span role="alert" className="px-1 font-semibold text-red-600">Overlaps other text</span>}
                </div>
              </>
            )}
          </div>
          );
        })}

        {objs.filter((o) => o.kind === "image").map((o) => (
          <div key={o.id} className={cn("absolute", selected === o.id && "ring-2 ring-blue-500")}
            style={{ left: o.x * scale, top: o.y * scale, width: o.w * scale, height: o.h * scale }}
            onPointerDown={(e) => { e.stopPropagation(); onSelect(o.id); const p = pos(e); startDrag(o.id, p.x - o.x, p.y - o.y); }}>
            <img src={o.dataUrl} alt="" className="w-full h-full object-contain pointer-events-none" draggable={false} />
            {selected === o.id && (
              <>
                <div onPointerDown={(e) => { e.stopPropagation(); startDrag(o.id, 0, 0, true); }} title="Drag to resize"
                  className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 bg-blue-500 border-2 border-white rounded-sm cursor-se-resize" />
                <button onClick={() => onRemove(o.id)} className="absolute -top-2.5 -right-2.5 bg-red-500 text-white rounded-full p-0.5"><X className="h-3 w-3" /></button>
              </>
            )}
          </div>
        ))}

        {objs.filter((o) => o.kind === "note").map((o) => (
          <div key={o.id} className="absolute" style={{ left: o.x * scale, top: o.y * scale }}
            onPointerDown={(e) => { e.stopPropagation(); onSelect(o.id); }}>
            <div onPointerDown={(e) => { e.stopPropagation(); const p = pos(e); startDrag(o.id, p.x - o.x, p.y - o.y); }}
              className="h-[18px] w-[18px] rounded-sm border border-black/40 flex items-center justify-center text-[11px] font-bold cursor-move shadow"
              style={{ background: o.color }}>!</div>
            {selected === o.id && (
              <div className="absolute left-6 top-0 w-52 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg shadow-xl p-2 z-10"
                onPointerDown={(e) => e.stopPropagation()}>
                <textarea id={`note-${o.id}`} defaultValue={o.text} placeholder="Add a comment…"
                  onBlur={(e) => onUpdate(o.id, { text: e.target.value })}
                  className="w-full h-16 text-[11px] resize-none outline-none bg-transparent text-gray-800 dark:text-gray-100" />
                <div className="flex items-center justify-between">
                  <div className="flex gap-1">
                    {["#fde047", "#86efac", "#93c5fd", "#fca5a5"].map((c) => (
                      <button key={c} onClick={() => onUpdate(o.id, { color: c })} style={{ background: c }}
                        className={cn("h-4 w-4 rounded-full border", o.color === c ? "border-blue-500" : "border-transparent")} />
                    ))}
                  </div>
                  <button onClick={() => onRemove(o.id)} className="text-red-500 hover:text-red-600"><Trash2 className="h-3 w-3" /></button>
                </div>
              </div>
            )}
          </div>
        ))}

        {objs.filter((o) => o.kind === "stamp").map((o) => (
          <div key={o.id} className={cn("absolute flex items-center justify-center font-black tracking-wider rounded cursor-move select-none",
            selected === o.id && "ring-2 ring-blue-500")}
            style={{
              left: o.x * scale, top: o.y * scale,
              fontSize: (o.size ?? 22) * scale, color: o.color,
              border: `${2.5 * scale}px solid ${o.color}`, background: `${o.color}1a`,
              padding: `${9 * scale}px ${14 * scale}px`,
            }}
            onPointerDown={(e) => { e.stopPropagation(); onSelect(o.id); const p = pos(e); startDrag(o.id, p.x - o.x, p.y - o.y); }}>
            {o.text}
            {selected === o.id && (
              <button onClick={() => onRemove(o.id)} className="absolute -top-2.5 -right-2.5 bg-red-500 text-white rounded-full p-0.5"><X className="h-3 w-3" /></button>
            )}
          </div>
        ))}

        {objs.filter((o) => o.kind === "link").map((o) => (
          <a key={o.id} href={o.href} target="_blank" rel="noreferrer" title={o.href}
            className={cn("absolute border-b-2 border-blue-500 bg-blue-500/10 hover:bg-blue-500/20", selected === o.id && "ring-2 ring-blue-500")}
            style={{ left: o.x * scale, top: o.y * scale, width: o.w * scale, height: o.h * scale }}
            onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); onSelect(o.id); const p = pos(e); startDrag(o.id, p.x - o.x, p.y - o.y); }} />
        ))}
      </div>
    </div>
  );
}

/** Shapes, strokes, highlights and redactions are painted straight onto the canvas. */
function drawObjects(ctx: CanvasRenderingContext2D, objs: PdfObj[], scale: number, selected: string | null) {
  for (const o of objs) {
    if (["text", "image", "note", "stamp", "link"].includes(o.kind)) continue;
    ctx.save();
    ctx.strokeStyle = o.color;
    ctx.fillStyle = o.color;
    ctx.lineWidth = (o.strokeWidth ?? 2) * scale;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const X = o.x * scale, Y = o.y * scale, W = o.w * scale, Hh = o.h * scale;
    switch (o.kind) {
      case "cover":
        ctx.fillRect(X, Y, W, Hh);
        break;
      case "highlight":
        ctx.globalAlpha = o.opacity ?? 0.35;
        ctx.fillRect(X, Y, W, Hh);
        break;
      case "redact":
        ctx.fillStyle = "#000";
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
        ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(X + W, Y + Hh); ctx.stroke();
        break;
      case "arrow": {
        const x2 = X + W, y2 = Y + Hh;
        ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(x2, y2); ctx.stroke();
        const a = Math.atan2(y2 - Y, x2 - X);
        const head = (10 + (o.strokeWidth ?? 2) * 2) * scale;
        ctx.beginPath();
        ctx.moveTo(x2, y2); ctx.lineTo(x2 - head * Math.cos(a - Math.PI / 7), y2 - head * Math.sin(a - Math.PI / 7));
        ctx.moveTo(x2, y2); ctx.lineTo(x2 - head * Math.cos(a + Math.PI / 7), y2 - head * Math.sin(a + Math.PI / 7));
        ctx.stroke();
        break;
      }
      case "stroke":
        if (!o.points || o.points.length < 2) break;
        ctx.beginPath();
        ctx.moveTo(o.points[0].x * scale, o.points[0].y * scale);
        o.points.slice(1).forEach((p) => ctx.lineTo(p.x * scale, p.y * scale));
        ctx.stroke();
        break;
    }
    if (o.id === selected) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(Math.min(X, X + W) - 4, Math.min(Y, Y + Hh) - 4, Math.abs(W) + 8, Math.abs(Hh) + 8);
    }
    ctx.restore();
  }
}

/* ───────────── signature pad ───────────── */

function SignaturePad({ onDone, onCancel }: { onDone: (dataUrl: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);

  function pos(e: React.PointerEvent) {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  return (
    <>
      <h3 className="font-bold text-sm mb-1 text-gray-900 dark:text-white">Draw your signature</h3>
      <p className="text-xs text-gray-500 mb-3">Use a mouse, trackpad or finger. It is saved on this device only.</p>
      <canvas ref={ref} width={340} height={140}
        className="w-full border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg bg-white touch-none cursor-crosshair mb-1"
        onPointerDown={(e) => {
          drawing.current = true; setEmpty(false);
          const ctx = ref.current!.getContext("2d")!;
          const p = pos(e);
          ctx.strokeStyle = "#111"; ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.lineJoin = "round";
          ctx.beginPath(); ctx.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = ref.current!.getContext("2d")!;
          const p = pos(e);
          ctx.lineTo(p.x, p.y); ctx.stroke();
        }}
        onPointerUp={() => { drawing.current = false; }}
        onPointerLeave={() => { drawing.current = false; }} />
      <button onClick={() => { ref.current!.getContext("2d")!.clearRect(0, 0, 340, 140); setEmpty(true); }}
        className="text-[11px] text-gray-400 hover:text-gray-600 mb-3">Clear</button>
      <div className="flex gap-2">
        <button onClick={onCancel} className="flex-1 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700">Cancel</button>
        <button disabled={empty} onClick={() => onDone(ref.current!.toDataURL("image/png"))}
          className="flex-1 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">Use signature</button>
      </div>
    </>
  );
}
