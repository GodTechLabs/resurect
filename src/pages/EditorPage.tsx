import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useDocument } from "@/hooks/useDocuments";
import { supabase } from "@/lib/supabase";
import { RichTextEditor } from "@/components/RichTextEditor";
import { PdfEditor } from "@/components/PdfEditor";
import { cn } from "@/lib/utils";
import {
  ArrowLeft, FileText, FileArchive, Image, CheckCircle2, Cloud,
  Loader2, Download, Share2,
} from "lucide-react";
import { toast } from "sonner";
import mammoth from "mammoth";

type SaveState = "saved" | "saving" | "unsaved";

export function EditorPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { doc, isLoading, save } = useDocument(id!);
  const [title, setTitle] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [docxContent, setDocxContent] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
  }, [doc]);

  async function loadDocx(path: string) {
    setLoadingFile(true);
    try {
      const { data, error } = await supabase.storage.from("resurect-files").download(path);
      if (error) throw error;
      const arrayBuffer = await data.arrayBuffer();
      const result = await mammoth.convertToHtml({ arrayBuffer });
      setDocxContent(result.value);
    } catch (err) {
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

  if (isLoading || loadingFile) return (
    <div className="flex h-screen items-center justify-center bg-gray-50 dark:bg-gray-900">
      <Loader2 className="h-6 w-6 animate-spin text-blue-500" />
    </div>
  );

  if (!doc) return (
    <div className="flex h-screen items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-500">
      Document not found. <button className="ml-2 text-blue-500 underline" onClick={() => navigate("/")}>Go home</button>
    </div>
  );

  const typeIcon = { text: <FileText className="h-4 w-4 text-blue-500" />, pdf: <FileArchive className="h-4 w-4 text-red-500" />, image: <Image className="h-4 w-4 text-emerald-500" /> };

  return (
    <div className="flex flex-col h-screen bg-white dark:bg-gray-800">
      {/* Top bar */}
      <header className="flex items-center gap-3 px-4 py-2.5 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shrink-0 z-20">
        <button onClick={() => navigate("/")} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 rounded transition-colors">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="shrink-0">{typeIcon[doc.type]}</div>
        <input
          type="text"
          value={title}
          onChange={(e) => handleTitleChange(e.target.value)}
          className="flex-1 bg-transparent text-sm font-medium text-gray-900 dark:text-white placeholder:text-gray-400 outline-none min-w-0"
          placeholder="Untitled document"
        />
        <div className={cn("flex items-center gap-1 text-xs font-medium shrink-0", saveState === "saved" ? "text-emerald-600" : saveState === "saving" ? "text-amber-500" : "text-gray-400")}>
          {saveState === "saving" ? <Cloud className="h-3 w-3 animate-pulse" /> : <CheckCircle2 className="h-3 w-3" />}
          {saveState === "saved" ? "Saved" : saveState === "saving" ? "Saving…" : "Unsaved"}
        </div>
        <div className="flex items-center gap-2 ml-2">
          <button
            onClick={() => {
              if (doc.type === "text") {
                const blob = new Blob([doc.content || ""], { type: "text/html" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url; a.download = `${doc.title || "document"}.html`;
                document.body.append(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 30000);
              }
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors">
            <Download className="h-3.5 w-3.5" />
            Export
          </button>
          <button className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors">
            <Share2 className="h-3.5 w-3.5" />
            Share
          </button>
        </div>
      </header>

      {/* Editor body */}
      <div className="flex-1 overflow-hidden">
        {doc.type === "pdf" ? (
          <PdfEditor storageUrl={pdfUrl} />
        ) : doc.type === "image" ? (
          <ImageDocViewer storagePath={doc.storage_path} />
        ) : (
          <RichTextEditor
            content={docxContent ?? doc.content}
            onChange={handleContentChange}
          />
        )}
      </div>
    </div>
  );
}

function ImageDocViewer({ storagePath }: { storagePath: string | null }) {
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
      <img src={url} alt="Document" className="max-w-4xl w-full shadow-lg rounded" />
    </div>
  );
}
