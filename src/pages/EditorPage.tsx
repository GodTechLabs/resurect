import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useDocument } from "@/hooks/useDocuments";
import { supabase } from "@/lib/supabase";
import { RichTextEditor } from "@/components/RichTextEditor";
import { PdfEditor } from "@/components/PdfEditor";
import { cn } from "@/lib/utils";
import {
  ArrowLeft, FileText, FileArchive, Image, CheckCircle2, Cloud, Loader2,
  Download, Share2, ChevronDown, Sparkles, X, Wand2, Check, Copy,
} from "lucide-react";
import { toast } from "sonner";
import mammoth from "mammoth";
import {
  htmlToText, getStats, getReadability, summarise, getKeywords, findIssues, autoClean,
} from "@/lib/text-tools";
import { finalHtml } from "@/lib/review";
import { useAuth } from "@/hooks/useAuth";
import { useRole, canEdit } from "@/hooks/useRole";
import { textExport, download as saveBlob } from "@/lib/export-formats";
import { ShareDialog } from "@/components/ShareDialog";

type SaveState = "saved" | "saving" | "unsaved";

async function exportAsPdf(source: HTMLElement, title: string) {
  const el = source.cloneNode(true) as HTMLElement;
  el.innerHTML = finalHtml(source.innerHTML);
  const html2pdf = (await import("html2pdf.js")).default;
  await html2pdf().set({
    margin: [15, 15, 15, 15],
    filename: `${title || "document"}.pdf`,
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true },
    jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
  }).from(el).save();
}

