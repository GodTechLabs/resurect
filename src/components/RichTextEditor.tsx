import { useCallback, useEffect, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { Underline } from "@tiptap/extension-underline";
import { TextAlign } from "@tiptap/extension-text-align";
import { Highlight } from "@tiptap/extension-highlight";
import { Color } from "@tiptap/extension-color";
import { TextStyle } from "@tiptap/extension-text-style";
import { FontFamily } from "@tiptap/extension-font-family";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { Image } from "@tiptap/extension-image";
import { Link } from "@tiptap/extension-link";
import { Placeholder } from "@tiptap/extension-placeholder";
import { CharacterCount } from "@tiptap/extension-character-count";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import { TaskList } from "@tiptap/extension-task-list";
import { TaskItem } from "@tiptap/extension-task-item";
import { cn } from "@/lib/utils";
import {
  Bold, Italic, Underline as UIcon, List, ListOrdered, Quote, Code, Minus,
  Undo2, Redo2, AlignLeft, AlignCenter, AlignRight, AlignJustify,
  Table as TableIcon, Image as ImageIcon, Link as LinkIcon, Strikethrough,
  Highlighter, Subscript as SubIcon, Superscript as SupIcon, CheckSquare,
  Indent, Outdent, RemoveFormatting, Search, X, ChevronDown, Printer,
  ZoomIn, ZoomOut, Paintbrush2, CaseSensitive, FileStack, Mic, MicOff,
  ListTree, SeparatorHorizontal, Pilcrow, Settings2, MessageSquarePlus, PanelRight, PenLine,
} from "lucide-react";
import {
  PAGE_SIZES, MARGIN_PRESETS, DEFAULT_SETUP, pageBox, readOutline, buildTocHtml,
  changeCase, speechSupported, startDictation, DICTATION_LANGS,
  type PageSetup, type OutlineItem, type CaseMode,
} from "@/lib/doc-tools";
import { toast } from "sonner";
import { CommentMark, InsertionMark, DeletionMark, TrackChanges, finalHtml, removeCommentMark } from "@/lib/review";
import { ReviewPanel, type Draft } from "@/components/ReviewPanel";
import { canEdit, canComment, type Role } from "@/hooks/useRole";

interface Props {
  content: string;
  onChange?: (html: string, wordCount: number) => void;
  onExportPdf?: (editorEl: HTMLElement) => void;
  role: Role;
  documentId: string;
  authorName: string;
  /** Bump the version to push rewritten HTML into the open editor. */
  replacement?: { html: string; version: number } | null;
}

const FONTS = [
  { label: "Default", value: "" },
  { label: "Arial", value: "Arial, sans-serif" },
  { label: "Calibri", value: "Calibri, sans-serif" },
  { label: "Cambria", value: "Cambria, serif" },
  { label: "Courier New", value: "'Courier New', monospace" },
  { label: "Garamond", value: "Garamond, serif" },
  { label: "Georgia", value: "Georgia, serif" },
  { label: "Impact", value: "Impact, sans-serif" },
  { label: "Palatino", value: "'Palatino Linotype', serif" },
  { label: "Times New Roman", value: "'Times New Roman', serif" },
  { label: "Trebuchet MS", value: "'Trebuchet MS', sans-serif" },
  { label: "Verdana", value: "Verdana, sans-serif" },
];

const SIZES = ["8","9","10","11","12","14","16","18","20","22","24","28","32","36","48","60","72","96"];

const HIGHLIGHTS = ["#fef08a","#fed7aa","#fca5a5","#f9a8d4","#d8b4fe","#93c5fd","#86efac","#67e8f9","#ffffff"];

const LINE_SPACINGS = [
  { label: "Single", value: "1" },
  { label: "1.15", value: "1.15" },
  { label: "1.5", value: "1.5" },
  { label: "Double", value: "2" },
  { label: "2.5", value: "2.5" },
  { label: "Triple", value: "3" },
];

const STYLES = [
  { label: "Normal text", fn: (ed: ReturnType<typeof useEditor>) => ed?.chain().focus().setParagraph().run() },
  { label: "Title", fn: (ed: ReturnType<typeof useEditor>) => ed?.chain().focus().toggleHeading({ level: 1 }).run(), cls: "text-2xl font-extrabold" },
  { label: "Subtitle", fn: (ed: ReturnType<typeof useEditor>) => ed?.chain().focus().toggleHeading({ level: 2 }).run(), cls: "text-lg text-gray-500" },
  { label: "Heading 1", fn: (ed: ReturnType<typeof useEditor>) => ed?.chain().focus().toggleHeading({ level: 1 }).run(), cls: "text-xl font-bold" },
  { label: "Heading 2", fn: (ed: ReturnType<typeof useEditor>) => ed?.chain().focus().toggleHeading({ level: 2 }).run(), cls: "text-lg font-bold" },
  { label: "Heading 3", fn: (ed: ReturnType<typeof useEditor>) => ed?.chain().focus().toggleHeading({ level: 3 }).run(), cls: "text-base font-semibold" },
  { label: "Heading 4", fn: (ed: ReturnType<typeof useEditor>) => ed?.chain().focus().toggleHeading({ level: 4 }).run(), cls: "text-sm font-semibold" },
  { label: "Blockquote", fn: (ed: ReturnType<typeof useEditor>) => ed?.chain().focus().toggleBlockquote().run(), cls: "italic text-gray-500 border-l-2 border-gray-300 pl-2" },
  { label: "Code block", fn: (ed: ReturnType<typeof useEditor>) => ed?.chain().focus().toggleCodeBlock().run(), cls: "font-mono text-xs bg-gray-100 px-1 rounded" },
];

function TB({ onClick, active, title, children, disabled, cls }: {
  onClick?: (e: React.MouseEvent) => void; active?: boolean; title: string;
  children: React.ReactNode; disabled?: boolean; cls?: string;
}) {
  return (
    <button type="button" title={title} onClick={onClick} disabled={disabled}
      className={cn(
        "h-7 min-w-[28px] px-1 rounded flex items-center justify-center transition-colors text-[13px] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30",
        active && "bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300",
        cls,
      )}>
      {children}
    </button>
  );
}
function Div() { return <div className="w-px h-5 bg-gray-200 dark:bg-gray-700 mx-0.5 shrink-0" />; }

export function RichTextEditor({ content, onChange, onExportPdf, role, documentId, authorName, replacement }: Props) {
  const editable = canEdit(role);
  const [suggesting, setSuggesting] = useState(false);
  const suggestingRef = useRef(false);
  suggestingRef.current = suggesting;
  const authorRef = useRef(authorName);
  authorRef.current = authorName;
  const [showReview, setShowReview] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const [font, setFontState] = useState("");
  const [size, setSizeState] = useState("12");
  const [zoom, setZoom] = useState(100);
  const [lineSpacing, setLineSpacing] = useState("1.5");
  const [copiedMark, setCopiedMark] = useState<Record<string, unknown> | null>(null);
  const [showFind, setShowFind] = useState(false);
  const [findVal, setFindVal] = useState("");
  const [replaceVal, setReplaceVal] = useState("");
  const [pageColor, setPageColor] = useState("#ffffff");
  const [wordWrap, setWordWrap] = useState(true);
  const [setup, setSetup] = useState<PageSetup>(DEFAULT_SETUP);
  const [header, setHeader] = useState("");
  const [footer, setFooter] = useState("");
  const [showHF, setShowHF] = useState(false);
  const [showMarks, setShowMarks] = useState(false);
  const [showOutline, setShowOutline] = useState(false);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [dictating, setDictating] = useState(false);
  const [dictLang, setDictLang] = useState("en-US");
  const stopDictation = useRef<(() => void) | null>(null);
  // dropdown open states
  const [openDrop, setOpenDrop] = useState<
    "style" | "font" | "size" | "line" | "zoom" | "highlight" | "page" | "case" | "setup" | "insert" | "dict" | null
  >(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3, 4] } }),
      Underline,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Highlight.configure({ multicolor: true }),
      TextStyle,
      Color,
      FontFamily,
      Subscript,
      Superscript,
      TaskList,
      TaskItem.configure({ nested: true }),
      Table.configure({ resizable: true }),
      TableRow,
      TableCell,
      TableHeader,
      Image.configure({ inline: false, allowBase64: true }),
      Link.configure({ openOnClick: false, autolink: true }),
      Placeholder.configure({ placeholder: "Start writing…" }),
      CharacterCount,
      CommentMark,
      InsertionMark,
      DeletionMark,
      TrackChanges.configure({ isOn: () => suggestingRef.current, author: () => authorRef.current }),
    ],
    content,
    editable,
    shouldRerenderOnTransaction: true,
    onUpdate({ editor: ed }) {
      if (!editable) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        const words = (ed.storage.characterCount?.words?.() as number | undefined) ?? 0;
        onChange?.(ed.getHTML(), words);
      }, 700);
    },
    onSelectionUpdate({ editor: ed }) {
      const attrs = ed.getAttributes("textStyle");
      setFontState(attrs.fontFamily ?? "");
      const m = /font-size:\s*([\d.]+)/.exec(attrs.fontSize ?? "");
      if (m) setSizeState(m[1]);
    },
  });

  useEffect(() => {
    if (editor && content && editor.isEmpty) editor.commands.setContent(content);
  }, [editor, content]);

  useEffect(() => {
    const el = editorRef.current?.querySelector(".ProseMirror") as HTMLElement | null;
    if (el) el.style.lineHeight = lineSpacing;
  }, [lineSpacing]);

  function drop(id: typeof openDrop) { setOpenDrop(v => v === id ? null : id); }
  function closeAll() { setOpenDrop(null); }

  function setFont(v: string) {
    setFontState(v); closeAll();
    if (v) editor?.chain().focus().setFontFamily(v).run();
    else editor?.chain().focus().unsetFontFamily().run();
  }

  function setSize(v: string) {
    setSizeState(v); closeAll();
    editor?.chain().focus().setMark("textStyle", { fontSize: `${v}pt` }).run();
  }

  function bumpSize(d: number) {
    const idx = SIZES.indexOf(size);
    const nxt = SIZES[Math.max(0, Math.min(SIZES.length - 1, idx + d))];
    if (nxt) setSize(nxt);
  }

  function getStyleLabel() {
    if (!editor) return "Normal text";
    if (editor.isActive("heading", { level: 1 })) return "Heading 1";
    if (editor.isActive("heading", { level: 2 })) return "Heading 2";
    if (editor.isActive("heading", { level: 3 })) return "Heading 3";
    if (editor.isActive("heading", { level: 4 })) return "Heading 4";
    if (editor.isActive("blockquote")) return "Blockquote";
    if (editor.isActive("codeBlock")) return "Code block";
    return "Normal text";
  }

  function paintFormat() {
    if (!editor) return;
    if (copiedMark) {
      const { bold, italic, underline, strike, color, fontFamily } = copiedMark as Record<string, string | boolean>;
      const ch = editor.chain().focus();
      if (bold) ch.setBold(); else ch.unsetBold();
      if (italic) ch.setItalic(); else ch.unsetItalic();
      if (underline) ch.setUnderline(); else ch.unsetUnderline();
      if (strike) ch.setStrike(); else ch.unsetStrike();
      if (color) ch.setColor(color as string);
      if (fontFamily) ch.setFontFamily(fontFamily as string);
      ch.run();
      setCopiedMark(null);
    } else {
      setCopiedMark({
        bold: editor.isActive("bold"),
        italic: editor.isActive("italic"),
        underline: editor.isActive("underline"),
        strike: editor.isActive("strike"),
        color: editor.getAttributes("textStyle").color,
        fontFamily: editor.getAttributes("textStyle").fontFamily,
      });
    }
  }

  const addImage = useCallback(() => {
    const url = window.prompt("Image URL or base64:");
    if (url) editor?.chain().focus().setImage({ src: url }).run();
  }, [editor]);

  const addLink = useCallback(() => {
    const url = window.prompt("URL:");
    if (url) editor?.chain().focus().setLink({ href: url }).run();
  }, [editor]);

  const addTable = useCallback(() => {
    editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
  }, [editor]);

  function doPrint() {
    const el = editorRef.current?.querySelector(".ProseMirror") as HTMLElement | null;
    if (!el) return;
    const w = window.open("", "_blank");
    if (!w) return;
    const box = pageBox(setup);
    const sizeName = setup.size === "a4" ? "A4" : setup.size === "legal" ? "legal" : setup.size === "a5" ? "A5" : "letter";
    const mm = (px: number) => `${(px / 96 * 25.4).toFixed(1)}mm`;
    const runner = (content: string, pos: "top" | "bottom") =>
      content
        ? `<div style="position:fixed;${pos}:6mm;left:0;right:0;font-size:9pt;color:#555;display:flex;justify-content:space-between">
             <span>${content.replace(/\{page\}/g, "")}</span></div>`
        : "";
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${sizeName} ${setup.orientation}; margin: ${mm(box.margin.top)} ${mm(box.margin.right)} ${mm(box.margin.bottom)} ${mm(box.margin.left)}; }
body{font-family:Georgia,serif;font-size:12pt;line-height:${lineSpacing};color:#000;margin:0}
h1{font-size:2em;margin:.6em 0 .3em}h2{font-size:1.5em;margin:.6em 0 .3em}h3{font-size:1.25em}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 8px}
blockquote{border-left:3px solid #ccc;padding-left:1em;color:#555;font-style:italic}
pre{background:#f5f5f5;padding:.5em;border-radius:4px;white-space:pre-wrap}
img{max-width:100%}[data-page-break]{page-break-after:always;height:0;margin:0}
</style></head><body>${runner(header, "top")}${runner(footer, "bottom")}${finalHtml(el.innerHTML)}</body></html>`);
    w.document.close();
    w.focus();
    w.print();
    w.close();
  }

  useEffect(() => {
    if (editor && replacement) editor.chain().setMeta("trackSkip", true).setContent(replacement.html).run();
  }, [editor, replacement]);

  function addComment() {
    if (!editor) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) { toast.info("Select the text you want to comment on"); return; }
    if (draft) { toast.info("Finish the open comment first"); return; }
    const anchorId = crypto.randomUUID();
    const quoted = editor.state.doc.textBetween(from, to, " ").slice(0, 300);
    editor.chain().setMeta("trackSkip", true).setMark("comment", { id: anchorId }).run();
    setDraft({ anchorId, quoted });
    setShowReview(true);
  }

  /* ── outline ── */
  const refreshOutline = useCallback(() => {
    setOutline(readOutline(editorRef.current?.querySelector(".ProseMirror") as HTMLElement | null));
  }, []);

  useEffect(() => {
    if (!showOutline) return;
    refreshOutline();
    const t = setInterval(refreshOutline, 1500);
    return () => clearInterval(t);
  }, [showOutline, refreshOutline]);

  function jumpTo(item: OutlineItem) {
    const root = editorRef.current?.querySelector(".ProseMirror");
    const el = root?.querySelector(`[data-outline-id="${item.id}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  /* ── insert ── */
  function insertToc() {
    const items = readOutline(editorRef.current?.querySelector(".ProseMirror") as HTMLElement | null);
    if (!items.length) { toast.info("Add some headings first — the contents list is built from them."); return; }
    editor?.chain().focus().insertContent(buildTocHtml(items)).run();
    toast.success(`Inserted ${items.length} entries`);
  }

  function insertPageBreak() {
    editor?.chain().focus()
      .insertContent('<p style="page-break-after:always" data-page-break="1">&nbsp;</p>')
      .run();
  }

  /* ── change case ── */
  function applyCase(mode: CaseMode) {
    closeAll();
    if (!editor) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) { toast.info("Select some text first"); return; }
    const text = editor.state.doc.textBetween(from, to, " ");
    editor.chain().focus().insertContentAt({ from, to }, changeCase(text, mode)).run();
  }

  /* ── dictation ── */
  function toggleDictation() {
    closeAll();
    if (dictating) {
      stopDictation.current?.();
      stopDictation.current = null;
      setDictating(false);
      return;
    }
    if (!speechSupported()) {
      toast.error("Dictation needs Chrome, Edge or Safari.");
      return;
    }
    const stop = startDictation(
      dictLang,
      (text) => editor?.chain().focus().insertContent(`${text} `).run(),
      (msg) => { toast.error(msg); setDictating(false); stopDictation.current = null; },
      () => { setDictating(false); stopDictation.current = null; }
    );
    if (!stop) { toast.error("Could not start dictation."); return; }
    stopDictation.current = stop;
    setDictating(true);
    toast.success("Listening — speak and it types for you.");
  }

  useEffect(() => () => stopDictation.current?.(), []);

  function doFind(dir: "next" | "prev" = "next") {
    if (!findVal) return;
    (window as typeof window & { find?: (s: string, cs?: boolean, rev?: boolean) => boolean }).find?.(findVal, false, dir === "prev");
  }

  function doReplaceAll() {
    if (!findVal || !editor) return;
    if (suggesting) { toast.info("Replace all is not recorded as suggestions. Switch to Editing first."); return; }
    const html = editor.getHTML();
    const regex = new RegExp(findVal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    const newHtml = html.replace(regex, replaceVal);
    editor.commands.setContent(newHtml);
    const words = (editor.storage.characterCount?.words?.() as number | undefined) ?? 0;
    onChange?.(newHtml, words);
  }

  if (!editable) {
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center gap-2 px-3 py-1.5 border-b border-gray-200 dark:border-gray-700 text-xs text-gray-500">
          {canComment(role) && (
            <button onClick={addComment} className="flex items-center gap-1 px-2 py-1 rounded border border-gray-200 dark:border-gray-600">
              <MessageSquarePlus className="h-3.5 w-3.5" /> Comment
            </button>
          )}
          <button onClick={() => setShowReview(v => !v)} className="flex items-center gap-1 px-2 py-1 rounded border border-gray-200 dark:border-gray-600">
            <PanelRight className="h-3.5 w-3.5" /> Comments
          </button>
        </div>
        <div className="flex-1 flex overflow-hidden">
          <div ref={editorRef} className="flex-1 overflow-auto bg-gray-100 dark:bg-gray-950 py-8 px-4">
            <div className="mx-auto max-w-[816px] min-h-full bg-white text-gray-900 shadow-lg px-6 sm:px-24 py-16">
              <EditorContent editor={editor} />
            </div>
          </div>
          {showReview && editor && (
            <ReviewPanel editor={editor} documentId={documentId} role={role} draft={draft}
              onDraftDone={() => setDraft(null)}
              onClose={() => { if (draft) removeCommentMark(editor, draft.anchorId); setDraft(null); setShowReview(false); }} />
          )}
        </div>
      </div>
    );
  }

  const fontLabel = FONTS.find(f => f.value === font)?.label ?? "Default";

  return (
    <div className="flex flex-col h-full bg-white dark:bg-gray-900 select-none">

      {/* ═══ TOOLBAR ROW 1 ═══ */}
      <div className="flex flex-wrap items-center gap-0.5 px-2 py-1.5 border-b border-gray-200 dark:border-gray-700 bg-[#f8f9fa] dark:bg-gray-800 sticky top-0 z-20"
        onMouseDown={e => { if ((e.target as HTMLElement).tagName !== "INPUT") e.preventDefault(); }}
        onClick={closeAll}>

        {/* History + utilities */}
        <TB title="Undo (Ctrl+Z)" disabled={!editor?.can().undo()} onClick={e => { e.stopPropagation(); editor?.chain().focus().undo().run(); }}><Undo2 className="h-3.5 w-3.5" /></TB>
        <TB title="Redo (Ctrl+Y)" disabled={!editor?.can().redo()} onClick={e => { e.stopPropagation(); editor?.chain().focus().redo().run(); }}><Redo2 className="h-3.5 w-3.5" /></TB>
        <TB title="Print" onClick={e => { e.stopPropagation(); doPrint(); }}><Printer className="h-3.5 w-3.5" /></TB>
        <TB title={copiedMark ? "Paste format" : "Copy format"} active={!!copiedMark} onClick={e => { e.stopPropagation(); paintFormat(); }} cls="text-amber-600"><Paintbrush2 className="h-3.5 w-3.5" /></TB>
        <Div />

        {/* Paragraph styles */}
        <div className="relative" onClick={e => e.stopPropagation()}>
          <button type="button" onClick={() => drop("style")}
            className="h-7 px-2 flex items-center gap-1 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded min-w-[115px]">
            <span className="truncate flex-1 text-left">{getStyleLabel()}</span>
            <ChevronDown className="h-3 w-3 shrink-0" />
          </button>
          {openDrop === "style" && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl py-1.5 min-w-[190px]">
              {STYLES.map(s => (
                <button key={s.label} type="button" onClick={() => { s.fn(editor); closeAll(); }}
                  className={cn("w-full text-left px-4 py-2 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors", s.cls)}>
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <Div />

        {/* Font family */}
        <div className="relative" onClick={e => e.stopPropagation()}>
          <button type="button" onClick={() => drop("font")}
            className="h-7 px-2 flex items-center gap-1 text-xs border border-gray-200 dark:border-gray-600 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 min-w-[108px]"
            style={{ fontFamily: font || undefined }}>
            <span className="truncate flex-1 text-left">{fontLabel}</span>
            <ChevronDown className="h-3 w-3 shrink-0" />
          </button>
          {openDrop === "font" && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl py-1.5 min-w-[190px] max-h-64 overflow-y-auto">
              {FONTS.map(f => (
                <button key={f.value} type="button" onClick={() => setFont(f.value)}
                  className={cn("w-full text-left px-4 py-2 text-sm hover:bg-gray-100 dark:hover:bg-gray-700", f.value === font && "text-blue-600 font-semibold")}
                  style={{ fontFamily: f.value || undefined }}>
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Font size -/+/dropdown */}
        <div className="flex items-center" onClick={e => e.stopPropagation()}>
          <TB title="Smaller" onClick={() => bumpSize(-1)}>−</TB>
          <div className="relative">
            <button type="button" onClick={() => drop("size")}
              className="h-7 px-1.5 flex items-center gap-0.5 text-xs border border-gray-200 dark:border-gray-600 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 w-[46px]">
              <span className="flex-1 text-center">{size}</span>
              <ChevronDown className="h-3 w-3 shrink-0" />
            </button>
            {openDrop === "size" && (
              <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl py-1 max-h-48 overflow-y-auto min-w-[64px]">
                {SIZES.map(s => (
                  <button key={s} type="button" onClick={() => setSize(s)}
                    className={cn("w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100 dark:hover:bg-gray-700", s === size && "text-blue-600 font-semibold")}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
          <TB title="Larger" onClick={() => bumpSize(1)}>+</TB>
        </div>
        <Div />

        {/* Text color */}
        <label title="Text color" className="relative h-7 w-7 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer">
          <div className="flex flex-col items-center gap-0.5">
            <span className="text-xs font-bold" style={{ color: editor?.getAttributes("textStyle").color ?? "currentColor" }}>A</span>
            <div className="w-4 h-1 rounded-sm" style={{ background: editor?.getAttributes("textStyle").color ?? "#2563eb" }} />
          </div>
          <input type="color" className="absolute opacity-0 inset-0 w-full h-full cursor-pointer"
            onChange={e => editor?.chain().focus().setColor(e.target.value).run()} />
        </label>

        {/* Highlight */}
        <div className="relative" onClick={e => e.stopPropagation()}>
          <TB title="Highlight" active={editor?.isActive("highlight")} onClick={() => drop("highlight")}>
            <div className="flex flex-col items-center gap-0.5">
              <Highlighter className="h-3 w-3" />
              <div className="w-4 h-1 rounded-sm bg-yellow-300" />
            </div>
          </TB>
          {openDrop === "highlight" && (
            <div className="absolute top-8 left-0 z-50 grid grid-cols-3 gap-1 p-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl w-24">
              {HIGHLIGHTS.map(c => (
                <button key={c} type="button" title={c} onClick={() => { editor?.chain().focus().toggleHighlight({ color: c }).run(); closeAll(); }}
                  className="w-6 h-6 rounded border border-gray-300 dark:border-gray-600 hover:scale-110 transition-transform"
                  style={{ background: c }} />
              ))}
              <button type="button" title="Remove highlight" onClick={() => { editor?.chain().focus().unsetHighlight().run(); closeAll(); }}
                className="w-6 h-6 rounded border border-gray-300 dark:border-gray-600 hover:scale-110 transition-transform bg-white dark:bg-gray-700 text-[9px] font-bold text-gray-500">✕</button>
            </div>
          )}
        </div>
        <Div />

        {/* Line spacing */}
        <div className="relative" onClick={e => e.stopPropagation()}>
          <button type="button" title="Line spacing" onClick={() => drop("line")}
            className="h-7 px-1.5 flex items-center gap-0.5 text-xs text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded">
            <span className="text-[11px]">≡</span>
            <ChevronDown className="h-3 w-3" />
          </button>
          {openDrop === "line" && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl py-1.5 min-w-[140px]">
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-gray-400">Line spacing</p>
              {LINE_SPACINGS.map(l => (
                <button key={l.value} type="button" onClick={() => { setLineSpacing(l.value); closeAll(); }}
                  className={cn("w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100 dark:hover:bg-gray-700", l.value === lineSpacing && "text-blue-600 font-semibold")}>
                  {l.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <TB title="Clear formatting" onClick={e => { e.stopPropagation(); editor?.chain().focus().clearNodes().unsetAllMarks().run(); }}>
          <RemoveFormatting className="h-3.5 w-3.5" />
        </TB>

        <TB title="Add comment" onClick={e => { e.stopPropagation(); addComment(); }}><MessageSquarePlus className="h-3.5 w-3.5" /></TB>
        <TB title="Review panel" active={showReview} onClick={e => { e.stopPropagation(); setShowReview(v => !v); }}><PanelRight className="h-3.5 w-3.5" /></TB>
        <button type="button" aria-pressed={suggesting} title="Record edits as suggestions"
          onClick={e => { e.stopPropagation(); setSuggesting(v => !v); if (!suggesting) setShowReview(true); }}
          className={cn("h-7 px-2 rounded flex items-center gap-1 text-xs border",
            suggesting ? "bg-emerald-600 border-emerald-600 text-white" : "border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300")}>
          <PenLine className="h-3 w-3" />{suggesting ? "Suggesting" : "Editing"}
        </button>
        <Div />

        {/* Change case */}
        <div className="relative" onClick={e => e.stopPropagation()}>
          <TB title="Change case" onClick={() => drop("case")}><CaseSensitive className="h-3.5 w-3.5" /></TB>
          {openDrop === "case" && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl py-1.5 min-w-[180px]">
              {([["sentence", "Sentence case"], ["lower", "lowercase"], ["upper", "UPPERCASE"], ["title", "Title Case"], ["toggle", "tOGGLE cASE"]] as const).map(([m, l]) => (
                <button key={m} type="button" onClick={() => applyCase(m)}
                  className="w-full text-left px-4 py-2 text-sm hover:bg-blue-50 dark:hover:bg-blue-900/30">{l}</button>
              ))}
            </div>
          )}
        </div>

        {/* Insert menu */}
        <div className="relative" onClick={e => e.stopPropagation()}>
          <TB title="Insert" onClick={() => drop("insert")}><FileStack className="h-3.5 w-3.5" /></TB>
          {openDrop === "insert" && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl py-1.5 min-w-[210px]">
              {[
                { icon: <ListTree className="h-3.5 w-3.5" />, label: "Table of contents", fn: insertToc },
                { icon: <SeparatorHorizontal className="h-3.5 w-3.5" />, label: "Page break", fn: insertPageBreak },
                { icon: <TableIcon className="h-3.5 w-3.5" />, label: "Table", fn: addTable },
                { icon: <ImageIcon className="h-3.5 w-3.5" />, label: "Image", fn: addImage },
                { icon: <LinkIcon className="h-3.5 w-3.5" />, label: "Link", fn: addLink },
              ].map(it => (
                <button key={it.label} type="button" onClick={() => { closeAll(); it.fn(); }}
                  className="w-full text-left px-4 py-2 text-sm hover:bg-blue-50 dark:hover:bg-blue-900/30 flex items-center gap-2.5">
                  <span className="text-blue-500">{it.icon}</span>{it.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Dictation */}
        <div className="relative" onClick={e => e.stopPropagation()}>
          <TB title={dictating ? "Stop dictation" : "Dictate"} active={dictating} onClick={toggleDictation}
            cls={dictating ? "text-red-500 animate-pulse" : ""}>
            {dictating ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
          </TB>
        </div>
        <button type="button" title="Dictation language" onClick={e => { e.stopPropagation(); drop("dict"); }}
          className="h-7 px-1 text-[10px] text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700 rounded">
          {dictLang.split("-")[0].toUpperCase()}
        </button>
        {openDrop === "dict" && (
          <div className="absolute top-12 left-80 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl py-1.5 min-w-[160px]" onClick={e => e.stopPropagation()}>
            {DICTATION_LANGS.map(l => (
              <button key={l.code} type="button" onClick={() => { setDictLang(l.code); closeAll(); }}
                className={cn("w-full text-left px-4 py-1.5 text-sm hover:bg-gray-100 dark:hover:bg-gray-700", dictLang === l.code && "text-blue-600 font-semibold")}>
                {l.label}
              </button>
            ))}
          </div>
        )}

        <Div />

        {/* Page setup */}
        <div className="relative" onClick={e => e.stopPropagation()}>
          <TB title="Page setup" onClick={() => drop("setup")}><Settings2 className="h-3.5 w-3.5" /></TB>
          {openDrop === "setup" && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl p-3 w-60 space-y-3">
              <div>
                <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Paper size</p>
                <select value={setup.size} onChange={e => setSetup({ ...setup, size: e.target.value })}
                  className="w-full text-xs px-2 py-1.5 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none">
                  {Object.entries(PAGE_SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </div>
              <div>
                <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Orientation</p>
                <div className="flex gap-1.5">
                  {(["portrait", "landscape"] as const).map(o => (
                    <button key={o} type="button" onClick={() => setSetup({ ...setup, orientation: o })}
                      className={cn("flex-1 py-1.5 text-xs rounded-lg border capitalize transition-colors",
                        setup.orientation === o ? "bg-blue-50 border-blue-300 text-blue-700" : "border-gray-200 dark:border-gray-600 text-gray-500")}>
                      {o}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Margins</p>
                <select value={setup.margin} onChange={e => setSetup({ ...setup, margin: e.target.value })}
                  className="w-full text-xs px-2 py-1.5 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 outline-none">
                  {Object.entries(MARGIN_PRESETS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </div>
              <label className="flex items-center gap-2 cursor-pointer pt-1 border-t border-gray-100 dark:border-gray-700">
                <input type="checkbox" checked={showHF} onChange={e => setShowHF(e.target.checked)} className="rounded" />
                <span className="text-xs text-gray-700 dark:text-gray-300">Header &amp; footer</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={showMarks} onChange={e => setShowMarks(e.target.checked)} className="rounded" />
                <span className="text-xs text-gray-700 dark:text-gray-300">Show formatting marks</span>
              </label>
            </div>
          )}
        </div>

        <TB title="Document outline" active={showOutline} onClick={e => { e.stopPropagation(); setShowOutline(v => !v); }}>
          <ListTree className="h-3.5 w-3.5" />
        </TB>
        <TB title="Formatting marks" active={showMarks} onClick={e => { e.stopPropagation(); setShowMarks(v => !v); }}>
          <Pilcrow className="h-3.5 w-3.5" />
        </TB>

        {/* Page options */}
        <div className="relative ml-1" onClick={e => e.stopPropagation()}>
          <button type="button" title="Page options" onClick={() => drop("page")}
            className="h-7 px-2 flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded border border-gray-200 dark:border-gray-600">
            <span className="h-3.5 w-3.5 rounded-sm border border-gray-300" style={{ background: pageColor }} />
            <ChevronDown className="h-3 w-3" />
          </button>
          {openDrop === "page" && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl p-3 min-w-[180px] space-y-3">
              <div>
                <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Page color</p>
                <div className="flex flex-wrap gap-1.5">
                  {["#ffffff","#fffde7","#f0fdf4","#eff6ff","#fdf4ff","#fff1f2","#f8fafc","#1e2535"].map(c => (
                    <button key={c} type="button" onClick={() => { setPageColor(c); closeAll(); }}
                      className={cn("h-6 w-6 rounded border-2 transition-all", pageColor === c ? "border-blue-500 scale-110" : "border-gray-200 hover:scale-105")}
                      style={{ background: c }} />
                  ))}
                </div>
              </div>
              <div>
                <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Layout</p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={wordWrap} onChange={e => { setWordWrap(e.target.checked); closeAll(); }} className="rounded" />
                  <span className="text-xs text-gray-700 dark:text-gray-300">Word wrap</span>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Right side: find + zoom + export */}
        <div className="ml-auto flex items-center gap-0.5" onClick={e => e.stopPropagation()}>
          <TB title="Find & Replace" active={showFind} onClick={() => setShowFind(v => !v)}>
            <Search className="h-3.5 w-3.5" />
          </TB>
          <Div />
          <TB title="Zoom out" onClick={() => setZoom(z => Math.max(50, z - 10))}><ZoomOut className="h-3.5 w-3.5" /></TB>
          <div className="relative">
            <button type="button" onClick={() => drop("zoom")}
              className="h-7 px-1.5 text-xs border border-gray-200 dark:border-gray-600 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 w-[52px]">
              {zoom}%
            </button>
            {openDrop === "zoom" && (
              <div className="absolute top-8 right-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl py-1.5 min-w-[80px]">
                {[50,75,90,100,110,125,150,175,200].map(z => (
                  <button key={z} type="button" onClick={() => { setZoom(z); closeAll(); }}
                    className={cn("w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100 dark:hover:bg-gray-700", z === zoom && "text-blue-600 font-semibold")}>
                    {z}%
                  </button>
                ))}
              </div>
            )}
          </div>
          <TB title="Zoom in" onClick={() => setZoom(z => Math.min(200, z + 10))}><ZoomIn className="h-3.5 w-3.5" /></TB>
          {onExportPdf && (
            <button type="button" onClick={e => { e.stopPropagation(); const el = editorRef.current?.querySelector(".ProseMirror") as HTMLElement | null; if (el) onExportPdf(el); }}
              className="ml-1 h-7 px-2.5 rounded text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors">
              PDF ↓
            </button>
          )}
        </div>
      </div>

      {/* ═══ TOOLBAR ROW 2 ═══ */}
      <div className="flex flex-wrap items-center gap-0.5 px-2 py-1 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900"
        onMouseDown={e => e.preventDefault()}>
        {/* Inline styles */}
        <TB title="Bold (Ctrl+B)" active={editor?.isActive("bold")} onClick={() => editor?.chain().focus().toggleBold().run()}><Bold className="h-3.5 w-3.5" /></TB>
        <TB title="Italic (Ctrl+I)" active={editor?.isActive("italic")} onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic className="h-3.5 w-3.5" /></TB>
        <TB title="Underline (Ctrl+U)" active={editor?.isActive("underline")} onClick={() => editor?.chain().focus().toggleUnderline().run()}><UIcon className="h-3.5 w-3.5" /></TB>
        <TB title="Strikethrough" active={editor?.isActive("strike")} onClick={() => editor?.chain().focus().toggleStrike().run()}><Strikethrough className="h-3.5 w-3.5" /></TB>
        <TB title="Subscript" active={editor?.isActive("subscript")} onClick={() => editor?.chain().focus().toggleSubscript().run()}><SubIcon className="h-3.5 w-3.5" /></TB>
        <TB title="Superscript" active={editor?.isActive("superscript")} onClick={() => editor?.chain().focus().toggleSuperscript().run()}><SupIcon className="h-3.5 w-3.5" /></TB>
        <Div />
        {/* Lists */}
        <TB title="Bullet list" active={editor?.isActive("bulletList")} onClick={() => editor?.chain().focus().toggleBulletList().run()}><List className="h-3.5 w-3.5" /></TB>
        <TB title="Numbered list" active={editor?.isActive("orderedList")} onClick={() => editor?.chain().focus().toggleOrderedList().run()}><ListOrdered className="h-3.5 w-3.5" /></TB>
        <TB title="Task / checklist" active={editor?.isActive("taskList")} onClick={() => editor?.chain().focus().toggleTaskList().run()}><CheckSquare className="h-3.5 w-3.5" /></TB>
        <TB title="Increase indent" onClick={() => editor?.chain().focus().sinkListItem("listItem").run()}><Indent className="h-3.5 w-3.5" /></TB>
        <TB title="Decrease indent" onClick={() => editor?.chain().focus().liftListItem("listItem").run()}><Outdent className="h-3.5 w-3.5" /></TB>
        <Div />
        {/* Alignment */}
        <TB title="Align left" active={editor?.isActive({ textAlign: "left" })} onClick={() => editor?.chain().focus().setTextAlign("left").run()}><AlignLeft className="h-3.5 w-3.5" /></TB>
        <TB title="Center" active={editor?.isActive({ textAlign: "center" })} onClick={() => editor?.chain().focus().setTextAlign("center").run()}><AlignCenter className="h-3.5 w-3.5" /></TB>
        <TB title="Align right" active={editor?.isActive({ textAlign: "right" })} onClick={() => editor?.chain().focus().setTextAlign("right").run()}><AlignRight className="h-3.5 w-3.5" /></TB>
        <TB title="Justify" active={editor?.isActive({ textAlign: "justify" })} onClick={() => editor?.chain().focus().setTextAlign("justify").run()}><AlignJustify className="h-3.5 w-3.5" /></TB>
        <Div />
        {/* Insert */}
        <TB title="Blockquote" active={editor?.isActive("blockquote")} onClick={() => editor?.chain().focus().toggleBlockquote().run()}><Quote className="h-3.5 w-3.5" /></TB>
        <TB title="Code block" active={editor?.isActive("codeBlock")} onClick={() => editor?.chain().focus().toggleCodeBlock().run()}><Code className="h-3.5 w-3.5" /></TB>
        <TB title="Horizontal rule" onClick={() => editor?.chain().focus().setHorizontalRule().run()}><Minus className="h-3.5 w-3.5" /></TB>
        <TB title="Table" onClick={addTable}><TableIcon className="h-3.5 w-3.5" /></TB>
        <TB title="Image" onClick={addImage}><ImageIcon className="h-3.5 w-3.5" /></TB>
        <TB title="Link" active={editor?.isActive("link")} onClick={addLink}><LinkIcon className="h-3.5 w-3.5" /></TB>
      </div>

      {/* ═══ FIND & REPLACE ═══ */}
      {showFind && (
        <div className="flex items-center gap-2 px-3 py-2 border-b border-yellow-200 dark:border-yellow-800 bg-yellow-50 dark:bg-yellow-900/20 z-10">
          <Search className="h-3.5 w-3.5 text-gray-400 shrink-0" />
          <input autoFocus value={findVal} onChange={e => setFindVal(e.target.value)} placeholder="Find…"
            onKeyDown={e => e.key === "Enter" && doFind()}
            className="text-sm px-2 py-1 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800 w-36 outline-none focus:border-blue-400" />
          <span className="text-xs text-gray-400">→</span>
          <input value={replaceVal} onChange={e => setReplaceVal(e.target.value)} placeholder="Replace with…"
            className="text-sm px-2 py-1 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800 w-36 outline-none focus:border-blue-400" />
          <button type="button" onClick={() => doFind("prev")} className="text-xs px-2 py-1 rounded bg-gray-200 dark:bg-gray-700 hover:bg-gray-300">◀</button>
          <button type="button" onClick={() => doFind("next")} className="text-xs px-2 py-1 rounded bg-gray-200 dark:bg-gray-700 hover:bg-gray-300">▶</button>
          <button type="button" onClick={doReplaceAll} className="text-xs px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white">Replace all</button>
          <button type="button" className="ml-auto" onClick={() => setShowFind(false)}><X className="h-4 w-4 text-gray-400 hover:text-gray-600" /></button>
        </div>
      )}

      {/* ═══ PAGE AREA ═══ */}
      <div className="flex-1 flex overflow-hidden">
        {showOutline && (
          <aside className="w-56 shrink-0 border-r border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 overflow-y-auto">
            <div className="flex items-center justify-between px-3 py-2 border-b border-gray-200 dark:border-gray-700 sticky top-0 bg-white dark:bg-gray-800">
              <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Outline</span>
              <button onClick={() => setShowOutline(false)} className="text-gray-400 hover:text-gray-600"><X className="h-3.5 w-3.5" /></button>
            </div>
            {outline.length === 0 ? (
              <p className="text-[11px] text-gray-400 p-3 leading-snug">
                Headings you add show up here. Use the styles menu to make one.
              </p>
            ) : (
              <div className="py-1">
                {outline.map(h => (
                  <button key={h.id} onClick={() => jumpTo(h)}
                    className="w-full text-left px-3 py-1.5 text-[11px] text-gray-600 dark:text-gray-300 hover:bg-blue-50 dark:hover:bg-blue-900/30 truncate transition-colors"
                    style={{ paddingLeft: 12 + (h.level - 1) * 11, fontWeight: h.level <= 2 ? 600 : 400 }}>
                    {h.text}
                  </button>
                ))}
              </div>
            )}
          </aside>
        )}

        <div ref={editorRef} className={cn("flex-1 overflow-auto bg-gray-100 dark:bg-gray-950 py-10 px-4", showMarks && "show-marks")} onClick={closeAll}>
          <div className="transition-all duration-150 mx-auto"
            style={{ width: `${(zoom / 100) * pageBox(setup).w}px`, maxWidth: "95vw", minWidth: "320px" }}>
            <div className="shadow-lg rounded-sm border border-gray-200 dark:border-gray-700 flex flex-col"
              style={{
                background: pageColor,
                whiteSpace: wordWrap ? "normal" : "nowrap",
                minHeight: `${(zoom / 100) * pageBox(setup).h}px`,
                paddingTop: (zoom / 100) * pageBox(setup).margin.top,
                paddingRight: (zoom / 100) * pageBox(setup).margin.right,
                paddingBottom: (zoom / 100) * pageBox(setup).margin.bottom,
                paddingLeft: (zoom / 100) * pageBox(setup).margin.left,
              }}>
              {showHF && (
                <input value={header} onChange={e => setHeader(e.target.value)} placeholder="Header…"
                  className="w-full mb-6 pb-1.5 border-b border-dashed border-gray-300 dark:border-gray-600 bg-transparent text-xs text-gray-500 outline-none placeholder:text-gray-300" />
              )}
              <div className="select-text flex-1">
                <EditorContent editor={editor} />
              </div>
              {showHF && (
                <input value={footer} onChange={e => setFooter(e.target.value)} placeholder="Footer…"
                  className="w-full mt-6 pt-1.5 border-t border-dashed border-gray-300 dark:border-gray-600 bg-transparent text-xs text-gray-500 outline-none placeholder:text-gray-300" />
              )}
            </div>
          </div>
        </div>
        {showReview && editor && (
          <ReviewPanel editor={editor} documentId={documentId} role={role} draft={draft}
            onDraftDone={() => setDraft(null)} onClose={() => { if (draft) removeCommentMark(editor, draft.anchorId); setDraft(null); setShowReview(false); }} />
        )}
      </div>

      {/* ═══ STATUS BAR ═══ */}
      <div className="flex items-center justify-between px-4 py-1 border-t border-gray-200 dark:border-gray-700 bg-[#f8f9fa] dark:bg-gray-800 text-[11px] text-gray-400 shrink-0">
        <div className="flex items-center gap-4">
          <span>{(editor?.storage.characterCount?.words?.() as number | undefined) ?? 0} words</span>
          <span className="hidden sm:inline">{(editor?.storage.characterCount?.characters?.() as number | undefined) ?? 0} chars</span>
          <span className="hidden md:inline text-gray-300 dark:text-gray-600">|</span>
          <span className="hidden md:inline">{getStyleLabel()}</span>
        </div>
        <span className="text-blue-500 font-semibold">Resurect</span>
      </div>
    </div>
  );
}
