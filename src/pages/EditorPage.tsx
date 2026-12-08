import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useDocument } from "@/hooks/useDocuments";
import { supabase } from "@/lib/supabase";
import { RichTextEditor } from "@/components/RichTextEditor";
import { PdfEditor } from "@/components/PdfEditor";
import { cn } from "@/lib/utils";
import {
  ArrowLeft, FileText, FileArchive, Image, CheckCircle2, Cloud,
  Loader2, Download, Share2, ChevronDown, Sparkles, Languages,
} from "lucide-react";
import { toast } from "sonner";
import mammoth from "mammoth";

type SaveState = "saved" | "saving" | "unsaved";

async function exportAsPdf(el: HTMLElement, title: string) {
  const html2pdf = (await import("html2pdf.js")).default;
  html2pdf().set({
    margin: [15, 15, 15, 15],
    filename: `${title || "document"}.pdf`,
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true },
    jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
  }).from(el).save();
}

export function EditorPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { doc, isLoading, save } = useDocument(id!);
  const [title, setTitle] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [docxContent, setDocxContent] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [showAI, setShowAI] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const aiRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (doc) {
      setTitle(doc.title);
      if (doc.storage_path && /\.(docx|doc)$/i.test(doc.storage_path) && !doc.content && !docxContent) {
        void loadDocx(doc.storage_path);
      }
      if (doc.storage_path && doc.type === "pdf" && !pdfUrl) {
        supabase.storage.from("resurect-files").createSignedUrl(doc.storage_path, 3600).then(({ data }) => {
          if (data) setPdfUrl(data.signedUrl);
        });
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) setShowExport(false);
      if (aiRef.current && !aiRef.current.contains(e.target as Node)) setShowAI(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  async function loadDocx(path: string) {
    setLoadingFile(true);
    try {
      const { data, error } = await supabase.storage.from("resurect-files").download(path);
      if (error) throw error;
      const arrayBuffer = await data.arrayBuffer();
      const result = await mammoth.convertToHtml({ arrayBuffer });
      setDocxContent(result.value);
    } catch {
      toast.error("Could not convert DOCX file");
    } finally {
      setLoadingFile(false);
    }
  }

  const handleTitleChange = useCallback((value: string) => {
    setTitle(value);
    setSaveState("unsaved");
    if (titleTimer.current) clearTimeout(titleTimer.current);
    titleTimer.current = setTimeout(() => {
      save.mutate({ title: value }, {
        onSuccess: () => setSaveState("saved"),
        onError: () => setSaveState("unsaved"),
      });
    }, 1000);
  }, [save]);

  const handleContentChange = useCallback((html: string, wordCount: number) => {
    setSaveState("saving");
    save.mutate({ content: html, word_count: wordCount }, {
      onSuccess: () => setSaveState("saved"),
      onError: () => { setSaveState("unsaved"); toast.error("Save failed"); },
    });
  }, [save]);

  async function handleAiAction(action: string) {
    if (!doc?.content) return;
    setAiLoading(true);
    try {
      // Strip HTML to plain text
      const tmp = document.createElement("div");
      tmp.innerHTML = doc.content;
      const text = tmp.textContent ?? "";

      if (!["summarize", "translate", "rewrite", "grammar", "custom"].includes(action)) return;
      void text; // content ready for AI endpoint

      // Use Supabase Edge Function or a simple fetch to AI
      // For now we'll use a client-side approach with the OpenAI-compatible endpoint
      toast.info("AI processing… (feature coming soon)");
    } catch {
      toast.error("AI request failed");
    } finally {
      setAiLoading(false);
    }
  }

  function exportHtml() {
    const blob = new Blob([doc?.content ?? ""], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${title || "document"}.html`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function exportTxt() {
    const el = document.querySelector(".ProseMirror");
    const text = el?.textContent ?? doc?.content ?? "";
    const blob = new Blob([text], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${title || "document"}.txt`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  if (isLoading || loadingFile) return (
    <div className="flex h-screen items-center justify-center bg-gray-50 dark:bg-gray-900">
      <Loader2 className="h-6 w-6 animate-spin text-blue-500" />
    </div>
  );

  if (!doc) return (
    <div className="flex h-screen items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-500 text-sm">
      Document not found.
      <button className="ml-2 text-blue-500 underline" onClick={() => navigate("/")}>Go home</button>
    </div>
  );

  const typeIcon = {
    text: <FileText className="h-4 w-4 text-blue-500" />,
    pdf: <FileArchive className="h-4 w-4 text-red-500" />,
    image: <Image className="h-4 w-4 text-green-500" />,
  };

  return (
    <div className="flex flex-col h-screen bg-white dark:bg-gray-900">
      {/* ═══ TOP BAR ═══ */}
      <header className="flex items-center gap-3 px-3 py-2 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shrink-0 z-30">
        <button onClick={() => navigate("/")}
          className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">
          <ArrowLeft className="h-4 w-4" />
        </button>

        <div className="shrink-0">{typeIcon[doc.type]}</div>

        <input
          type="text"
          value={title}
          onChange={(e) => handleTitleChange(e.target.value)}
          className="flex-1 bg-transparent text-sm font-medium text-gray-900 dark:text-white placeholder:text-gray-400 outline-none min-w-0 py-1"
          placeholder="Untitled document"
        />

        {/* Save state */}
        <div className={cn(
          "flex items-center gap-1 text-xs font-medium shrink-0 transition-colors",
          saveState === "saved" ? "text-emerald-600 dark:text-emerald-400" :
          saveState === "saving" ? "text-amber-500" : "text-gray-400"
        )}>
          {saveState === "saving" ? <Cloud className="h-3.5 w-3.5 animate-pulse" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">{saveState === "saved" ? "Saved" : saveState === "saving" ? "Saving…" : "Unsaved"}</span>
        </div>

        <div className="flex items-center gap-2 ml-1">
          {/* AI Assistant */}
          {doc.type === "text" && (
            <div className="relative" ref={aiRef}>
              <button onClick={() => setShowAI(v => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/30 rounded-lg transition-colors border border-purple-200 dark:border-purple-700">
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">AI</span>
              </button>
              {showAI && (
                <div className="absolute right-0 top-9 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl p-3 w-64">
                  <p className="text-xs font-bold text-gray-700 dark:text-gray-300 mb-2.5 flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-purple-500" /> AI Writing Assistant
                  </p>
                  <div className="space-y-1.5">
                    {[
                      { label: "✨ Summarize", action: "summarize" },
                      { label: "✏️ Rewrite (cleaner)", action: "rewrite" },
                      { label: "✅ Fix grammar", action: "grammar" },
                    ].map(a => (
                      <button key={a.action} disabled={aiLoading} onClick={() => void handleAiAction(a.action)}
                        className="w-full text-left px-3 py-2 text-xs rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 transition-colors disabled:opacity-50">
                        {a.label}
                      </button>
                    ))}
                    <div className="pt-1.5 border-t border-gray-100 dark:border-gray-700">
                      <div className="flex items-center gap-1.5 mb-1">
                        <Languages className="h-3.5 w-3.5 text-blue-500" />
                        <span className="text-xs text-gray-500">Translate to:</span>
                      </div>
                      <div className="flex gap-1">
                        <input value={aiPrompt} onChange={e => setAiPrompt(e.target.value)} placeholder="Language…"
                          className="flex-1 text-xs px-2 py-1.5 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none focus:border-blue-400" />
                        <button disabled={aiLoading} onClick={() => void handleAiAction("translate")}
                          className="px-2.5 py-1.5 text-xs bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                          Go
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Export */}
          <div className="relative" ref={exportRef}>
            <button onClick={() => setShowExport(v => !v)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors border border-gray-200 dark:border-gray-700">
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Export</span>
              <ChevronDown className="h-3 w-3" />
            </button>
            {showExport && (
              <div className="absolute right-0 top-9 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl py-1.5 min-w-[170px]">
                {doc.type === "text" && (
                  <>
                    <button type="button" onClick={async () => {
                      setShowExport(false);
                      const el = document.querySelector(".ProseMirror") as HTMLElement | null;
                      if (el) await exportAsPdf(el, title);
                    }} className="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center gap-2.5 transition-colors">
                      📄 Export as PDF
                    </button>
                    <button type="button" onClick={() => { setShowExport(false); exportHtml(); }}
                      className="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center gap-2.5 transition-colors">
                      🌐 Export as HTML
                    </button>
                    <button type="button" onClick={() => { setShowExport(false); exportTxt(); }}
                      className="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center gap-2.5 transition-colors">
                      📝 Export as TXT
                    </button>
                  </>
                )}
                {doc.type === "pdf" && (
                  <p className="px-4 py-3 text-xs text-gray-400">Use the PDF toolbar to export.</p>
                )}
              </div>
            )}
          </div>

          {/* Share */}
          <button className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors">
            <Share2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Share</span>
          </button>
        </div>
      </header>

      {/* ═══ EDITOR BODY ═══ */}
      <div className="flex-1 overflow-hidden">
        {doc.type === "pdf" ? (
          <PdfEditor storageUrl={pdfUrl} />
        ) : doc.type === "image" ? (
          <ImageViewer storagePath={doc.storage_path} />
        ) : (
          <RichTextEditor
            content={docxContent ?? doc.content}
            onChange={handleContentChange}
            onExportPdf={(el) => void exportAsPdf(el, title)}
          />
        )}
      </div>
    </div>
  );
}

function ImageViewer({ storagePath }: { storagePath: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!storagePath) return;
    supabase.storage.from("resurect-files").createSignedUrl(storagePath, 3600).then(({ data }) => {
      if (data) setUrl(data.signedUrl);
    });
  }, [storagePath]);
  if (!url) return <div className="flex h-full items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-blue-500" /></div>;
  return (
    <div className="flex-1 overflow-auto bg-gray-100 dark:bg-gray-900 p-8 flex justify-center">
      <img src={url} alt="Document" className="max-w-4xl w-full shadow-xl rounded-lg" />
    </div>
  );
}