export function EditorPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [replacement, setReplacement] = useState<{ html: string; version: number } | null>(null);
  const navigate = useNavigate();
  const { doc, isLoading, save } = useDocument(id!);
  const role = useRole(doc);
  const editable = !!role && canEdit(role);
  const [showShare, setShowShare] = useState(false);
  const pdfDirty = useRef(false);
  const onPdfDirty = useCallback((d: boolean) => { pdfDirty.current = d; }, []);
  const [title, setTitle] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [docxContent, setDocxContent] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showInsights, setShowInsights] = useState(false);
  const [liveHtml, setLiveHtml] = useState<string>("");
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!doc) return;
    setTitle(doc.title);
    setLiveHtml((h) => h || doc.content || "");
    if (doc.storage_path && /\.(docx|doc)$/i.test(doc.storage_path) && !doc.content && !docxContent) {
      void loadDocx(doc.storage_path);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  /**
   * Downloads through the authenticated SDK rather than a signed URL — no expiry,
   * no CORS, and no URL-encoding problems with spaces or brackets in the filename.
   */
  const loadPdf = useCallback(async () => {
    const path = doc?.storage_path;
    if (!path) throw new Error("This document has no file attached.");
    // A saved file keeps its path, and the plain download can return an older cached
    // copy. A unique query string always reaches the current file.
    const { data: { session } } = await supabase.auth.getSession();
    const url = `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/authenticated/resurect-files/${path.split("/").map(encodeURIComponent).join("/")}?v=${Date.now()}`;
    const res = await fetch(url, {
      cache: "no-store",
      headers: { Authorization: `Bearer ${session?.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY },
    });
    if (!res.ok) throw new Error(`Could not download the file (error ${res.status}).`);
    return new Uint8Array(await res.arrayBuffer());
  }, [doc?.storage_path]);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) setShowExport(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  async function loadDocx(path: string) {
    setLoadingFile(true);
    try {
      const { data, error } = await supabase.storage.from("resurect-files").download(path);
      if (error) throw error;
      const result = await mammoth.convertToHtml({ arrayBuffer: await data.arrayBuffer() });
      setDocxContent(result.value);
      setLiveHtml(result.value);
    } catch {
      toast.error("Could not convert this Word file");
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
    }, 900);
  }, [save]);

  const handleContentChange = useCallback((html: string, wordCount: number) => {
    setLiveHtml(html);
    setSaveState("saving");
    save.mutate({ content: html, word_count: wordCount }, {
      onSuccess: () => setSaveState("saved"),
      onError: () => { setSaveState("unsaved"); toast.error("Save failed"); },
    });
  }, [save]);

  /** Writes the flattened PDF back over the original in storage. */
  const savePdfBytes = useCallback(async (bytes: Uint8Array) => {
    if (!doc?.storage_path) throw new Error("No storage path for this document");
    await save.mutateAsync({}); // stops here if someone else saved first
    const { error } = await supabase.storage
      .from("resurect-files")
      .update(doc.storage_path, new Blob([bytes.slice() as unknown as BlobPart], { type: "application/pdf" }), {
        contentType: "application/pdf", cacheControl: "0",
      });
    if (error) throw error;
  }, [doc?.storage_path, save]);

  function exportHtml() {
    const body = finalHtml(liveHtml || doc?.content || "");
    const full = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:Georgia,serif;max-width:800px;margin:3rem auto;padding:0 1rem;line-height:1.7;color:#111}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px 10px}
blockquote{border-left:3px solid #3b82f6;padding-left:1rem;color:#555;font-style:italic}</style>
</head><body>${body}</body></html>`;
    download(full, `${title || "document"}.html`, "text/html");
  }

  async function exportOffice(format: "docx" | "odt" | "rtf") {
    const name = `${title || "document"}.${format}`;
    try {
      saveBlob(await textExport(finalHtml(liveHtml || doc?.content || ""), format, title), name);
      toast.success(`Downloaded ${name}`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  function exportTxt() {
    download(htmlToText(finalHtml(liveHtml || doc?.content || "")), `${title || "document"}.txt`, "text/plain");
  }

  function exportMarkdown() {
    const el = document.createElement("div");
    el.innerHTML = finalHtml(liveHtml || doc?.content || "");
    let md = "";
    el.childNodes.forEach((n) => {
      const e = n as HTMLElement;
      const t = (e.textContent ?? "").trim();
      if (!t) return;
      const tag = e.tagName?.toLowerCase();
      if (tag === "h1") md += `# ${t}\n\n`;
      else if (tag === "h2") md += `## ${t}\n\n`;
      else if (tag === "h3") md += `### ${t}\n\n`;
      else if (tag === "h4") md += `#### ${t}\n\n`;
      else if (tag === "blockquote") md += `> ${t}\n\n`;
      else if (tag === "ul" || tag === "ol") {
        e.querySelectorAll("li").forEach((li, i) => {
          md += `${tag === "ul" ? "-" : `${i + 1}.`} ${li.textContent?.trim()}\n`;
        });
        md += "\n";
      } else if (tag === "hr") md += "---\n\n";
      else md += `${t}\n\n`;
    });
    download(md.trim(), `${title || "document"}.md`, "text/markdown");
  }

  function download(text: string, filename: string, mime: string) {
    const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    toast.success(`Downloaded ${filename}`);
  }

  function applyAutoClean() {
    const { html, fixes } = autoClean(liveHtml);
    if (!fixes) { toast.info("Nothing to clean up — the text is already tidy"); return; }
    setLiveHtml(html);
    setReplacement({ html, version: Date.now() });
    save.mutate({ content: html }, {
      onSuccess: () => { setSaveState("saved"); toast.success(`Fixed ${fixes} issue${fixes > 1 ? "s" : ""}`); },
    });
  }

  if (isLoading || loadingFile || (doc && !role)) {
    return (
      <div className="flex h-screen items-center justify-center bg-gray-50 dark:bg-gray-900">
        <Loader2 className="h-6 w-6 animate-spin text-blue-500" />
      </div>
    );
  }

  if (!doc || !role) {
    return (
      <div className="flex h-screen items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-500 text-sm gap-2">
        Document not found, or you no longer have access.
        <button className="text-blue-500 underline" onClick={() => navigate("/")}>Go home</button>
      </div>
    );
  }

  const typeIcon = {
    text: <FileText className="h-4 w-4 text-blue-500" />,
    pdf: <FileArchive className="h-4 w-4 text-red-500" />,
    image: <Image className="h-4 w-4 text-green-500" />,
  };

  return (
    <div className="flex flex-col h-screen bg-white dark:bg-gray-900">
      <header className="flex items-center gap-3 px-3 py-2 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shrink-0 z-30">
        <button onClick={() => { if (!pdfDirty.current || window.confirm("Leave without saving your changes?")) navigate("/"); }} title="Back to documents"
          className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="shrink-0">{typeIcon[doc.type]}</div>
        <input type="text" value={title} readOnly={!editable} onChange={(e) => handleTitleChange(e.target.value)}
          className="flex-1 bg-transparent text-sm font-medium text-gray-900 dark:text-white placeholder:text-gray-400 outline-none min-w-0 py-1"
          placeholder="Untitled document" />

        <div className={cn("flex items-center gap-1 text-xs font-medium shrink-0",
          saveState === "saved" ? "text-emerald-600 dark:text-emerald-400"
            : saveState === "saving" ? "text-amber-500" : "text-gray-400")}>
          {saveState === "saving" ? <Cloud className="h-3.5 w-3.5 animate-pulse" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">{saveState === "saved" ? "Saved" : saveState === "saving" ? "Saving…" : "Unsaved"}</span>
        </div>

        <div className="flex items-center gap-2 ml-1">
          {doc.type === "text" && (
            <button onClick={() => setShowInsights((v) => !v)}
              className={cn("flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors",
                showInsights
                  ? "bg-purple-600 border-purple-600 text-white"
                  : "text-purple-600 dark:text-purple-400 border-purple-200 dark:border-purple-700 hover:bg-purple-50 dark:hover:bg-purple-900/30")}>
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Insights</span>
            </button>
          )}

          <div className="relative" ref={exportRef}>
            <button onClick={() => setShowExport((v) => !v)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg border border-gray-200 dark:border-gray-700 transition-colors">
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Export</span>
              <ChevronDown className="h-3 w-3" />
            </button>
            {showExport && (
              <div className="absolute right-0 top-9 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl py-1.5 min-w-[180px]">
                {doc.type === "text" ? (
                  [
                    { label: "📄  PDF", fn: async () => { const el = document.querySelector(".ProseMirror") as HTMLElement | null; if (el) await exportAsPdf(el, title); } },
                    { label: "📘  Word (.docx)", fn: () => exportOffice("docx") },
                    { label: "📗  OpenDocument (.odt)", fn: () => exportOffice("odt") },
                    { label: "📙  Rich Text (.rtf)", fn: () => exportOffice("rtf") },
                    { label: "🌐  HTML", fn: exportHtml },
                    { label: "📝  Plain text", fn: exportTxt },
                    { label: "⌨️  Markdown", fn: exportMarkdown },
                  ].map((o) => (
                    <button key={o.label} type="button" onClick={() => { setShowExport(false); void o.fn(); }}
                      className="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                      {o.label}
                    </button>
                  ))
                ) : (
                  <p className="px-4 py-3 text-xs text-gray-400 leading-snug">Use Download in the PDF toolbar — it includes your edits.</p>
                )}
              </div>
            )}
          </div>

          {role === "owner" ? (
            <button onClick={() => setShowShare(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors">
              <Share2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Share</span>
            </button>
          ) : (
            <span className="text-[11px] px-2 py-1 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-500">
              {role === "editor" ? "Can edit" : role === "commenter" ? "Can comment" : "View only"}
            </span>
          )}
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 overflow-hidden">
          {doc.type === "pdf" ? (
            <PdfEditor load={doc.storage_path ? loadPdf : null} fileName={title || "document"} onSaveBytes={editable ? savePdfBytes : undefined} onDirtyChange={onPdfDirty} />
          ) : doc.type === "image" ? (
            <ImageViewer storagePath={doc.storage_path} />
          ) : (
            <RichTextEditor
              content={docxContent ?? doc.content}
              onChange={handleContentChange}
              documentId={doc.id}
              role={role}
              authorName={user?.email?.split("@")[0] ?? "You"}
              replacement={replacement}
              onExportPdf={(el) => void exportAsPdf(el, title)}
            />
          )}
        </div>

        {showShare && <ShareDialog documentId={doc.id} onClose={() => setShowShare(false)} />}

        {showInsights && doc.type === "text" && (
          <InsightsPanel html={finalHtml(liveHtml)} onClose={() => setShowInsights(false)} onAutoClean={editable ? applyAutoClean : undefined} />
        )}
      </div>
    </div>
  );
}

/* ───────────────────────── Insights panel ───────────────────────── */

function InsightsPanel({ html, onClose, onAutoClean }: { html: string; onClose: () => void; onAutoClean?: () => void }) {
  const [tab, setTab] = useState<"overview" | "summary" | "issues">("overview");
  const text = htmlToText(html);
  const stats = getStats(text);
  const read = getReadability(text);
  const issues = findIssues(text);
  const keywords = getKeywords(text);
  const summary = summarise(text);

  const sevColor = { high: "text-red-500 bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800",
    medium: "text-amber-600 bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800",
    low: "text-blue-600 bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800" };

  const scoreColor = read.flesch >= 60 ? "text-emerald-500" : read.flesch >= 40 ? "text-amber-500" : "text-red-500";

  return (
    <aside className="w-80 shrink-0 border-l border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-gray-200 dark:border-gray-700 shrink-0">
        <span className="text-xs font-bold text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-purple-500" /> Document insights
        </span>
        <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="h-4 w-4" /></button>
      </div>

      <div className="flex border-b border-gray-200 dark:border-gray-700 shrink-0">
        {([["overview", "Overview"], ["summary", "Summary"], ["issues", `Issues${issues.length ? ` (${issues.length})` : ""}`]] as const).map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)}
            className={cn("flex-1 py-2 text-[11px] font-medium transition-colors",
              tab === id ? "text-purple-600 border-b-2 border-purple-600" : "text-gray-500 hover:text-gray-700 dark:hover:text-gray-300")}>
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {!text.trim() && <p className="text-xs text-gray-400 text-center py-10">Start writing and this panel fills in.</p>}

        {tab === "overview" && text.trim() && (
          <>
            <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
              <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-2">Readability</p>
              <div className="flex items-baseline gap-2">
                <span className={cn("text-3xl font-black", scoreColor)}>{read.flesch}</span>
                <span className="text-xs text-gray-400">/ 100</span>
              </div>
              <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">{read.label}</p>
              <p className="text-[11px] text-gray-400 mt-1">Reading level: grade {read.grade}</p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {[
                ["Words", stats.words], ["Characters", stats.characters],
                ["Sentences", stats.sentences], ["Paragraphs", stats.paragraphs],
                ["Avg words/sentence", stats.avgWordsPerSentence], ["Longest sentence", `${stats.longestSentence} w`],
                ["Reading time", `${stats.readingMinutes} min`], ["Read aloud", `${stats.speakingMinutes} min`],
              ].map(([label, value]) => (
                <div key={label as string} className="rounded-lg border border-gray-200 dark:border-gray-700 px-2.5 py-2">
                  <p className="text-sm font-bold text-gray-900 dark:text-white">{value}</p>
                  <p className="text-[10px] text-gray-400 leading-tight">{label}</p>
                </div>
              ))}
            </div>

            {keywords.length > 0 && (
              <div>
                <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-2">Key terms</p>
                <div className="flex flex-wrap gap-1.5">
                  {keywords.map((k) => (
                    <span key={k.word} className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300">
                      {k.word} <span className="text-gray-400">×{k.count}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {tab === "summary" && text.trim() && (
          <>
            <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">
              Key sentences ({summary.length})
            </p>
            {summary.length ? (
              <>
                <ul className="space-y-2">
                  {summary.map((s, i) => (
                    <li key={i} className="text-xs leading-relaxed text-gray-700 dark:text-gray-300 border-l-2 border-purple-400 pl-2.5">{s}</li>
                  ))}
                </ul>
                <button onClick={() => { void navigator.clipboard.writeText(summary.join(" ")); toast.success("Summary copied"); }}
                  className="w-full flex items-center justify-center gap-1.5 py-2 text-xs font-medium border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                  <Copy className="h-3.5 w-3.5" /> Copy summary
                </button>
              </>
            ) : <p className="text-xs text-gray-400">Not enough text to summarise yet.</p>}
          </>
        )}

        {tab === "issues" && text.trim() && (
          <>
            {issues.length === 0 ? (
              <div className="text-center py-10">
                <Check className="h-8 w-8 text-emerald-500 mx-auto mb-2" />
                <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Nothing flagged</p>
                <p className="text-xs text-gray-400 mt-1">The writing reads clean.</p>
              </div>
            ) : (
              <>
                {issues.map((it, i) => (
                  <div key={i} className={cn("rounded-lg border px-3 py-2.5", sevColor[it.severity])}>
                    <p className="text-xs font-semibold">{it.message}</p>
                    <p className="text-[11px] opacity-80 mt-0.5 leading-snug">{it.detail}</p>
                  </div>
                ))}
                <button onClick={onAutoClean} disabled={!onAutoClean}
                  className="w-full flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold bg-purple-600 hover:bg-purple-700 text-white rounded-lg transition-colors disabled:opacity-40">
                  <Wand2 className="h-3.5 w-3.5" /> Auto-fix what's safe
                </button>
                <p className="text-[10px] text-gray-400 text-center leading-snug">
                  Fixes doubled words, double spaces and spacing before punctuation. Style notes are left for you to judge.
                </p>
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

function ImageViewer({ storagePath }: { storagePath: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!storagePath) return;
    void supabase.storage.from("resurect-files").createSignedUrl(storagePath, 3600)
      .then(({ data }) => { if (data) setUrl(data.signedUrl); });
  }, [storagePath]);
  if (!url) return <div className="flex h-full items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-blue-500" /></div>;
  return (
    <div className="h-full overflow-auto bg-gray-100 dark:bg-gray-900 p-8 flex justify-center">
      <img src={url} alt="Document" className="max-w-4xl w-full h-fit shadow-xl rounded-lg" />
    </div>
  );
}
