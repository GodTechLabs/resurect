import { useEffect, useRef, useState, useCallback } from "react";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist";
import {
  ChevronLeft, ChevronRight, ZoomIn, ZoomOut, RotateCw,
  Download, FileText, Image, Type, Pen, Highlighter, Square,
  Maximize2, Search, Scissors, Copy, Trash2,
  AlignLeft, AlignCenter, AlignRight, Bold, Italic,
  MousePointer, Hand, ScanText, Layers, Hash, Settings,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

type Tool = "select" | "pan" | "text" | "draw" | "highlight" | "shape" | "image";
type SidePanel = "tools" | "pages" | "search";

interface TextAnnotation {
  id: string; x: number; y: number; page: number;
  text: string; size: number; bold: boolean; italic: boolean;
  color: string; align: "left" | "center" | "right";
}

interface DrawStroke {
  id: string; page: number;
  points: { x: number; y: number }[];
  color: string; width: number;
}

interface HighlightBox {
  id: string; page: number;
  x: number; y: number; w: number; h: number;
  color: string;
}

export function PdfEditor({ storageUrl }: { storageUrl: string | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.0);
  const [rotation, setRotation] = useState(0);
  const [loading, setLoading] = useState(false);
  const [activeTool, setActiveTool] = useState<Tool>("select");
  const [sidePanel, setSidePanel] = useState<SidePanel>("tools");
  const [annotations, setAnnotations] = useState<TextAnnotation[]>([]);
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [highlights, setHighlights] = useState<HighlightBox[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const currentStroke = useRef<{ x: number; y: number }[]>([]);
  const [drawColor, setDrawColor] = useState("#ef4444");
  const [drawWidth, setDrawWidth] = useState(3);
  const [hlColor, setHlColor] = useState("#fef08a");
  const [hlStart, setHlStart] = useState<{ x: number; y: number } | null>(null);
  const [hlRect, setHlRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [textFontSize, setTextFontSize] = useState(14);
  const [textBold, setTextBold] = useState(false);
  const [textItalic, setTextItalic] = useState(false);
  const [textColor, setTextColor] = useState("#000000");
  const [textAlign, setTextAlign] = useState<"left" | "center" | "right">("left");
  const [searchQuery, setSearchQuery] = useState("");
  const [pageThumbs, setPageThumbs] = useState<string[]>([]);

  // Load PDF
  useEffect(() => {
    if (!storageUrl) return;
    setLoading(true);
    fetch(storageUrl)
      .then(r => r.arrayBuffer())
      .then(async buf => {
        const bytes = new Uint8Array(buf);
        setPdfBytes(bytes);
        const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
        setPdfDoc(doc);
        setPageCount(doc.numPages);
        setCurrentPage(1);
        const thumbs: string[] = [];
        for (let i = 1; i <= Math.min(doc.numPages, 20); i++) {
          const page = await doc.getPage(i);
          const vp = page.getViewport({ scale: 0.2 });
          const c = document.createElement("canvas");
          c.width = vp.width; c.height = vp.height;
          await page.render({ canvasContext: c.getContext("2d")!, canvas: c, viewport: vp }).promise;
          thumbs.push(c.toDataURL());
        }
        setPageThumbs(thumbs);
      })
      .catch(() => toast.error("Could not load PDF"))
      .finally(() => setLoading(false));
  }, [storageUrl]);

  // Render page
  const renderPage = useCallback(async () => {
    if (!pdfDoc || !canvasRef.current) return;
    const page = await pdfDoc.getPage(currentPage);
    const vp = page.getViewport({ scale, rotation });
    const canvas = canvasRef.current;
    canvas.width = vp.width;
    canvas.height = vp.height;
    const ctx = canvas.getContext("2d")!;
    await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
    highlights.filter(h => h.page === currentPage).forEach(h => {
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = h.color;
      ctx.fillRect(h.x * scale, h.y * scale, h.w * scale, h.h * scale);
      ctx.restore();
    });
    strokes.filter(s => s.page === currentPage).forEach(s => {
      if (s.points.length < 2) return;
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.lineJoin = "round"; ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(s.points[0].x * scale, s.points[0].y * scale);
      s.points.slice(1).forEach(p => ctx.lineTo(p.x * scale, p.y * scale));
      ctx.stroke();
      ctx.restore();
    });
  }, [pdfDoc, currentPage, scale, rotation, highlights, strokes]);

  useEffect(() => { void renderPage(); }, [renderPage]);

  function getPos(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale };
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    const pos = getPos(e);
    if (activeTool === "draw") {
      setIsDrawing(true);
      currentStroke.current = [pos];
    } else if (activeTool === "highlight") {
      setHlStart(pos);
    } else if (activeTool === "text") {
      const id = crypto.randomUUID();
      setAnnotations(prev => [...prev, {
        id, x: pos.x, y: pos.y, page: currentPage,
        text: "Text", size: textFontSize, bold: textBold, italic: textItalic,
        color: textColor, align: textAlign,
      }]);
      setSelectedId(id);
    }
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (activeTool === "draw" && isDrawing) {
      const pos = getPos(e);
      currentStroke.current.push(pos);
      void renderPage().then(() => {
        const canvas = canvasRef.current; if (!canvas) return;
        const ctx = canvas.getContext("2d")!;
        const pts = currentStroke.current;
        if (pts.length < 2) return;
        ctx.save();
        ctx.strokeStyle = drawColor; ctx.lineWidth = drawWidth;
        ctx.lineJoin = "round"; ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(pts[0].x * scale, pts[0].y * scale);
        pts.slice(1).forEach(p => ctx.lineTo(p.x * scale, p.y * scale));
        ctx.stroke();
        ctx.restore();
      });
    } else if (activeTool === "highlight" && hlStart) {
      const pos = getPos(e);
      setHlRect({ x: Math.min(hlStart.x, pos.x), y: Math.min(hlStart.y, pos.y), w: Math.abs(pos.x - hlStart.x), h: Math.abs(pos.y - hlStart.y) });
    }
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (activeTool === "draw" && isDrawing) {
      setIsDrawing(false);
      if (currentStroke.current.length > 1) {
        setStrokes(prev => [...prev, { id: crypto.randomUUID(), page: currentPage, points: [...currentStroke.current], color: drawColor, width: drawWidth }]);
      }
      currentStroke.current = [];
    } else if (activeTool === "highlight" && hlStart) {
      const pos = getPos(e);
      const rect = { x: Math.min(hlStart.x, pos.x), y: Math.min(hlStart.y, pos.y), w: Math.abs(pos.x - hlStart.x), h: Math.abs(pos.y - hlStart.y) };
      if (rect.w > 5 && rect.h > 5) {
        setHighlights(prev => [...prev, { id: crypto.randomUUID(), page: currentPage, ...rect, color: hlColor }]);
      }
      setHlStart(null); setHlRect(null);
    }
  }

  async function downloadModified() {
    if (!pdfBytes) return;
    try {
      const lib = await PDFDocument.load(pdfBytes);
      const pages = lib.getPages();
      const font = await lib.embedFont(StandardFonts.Helvetica);
      annotations.forEach(ann => {
        const pg = pages[ann.page - 1]; if (!pg) return;
        const { height } = pg.getSize();
        const hex = ann.color.replace("#", "");
        const r = parseInt(hex.slice(0, 2), 16) / 255;
        const g = parseInt(hex.slice(2, 4), 16) / 255;
        const b = parseInt(hex.slice(4, 6), 16) / 255;
        pg.drawText(ann.text, { x: ann.x, y: height - ann.y - ann.size, font, size: ann.size, color: rgb(r, g, b) });
      });
      const modified = await lib.save();
      const blob = new Blob([modified as BlobPart], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "modified.pdf";
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      toast.success("PDF downloaded");
    } catch {
      toast.error("Could not export PDF");
    }
  }

  const TOOLS = [
    { id: "select" as Tool, icon: <MousePointer className="h-4 w-4" />, label: "Select" },
    { id: "pan" as Tool, icon: <Hand className="h-4 w-4" />, label: "Pan" },
    { id: "text" as Tool, icon: <Type className="h-4 w-4" />, label: "Add Text" },
    { id: "draw" as Tool, icon: <Pen className="h-4 w-4" />, label: "Draw" },
    { id: "highlight" as Tool, icon: <Highlighter className="h-4 w-4" />, label: "Highlight" },
    { id: "shape" as Tool, icon: <Square className="h-4 w-4" />, label: "Shape" },
    { id: "image" as Tool, icon: <Image className="h-4 w-4" />, label: "Insert Image" },
  ];

  if (!storageUrl) return (
    <div className="flex h-full items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-400 text-sm">
      No PDF loaded.
    </div>
  );

  return (
    <div className="flex h-full bg-gray-100 dark:bg-gray-900 overflow-hidden">
      {/* ═══ LEFT SIDEBAR ═══ */}
      <aside className="w-56 shrink-0 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700 flex flex-col overflow-hidden">
        <div className="flex border-b border-gray-200 dark:border-gray-700 shrink-0">
          {[
            { id: "tools" as SidePanel, icon: <Settings className="h-3.5 w-3.5" />, label: "Tools" },
            { id: "pages" as SidePanel, icon: <Layers className="h-3.5 w-3.5" />, label: "Pages" },
            { id: "search" as SidePanel, icon: <Search className="h-3.5 w-3.5" />, label: "Search" },
          ].map(t => (
            <button key={t.id} onClick={() => setSidePanel(t.id)}
              className={cn("flex-1 py-2 flex flex-col items-center gap-0.5 text-[10px] font-medium transition-colors",
                sidePanel === t.id ? "text-blue-600 border-b-2 border-blue-600" : "text-gray-500 hover:text-gray-700 dark:hover:text-gray-300")}>
              {t.icon}{t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto">
          {sidePanel === "tools" && (
            <div className="p-3 space-y-4">
              <div>
                <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-2">Editing Tools</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {TOOLS.map(t => (
                    <button key={t.id} onClick={() => setActiveTool(t.id)}
                      className={cn("flex flex-col items-center gap-1 p-2 rounded-lg text-[10px] font-medium transition-all border",
                        activeTool === t.id
                          ? "bg-blue-50 dark:bg-blue-900/40 border-blue-300 dark:border-blue-600 text-blue-700 dark:text-blue-300"
                          : "border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700")}>
                      {t.icon}{t.label}
                    </button>
                  ))}
                </div>
              </div>

              {activeTool === "text" && (
                <div>
                  <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-2">Format Text</p>
                  <div className="space-y-2">
                    <div className="flex items-center gap-1">
                      <input type="number" value={textFontSize} min={6} max={96}
                        onChange={e => setTextFontSize(Number(e.target.value))}
                        className="w-14 text-xs px-1.5 py-1 border border-gray-200 dark:border-gray-600 rounded bg-white dark:bg-gray-700 outline-none" />
                      <span className="text-xs text-gray-400">pt</span>
                    </div>
                    <div className="flex gap-1 flex-wrap">
                      <button onClick={() => setTextBold(v => !v)}
                        className={cn("p-1.5 rounded border text-xs transition-colors",
                          textBold ? "bg-blue-100 border-blue-300 text-blue-700" : "border-gray-200 dark:border-gray-600 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700")}>
                        <Bold className="h-3.5 w-3.5" />
                      </button>
                      <button onClick={() => setTextItalic(v => !v)}
                        className={cn("p-1.5 rounded border text-xs transition-colors",
                          textItalic ? "bg-blue-100 border-blue-300 text-blue-700" : "border-gray-200 dark:border-gray-600 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700")}>
                        <Italic className="h-3.5 w-3.5" />
                      </button>
                      {(["left", "center", "right"] as const).map(a => (
                        <button key={a} onClick={() => setTextAlign(a)}
                          className={cn("p-1.5 rounded border text-xs transition-colors",
                            textAlign === a ? "bg-blue-100 border-blue-300 text-blue-700" : "border-gray-200 dark:border-gray-600 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700")}>
                          {a === "left" ? <AlignLeft className="h-3.5 w-3.5" /> : a === "center" ? <AlignCenter className="h-3.5 w-3.5" /> : <AlignRight className="h-3.5 w-3.5" />}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-500">Color</span>
                      <input type="color" value={textColor} onChange={e => setTextColor(e.target.value)}
                        className="h-6 w-10 cursor-pointer rounded border-0" />
                    </div>
                  </div>
                </div>
              )}

              {activeTool === "draw" && (
                <div>
                  <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-2">Draw Options</p>
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-500">Color</span>
                      <input type="color" value={drawColor} onChange={e => setDrawColor(e.target.value)}
                        className="h-6 w-10 cursor-pointer rounded border-0" />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-500">Width</span>
                      <input type="range" min={1} max={20} value={drawWidth} onChange={e => setDrawWidth(Number(e.target.value))}
                        className="flex-1 h-1.5" />
                      <span className="text-xs text-gray-400 w-4">{drawWidth}</span>
                    </div>
                  </div>
                </div>
              )}

              {activeTool === "highlight" && (
                <div>
                  <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-2">Highlight Color</p>
                  <div className="flex flex-wrap gap-1.5">
                    {["#fef08a", "#86efac", "#93c5fd", "#f9a8d4", "#fca5a5", "#c4b5fd"].map(c => (
                      <button key={c} onClick={() => setHlColor(c)}
                        className={cn("h-6 w-6 rounded-full border-2 transition-all", hlColor === c ? "border-blue-500 scale-110" : "border-transparent hover:scale-105")}
                        style={{ background: c }} />
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-2">Document</p>
                <div className="space-y-1">
                  {[
                    { icon: <Download className="h-3.5 w-3.5" />, label: "Download PDF", action: downloadModified },
                    { icon: <ScanText className="h-3.5 w-3.5" />, label: "OCR Text", action: () => toast.info("OCR coming soon") },
                    { icon: <FileText className="h-3.5 w-3.5" />, label: "Extract Text", action: () => toast.info("Extract coming soon") },
                    { icon: <Scissors className="h-3.5 w-3.5" />, label: "Split Pages", action: () => toast.info("Split coming soon") },
                    { icon: <Copy className="h-3.5 w-3.5" />, label: "Duplicate Page", action: () => toast.info("Duplicate coming soon") },
                  ].map(item => (
                    <button key={item.label} onClick={item.action}
                      className="w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 transition-colors">
                      <span className="text-blue-500">{item.icon}</span>{item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {sidePanel === "pages" && (
            <div className="p-2 space-y-2">
              {pageThumbs.map((thumb, i) => (
                <button key={i} onClick={() => setCurrentPage(i + 1)}
                  className={cn("w-full rounded-lg overflow-hidden border-2 transition-all",
                    currentPage === i + 1 ? "border-blue-500" : "border-transparent hover:border-gray-300")}>
                  <img src={thumb} alt={`Page ${i + 1}`} className="w-full" />
                  <div className={cn("text-[10px] py-1 text-center", currentPage === i + 1 ? "text-blue-600 font-bold" : "text-gray-500")}>
                    {i + 1}
                  </div>
                </button>
              ))}
            </div>
          )}

          {sidePanel === "search" && (
            <div className="p-3">
              <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-2">Find in Document</p>
              <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search text…"
                className="w-full text-xs px-2.5 py-2 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none focus:border-blue-400"
                onKeyDown={e => { if (e.key === "Enter") toast.info("Search coming soon"); }} />
              <button onClick={() => toast.info("Search coming soon")}
                className="w-full mt-2 py-2 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors">
                Search
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* ═══ MAIN AREA ═══ */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 shrink-0">
          <div className="flex items-center gap-1">
            <button onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1}
              className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40 transition-colors">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-1 text-xs">
              <input type="number" min={1} max={pageCount} value={currentPage}
                onChange={e => setCurrentPage(Math.max(1, Math.min(pageCount, Number(e.target.value))))}
                className="w-10 text-center border border-gray-200 dark:border-gray-600 rounded px-1 py-0.5 bg-white dark:bg-gray-700 outline-none" />
              <span className="text-gray-400">/ {pageCount}</span>
            </div>
            <button onClick={() => setCurrentPage(p => Math.min(pageCount, p + 1))} disabled={currentPage === pageCount}
              className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40 transition-colors">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="w-px h-5 bg-gray-200 dark:bg-gray-600" />

          <div className="flex items-center gap-1">
            <button onClick={() => setScale(s => Math.max(0.3, s - 0.1))}
              className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
              <ZoomOut className="h-4 w-4" />
            </button>
            <span className="text-xs w-12 text-center">{Math.round(scale * 100)}%</span>
            <button onClick={() => setScale(s => Math.min(4, s + 0.1))}
              className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
              <ZoomIn className="h-4 w-4" />
            </button>
          </div>

          <div className="w-px h-5 bg-gray-200 dark:bg-gray-600" />

          <button onClick={() => setRotation(r => (r + 90) % 360)}
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
            <RotateCw className="h-4 w-4" />
          </button>
          <button onClick={() => setScale(1.0)}
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors" title="Reset zoom">
            <Maximize2 className="h-4 w-4" />
          </button>

          <div className="flex-1" />

          <div className="flex items-center gap-1 text-xs text-gray-400">
            <Hash className="h-3.5 w-3.5" />
            <span>{pageCount} pages</span>
          </div>

          <button onClick={downloadModified}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors">
            <Download className="h-3.5 w-3.5" />
            Download
          </button>
        </div>

        {/* Canvas area */}
        <div className="flex-1 overflow-auto bg-gray-200 dark:bg-gray-900 p-6 flex justify-center"
          style={{ cursor: activeTool === "pan" ? "grab" : activeTool === "draw" ? "crosshair" : activeTool === "highlight" ? "crosshair" : activeTool === "text" ? "text" : "default" }}>
          {loading ? (
            <div className="flex items-center justify-center h-full">
              <div className="text-sm text-gray-400">Loading PDF…</div>
            </div>
          ) : (
            <div className="relative shadow-2xl"
              onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
              <canvas ref={canvasRef} className="block" />

              {hlRect && (
                <div className="absolute pointer-events-none" style={{
                  left: hlRect.x * scale, top: hlRect.y * scale,
                  width: hlRect.w * scale, height: hlRect.h * scale,
                  background: hlColor, opacity: 0.35,
                }} />
              )}

              {annotations.filter(a => a.page === currentPage).map(ann => (
                <div key={ann.id}
                  className={cn("absolute min-w-[40px] min-h-[20px] cursor-move group", selectedId === ann.id ? "outline outline-2 outline-blue-500" : "")}
                  style={{
                    left: ann.x * scale, top: ann.y * scale,
                    fontSize: ann.size * scale,
                    fontWeight: ann.bold ? "bold" : "normal",
                    fontStyle: ann.italic ? "italic" : "normal",
                    color: ann.color,
                    textAlign: ann.align,
                  }}
                  onClick={e => { e.stopPropagation(); setSelectedId(ann.id); }}>
                  <div contentEditable suppressContentEditableWarning
                    onBlur={e => setAnnotations(prev => prev.map(a => a.id === ann.id ? { ...a, text: e.currentTarget.textContent ?? "" } : a))}
                    className="outline-none whitespace-pre min-w-[40px] min-h-[1em]">
                    {ann.text}
                  </div>
                  {selectedId === ann.id && (
                    <button className="absolute -top-5 -right-5 bg-red-500 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                      onClick={e => { e.stopPropagation(); setAnnotations(prev => prev.filter(a => a.id !== ann.id)); setSelectedId(null); }}>
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}

              <div ref={overlayRef} className="absolute inset-0" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
