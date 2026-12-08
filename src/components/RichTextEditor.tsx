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
  Bold, Italic, Underline as UIcon, List, ListOrdered, Quote, Code,
  Minus, Undo2, Redo2, AlignLeft, AlignCenter, AlignRight, AlignJustify,
  Table as TableIcon, Image as ImageIcon, Link as LinkIcon, Strikethrough,
  Highlighter, Subscript as SubIcon, Superscript as SupIcon, CheckSquare,
  Indent, Outdent, RemoveFormatting, Search, X, ChevronDown, Printer,
  ZoomIn, ZoomOut, Paintbrush2, Minus as MinusIcon, Plus as PlusIcon,
} from "lucide-react";

interface Props {
  content: string;
  onChange?: (html: string, wordCount: number) => void;
  onExportPdf?: (editorEl: HTMLElement, title: string) => void;
  editable?: boolean;
}

const FONTS = [
  { label: "Default", value: "" },
  { label: "Arial", value: "Arial, sans-serif" },
  { label: "Georgia", value: "Georgia, serif" },
  { label: "Times New Roman", value: "'Times New Roman', serif" },
  { label: "Courier New", value: "'Courier New', monospace" },
  { label: "Trebuchet MS", value: "'Trebuchet MS', sans-serif" },
  { label: "Verdana", value: "Verdana, sans-serif" },
  { label: "Garamond", value: "Garamond, serif" },
  { label: "Impact", value: "Impact, sans-serif" },
  { label: "Calibri", value: "Calibri, sans-serif" },
  { label: "Cambria", value: "Cambria, serif" },
  { label: "Palatino", value: "'Palatino Linotype', serif" },
];

const SIZES = ["8","9","10","11","12","14","16","18","20","22","24","28","32","36","48","60","72","96"];

const HIGHLIGHT_COLORS = ["#ffeb3b","#ff9800","#f44336","#e91e63","#9c27b0","#2196f3","#4caf50","#00bcd4","#ffffff","#000000"];

const LINE_SPACINGS = [
  { label: "Single (1.0)", value: "1" },
  { label: "1.15", value: "1.15" },
  { label: "1.5", value: "1.5" },
  { label: "Double (2.0)", value: "2" },
  { label: "2.5", value: "2.5" },
  { label: "3.0", value: "3" },
];

const PARAGRAPH_STYLES = [
  { label: "Normal text", value: "paragraph" },
  { label: "Title", value: "title" },
  { label: "Subtitle", value: "subtitle" },
  { label: "Heading 1", value: "heading1" },
  { label: "Heading 2", value: "heading2" },
  { label: "Heading 3", value: "heading3" },
  { label: "Heading 4", value: "heading4" },
  { label: "Blockquote", value: "blockquote" },
  { label: "Code block", value: "codeBlock" },
];

const ZOOM_LEVELS = [50, 75, 90, 100, 110, 125, 150, 175, 200];

function Btn({ onClick, active, title, children, disabled, className }: {
  onClick?: (e: React.MouseEvent) => void; active?: boolean; title: string; children: React.ReactNode;
  disabled?: boolean; className?: string;
}) {
  return (
    <button type="button" title={title} onClick={onClick} disabled={disabled}
      className={cn(
        "h-7 min-w-7 px-1 rounded flex items-center justify-center transition-colors text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-white disabled:opacity-30 text-xs",
        active && "bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300",
        className,
      )}>
      {children}
    </button>
  );
}
function Sep() { return <div className="w-px h-5 bg-gray-200 dark:bg-gray-700 mx-0.5 shrink-0" />; }
function SectionLabel({ children }: { children: React.ReactNode }) {
  return <span className="text-[9px] font-semibold uppercase tracking-widest text-gray-400 dark:text-gray-500 px-1 select-none">{children}</span>;
}

export function RichTextEditor({ content, onChange, onExportPdf, editable = true }: Props) {
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const [showFind, setShowFind] = useState(false);
  const [findVal, setFindVal] = useState("");
  const [replaceVal, setReplaceVal] = useState("");
  const [currentFont, setCurrentFont] = useState("");
  const [currentSize, setCurrentSize] = useState("12");
  const [showFontDrop, setShowFontDrop] = useState(false);
  const [showSizeDrop, setShowSizeDrop] = useState(false);
  const [showStyleDrop, setShowStyleDrop] = useState(false);
  const [showLineDrop, setShowLineDrop] = useState(false);
  const [showZoomDrop, setShowZoomDrop] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [lineSpacing, setLineSpacing] = useState("1.5");
  const [copiedMark, setCopiedMark] = useState<Record<string, unknown> | null>(null);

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
    ],
    content,
    editable,
    onUpdate({ editor: ed }) {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        const words = (ed.storage.characterCount?.words?.() as number | undefined) ?? 0;
        onChange?.(ed.getHTML(), words);
      }, 800);
    },
    onSelectionUpdate({ editor: ed }) {
      const attrs = ed.getAttributes("textStyle");
      setCurrentFont(attrs.fontFamily ?? "");
      const match = /font-size:\s*([\d.]+)/.exec(attrs.fontSize ?? "");
      if (match) setCurrentSize(match[1]);
    },
  });

  useEffect(() => {
    if (editor && content && editor.isEmpty) editor.commands.setContent(content);
  }, [editor, content]);

  // Apply line spacing to editor content area
  useEffect(() => {
    const el = editorRef.current?.querySelector(".ProseMirror") as HTMLElement | null;
    if (el) el.style.lineHeight = lineSpacing;
  }, [lineSpacing]);

  function doFind(dir: "next" | "prev" = "next") {
    if (!findVal || !editor) return;
    (window as typeof window & { find?: (s: string, cs?: boolean, rev?: boolean) => boolean }).find?.(findVal, false, dir === "prev");
  }

  function doReplaceAll() {
    if (!findVal || !editor) return;
    const html = editor.getHTML();
    const regex = new RegExp(findVal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    const newHtml = html.replace(regex, replaceVal);
    editor.commands.setContent(newHtml);
    const words = (editor.storage.characterCount?.words?.() as number | undefined) ?? 0;
    onChange?.(newHtml, words);
  }

  function setFontSize(size: string) {
    setCurrentSize(size);
    setShowSizeDrop(false);
    editor?.chain().focus().setMark("textStyle", { fontSize: `${size}pt` }).run();
  }

  function adjustSize(delta: number) {
    const idx = SIZES.indexOf(currentSize);
    const next = SIZES[Math.max(0, Math.min(SIZES.length - 1, idx + delta))];
    if (next) setFontSize(next);
  }

  function setFont(family: string) {
    setCurrentFont(family);
    setShowFontDrop(false);
    if (family) editor?.chain().focus().setFontFamily(family).run();
    else editor?.chain().focus().unsetFontFamily().run();
  }

  function applyParagraphStyle(value: string) {
    setShowStyleDrop(false);
    if (!editor) return;
    if (value === "paragraph") editor.chain().focus().setParagraph().run();
    else if (value === "heading1") editor.chain().focus().toggleHeading({ level: 1 }).run();
    else if (value === "heading2") editor.chain().focus().toggleHeading({ level: 2 }).run();
    else if (value === "heading3") editor.chain().focus().toggleHeading({ level: 3 }).run();
    else if (value === "heading4") editor.chain().focus().toggleHeading({ level: 4 }).run();
    else if (value === "blockquote") editor.chain().focus().toggleBlockquote().run();
    else if (value === "codeBlock") editor.chain().focus().toggleCodeBlock().run();
    else if (value === "title") editor.chain().focus().toggleHeading({ level: 1 }).run();
    else if (value === "subtitle") editor.chain().focus().toggleHeading({ level: 2 }).run();
  }

  function getCurrentStyleLabel() {
    if (!editor) return "Normal text";
    if (editor.isActive("heading", { level: 1 })) return "Heading 1";
    if (editor.isActive("heading", { level: 2 })) return "Heading 2";
    if (editor.isActive("heading", { level: 3 })) return "Heading 3";
    if (editor.isActive("heading", { level: 4 })) return "Heading 4";
    if (editor.isActive("blockquote")) return "Blockquote";
    if (editor.isActive("codeBlock")) return "Code block";
    return "Normal text";
  }

  function doPaintFormat() {
    if (!editor) return;
    if (copiedMark) {
      // Apply copied marks
      const { bold, italic, underline, strike, color, fontFamily } = copiedMark as Record<string, string | boolean>;
      const chain = editor.chain().focus();
      if (bold) chain.setBold(); else chain.unsetBold();
      if (italic) chain.setItalic(); else chain.unsetItalic();
      if (underline) chain.setUnderline(); else chain.unsetUnderline();
      if (strike) chain.setStrike(); else chain.unsetStrike();
      if (color) chain.setColor(color as string);
      if (fontFamily) chain.setFontFamily(fontFamily as string);
      chain.run();
      setCopiedMark(null);
    } else {
      // Copy current marks
      const marks: Record<string, unknown> = {
        bold: editor.isActive("bold"),
        italic: editor.isActive("italic"),
        underline: editor.isActive("underline"),
        strike: editor.isActive("strike"),
        color: editor.getAttributes("textStyle").color,
        fontFamily: editor.getAttributes("textStyle").fontFamily,
        fontSize: editor.getAttributes("textStyle").fontSize,
      };
      setCopiedMark(marks);
    }
  }

  const addImage = useCallback(() => {
    const url = window.prompt("Image URL (or paste a base64 data URL):");
    if (url) editor?.chain().focus().setImage({ src: url }).run();
  }, [editor]);

  const addLink = useCallback(() => {
    const url = window.prompt("URL:");
    if (url) editor?.chain().focus().setLink({ href: url }).run();
  }, [editor]);

  const addTable = useCallback(() => {
    editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
  }, [editor]);

  const triggerExportPdf = useCallback(() => {
    const el = editorRef.current?.querySelector(".ProseMirror") as HTMLElement | null;
    if (el && onExportPdf) onExportPdf(el, "document");
  }, [onExportPdf]);

  const doPrint = useCallback(() => {
    const el = editorRef.current?.querySelector(".ProseMirror") as HTMLElement | null;
    if (!el) return;
    const win = window.open("", "_blank");
    if (!win) return;
    win.document.write(`<html><head><style>body{font-family:sans-serif;margin:40px;line-height:1.5}@media print{body{margin:0}}</style></head><body>${el.innerHTML}</body></html>`);
    win.document.close();
    win.focus();
    win.print();
    win.close();
  }, []);

  const closeDrops = () => { setShowFontDrop(false); setShowSizeDrop(false); setShowStyleDrop(false); setShowLineDrop(false); setShowZoomDrop(false); };

  if (!editable) return (
    <div className="prose prose-sm dark:prose-invert max-w-none px-12 py-10">
      <EditorContent editor={editor} />
    </div>
  );

  const fontLabel = FONTS.find(f => f.value === currentFont)?.label ?? "Default";

  return (
    <div className="flex flex-col h-full bg-white dark:bg-gray-900">

      {/* ── TOOLBAR ROW 1: History / Styles / Font / Size / Color ── */}
      <div className="flex flex-wrap items-center gap-0.5 px-2 py-1.5 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 sticky top-0 z-20" onClick={closeDrops}>

        {/* Clipboard group */}
        <div className="flex items-center gap-0.5 mr-1">
          <Btn title="Undo (Ctrl+Z)" disabled={!editor?.can().undo()} onClick={e => { e.stopPropagation(); editor?.chain().focus().undo().run(); }}><Undo2 className="h-3.5 w-3.5" /></Btn>
          <Btn title="Redo (Ctrl+Y)" disabled={!editor?.can().redo()} onClick={e => { e.stopPropagation(); editor?.chain().focus().redo().run(); }}><Redo2 className="h-3.5 w-3.5" /></Btn>
          <Btn title={copiedMark ? "Apply copied format (click to paste)" : "Format painter (click to copy, then select text to paste)"} active={!!copiedMark} onClick={e => { e.stopPropagation(); doPaintFormat(); }} className="text-orange-500 dark:text-orange-400">
            <Paintbrush2 className="h-3.5 w-3.5" />
          </Btn>
          <Btn title="Print (Ctrl+P)" onClick={e => { e.stopPropagation(); doPrint(); }}><Printer className="h-3.5 w-3.5" /></Btn>
        </div>
        <Sep />

        {/* Paragraph styles */}
        <div className="relative mx-1" onClick={e => e.stopPropagation()}>
          <button type="button" onClick={() => { setShowStyleDrop(v => !v); setShowFontDrop(false); setShowSizeDrop(false); }}
            className="h-7 px-2 rounded flex items-center gap-1 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-600 min-w-[110px]">
            <span className="truncate">{getCurrentStyleLabel()}</span>
            <ChevronDown className="h-3 w-3 shrink-0" />
          </button>
          {showStyleDrop && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl py-1 min-w-[180px]">
              {PARAGRAPH_STYLES.map(s => (
                <button key={s.value} type="button" onClick={() => applyParagraphStyle(s.value)}
                  className={cn(
                    "w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100 dark:hover:bg-gray-700",
                    s.value === "heading1" && "text-2xl font-bold",
                    s.value === "heading2" && "text-xl font-bold",
                    s.value === "heading3" && "text-lg font-semibold",
                    s.value === "heading4" && "text-base font-semibold",
                    s.value === "title" && "text-3xl font-extrabold",
                    s.value === "subtitle" && "text-lg text-gray-500",
                    s.value === "blockquote" && "italic border-l-2 border-gray-400 pl-2 text-gray-500",
                    s.value === "codeBlock" && "font-mono text-xs bg-gray-100 dark:bg-gray-700",
                  )}>
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <Sep />

        {/* Font family */}
        <div className="relative mx-0.5" onClick={e => e.stopPropagation()}>
          <button type="button" onClick={() => { setShowFontDrop(v => !v); setShowStyleDrop(false); setShowSizeDrop(false); }}
            className="h-7 px-2 rounded flex items-center gap-1 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-600 min-w-[110px]">
            <span className="truncate max-w-[88px]" style={{ fontFamily: currentFont || undefined }}>{fontLabel}</span>
            <ChevronDown className="h-3 w-3 shrink-0" />
          </button>
          {showFontDrop && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl py-1 min-w-[180px] max-h-64 overflow-y-auto">
              {FONTS.map(f => (
                <button key={f.value} type="button" onClick={() => setFont(f.value)}
                  className={cn("w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100 dark:hover:bg-gray-700", f.value === currentFont && "text-blue-600 font-medium")}
                  style={{ fontFamily: f.value || undefined }}>
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Font size with -/+ */}
        <div className="flex items-center gap-0.5 mx-0.5" onClick={e => e.stopPropagation()}>
          <Btn title="Decrease font size" onClick={() => adjustSize(-1)}><MinusIcon className="h-3 w-3" /></Btn>
          <div className="relative">
            <button type="button" onClick={() => { setShowSizeDrop(v => !v); setShowFontDrop(false); setShowStyleDrop(false); }}
              className="h-7 px-1.5 rounded flex items-center gap-0.5 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-600 w-[48px]">
              <span>{currentSize}</span>
              <ChevronDown className="h-3 w-3 shrink-0" />
            </button>
            {showSizeDrop && (
              <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl py-1 max-h-48 overflow-y-auto min-w-[64px]">
                {SIZES.map(s => (
                  <button key={s} type="button" onClick={() => setFontSize(s)}
                    className={cn("w-full text-left px-3 py-1 text-sm hover:bg-gray-100 dark:hover:bg-gray-700", s === currentSize && "text-blue-600 font-medium")}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
          <Btn title="Increase font size" onClick={() => adjustSize(1)}><PlusIcon className="h-3 w-3" /></Btn>
        </div>
        <Sep />

        {/* Text color */}
        <label title="Text color" className="relative h-7 w-7 rounded flex items-center justify-center hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer">
          <div className="flex flex-col items-center">
            <span className="text-xs font-bold leading-none" style={{ color: editor?.getAttributes("textStyle").color ?? "currentColor" }}>A</span>
            <div className="w-4 h-1 rounded-sm mt-0.5" style={{ background: editor?.getAttributes("textStyle").color ?? "#2563eb" }} />
          </div>
          <input type="color" className="absolute opacity-0 inset-0 w-full h-full cursor-pointer"
            onChange={e => editor?.chain().focus().setColor(e.target.value).run()} />
        </label>

        {/* Highlight color */}
        <div className="relative group" onClick={e => e.stopPropagation()}>
          <Btn title="Highlight color" onClick={() => editor?.chain().focus().toggleHighlight({ color: "#ffeb3b" }).run()} active={editor?.isActive("highlight")}>
            <div className="flex flex-col items-center">
              <Highlighter className="h-3 w-3" />
              <div className="w-4 h-1 rounded-sm mt-0.5 bg-yellow-300" />
            </div>
          </Btn>
          <div className="absolute top-8 left-0 z-50 hidden group-hover:grid grid-cols-5 gap-1 p-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl w-[108px]">
            {HIGHLIGHT_COLORS.map(c => (
              <button key={c} type="button" title={c}
                onClick={() => editor?.chain().focus().toggleHighlight({ color: c }).run()}
                className="w-6 h-6 rounded border border-gray-300 dark:border-gray-600 hover:scale-110 transition-transform"
                style={{ background: c }} />
            ))}
          </div>
        </div>

        {/* Line spacing */}
        <div className="relative mx-0.5" onClick={e => e.stopPropagation()}>
          <button type="button" title="Line spacing" onClick={() => { setShowLineDrop(v => !v); setShowFontDrop(false); setShowSizeDrop(false); setShowStyleDrop(false); }}
            className="h-7 px-1.5 rounded flex items-center gap-0.5 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-600">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><path d="M2 2h10v1.5H2zm0 4h7v1.5H2zm0 4h9v1.5H2z" opacity=".5"/><path d="M11 5l1.5-2-1.5-2v1H9v2h2zM11 11l1.5-2-1.5-2v1H9v2h2z"/></svg>
            <ChevronDown className="h-3 w-3" />
          </button>
          {showLineDrop && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl py-1 min-w-[150px]">
              <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">Line spacing</p>
              {LINE_SPACINGS.map(l => (
                <button key={l.value} type="button" onClick={() => { setLineSpacing(l.value); setShowLineDrop(false); }}
                  className={cn("w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100 dark:hover:bg-gray-700", l.value === lineSpacing && "text-blue-600 font-medium")}>
                  {l.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <Btn title="Clear formatting" onClick={e => { e.stopPropagation(); editor?.chain().focus().clearNodes().unsetAllMarks().run(); }}><RemoveFormatting className="h-3.5 w-3.5" /></Btn>

        <div className="ml-auto flex items-center gap-0.5" onClick={e => e.stopPropagation()}>
          {/* Find & Replace */}
          <Btn title="Find & Replace (Ctrl+H)" active={showFind} onClick={() => setShowFind(v => !v)}><Search className="h-3.5 w-3.5" /></Btn>
          <Sep />
          {/* Zoom */}
          <Btn title="Zoom out" onClick={() => setZoom(z => Math.max(50, z - 10))}><ZoomOut className="h-3.5 w-3.5" /></Btn>
          <div className="relative">
            <button type="button" onClick={() => setShowZoomDrop(v => !v)}
              className="h-7 px-1.5 rounded flex items-center gap-0.5 text-xs text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-600 w-[52px]">
              {zoom}%
              <ChevronDown className="h-3 w-3" />
            </button>
            {showZoomDrop && (
              <div className="absolute top-8 right-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl py-1 min-w-[80px]">
                {ZOOM_LEVELS.map(z => (
                  <button key={z} type="button" onClick={() => { setZoom(z); setShowZoomDrop(false); }}
                    className={cn("w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100 dark:hover:bg-gray-700", z === zoom && "text-blue-600 font-medium")}>
                    {z}%
                  </button>
                ))}
              </div>
            )}
          </div>
          <Btn title="Zoom in" onClick={() => setZoom(z => Math.min(200, z + 10))}><ZoomIn className="h-3.5 w-3.5" /></Btn>
          {onExportPdf && (
            <button type="button" title="Export as PDF" onClick={e => { e.stopPropagation(); triggerExportPdf(); }}
              className="h-7 px-2 ml-1 rounded text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors">
              PDF
            </button>
          )}
        </div>
      </div>

      {/* ── TOOLBAR ROW 2: Formatting / Lists / Align / Insert ── */}
      <div className="flex flex-wrap items-center gap-0.5 px-2 py-1 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">

        {/* Font style */}
        <SectionLabel>Style</SectionLabel>
        <Btn title="Bold (Ctrl+B)" active={editor?.isActive("bold")} onClick={() => editor?.chain().focus().toggleBold().run()}><Bold className="h-3.5 w-3.5" /></Btn>
        <Btn title="Italic (Ctrl+I)" active={editor?.isActive("italic")} onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic className="h-3.5 w-3.5" /></Btn>
        <Btn title="Underline (Ctrl+U)" active={editor?.isActive("underline")} onClick={() => editor?.chain().focus().toggleUnderline().run()}><UIcon className="h-3.5 w-3.5" /></Btn>
        <Btn title="Strikethrough" active={editor?.isActive("strike")} onClick={() => editor?.chain().focus().toggleStrike().run()}><Strikethrough className="h-3.5 w-3.5" /></Btn>
        <Btn title="Subscript" active={editor?.isActive("subscript")} onClick={() => editor?.chain().focus().toggleSubscript().run()}><SubIcon className="h-3.5 w-3.5" /></Btn>
        <Btn title="Superscript" active={editor?.isActive("superscript")} onClick={() => editor?.chain().focus().toggleSuperscript().run()}><SupIcon className="h-3.5 w-3.5" /></Btn>
        <Sep />

        {/* Paragraph */}
        <SectionLabel>Paragraph</SectionLabel>
        <Btn title="Bullet list" active={editor?.isActive("bulletList")} onClick={() => editor?.chain().focus().toggleBulletList().run()}><List className="h-3.5 w-3.5" /></Btn>
        <Btn title="Numbered list" active={editor?.isActive("orderedList")} onClick={() => editor?.chain().focus().toggleOrderedList().run()}><ListOrdered className="h-3.5 w-3.5" /></Btn>
        <Btn title="Task / checklist" active={editor?.isActive("taskList")} onClick={() => editor?.chain().focus().toggleTaskList().run()}><CheckSquare className="h-3.5 w-3.5" /></Btn>
        <Btn title="Increase indent" onClick={() => editor?.chain().focus().sinkListItem("listItem").run()}><Indent className="h-3.5 w-3.5" /></Btn>
        <Btn title="Decrease indent" onClick={() => editor?.chain().focus().liftListItem("listItem").run()}><Outdent className="h-3.5 w-3.5" /></Btn>
        <Sep />
        <Btn title="Align left" active={editor?.isActive({ textAlign: "left" })} onClick={() => editor?.chain().focus().setTextAlign("left").run()}><AlignLeft className="h-3.5 w-3.5" /></Btn>
        <Btn title="Center" active={editor?.isActive({ textAlign: "center" })} onClick={() => editor?.chain().focus().setTextAlign("center").run()}><AlignCenter className="h-3.5 w-3.5" /></Btn>
        <Btn title="Align right" active={editor?.isActive({ textAlign: "right" })} onClick={() => editor?.chain().focus().setTextAlign("right").run()}><AlignRight className="h-3.5 w-3.5" /></Btn>
        <Btn title="Justify" active={editor?.isActive({ textAlign: "justify" })} onClick={() => editor?.chain().focus().setTextAlign("justify").run()}><AlignJustify className="h-3.5 w-3.5" /></Btn>
        <Sep />

        {/* Insert */}
        <SectionLabel>Insert</SectionLabel>
        <Btn title="Blockquote" active={editor?.isActive("blockquote")} onClick={() => editor?.chain().focus().toggleBlockquote().run()}><Quote className="h-3.5 w-3.5" /></Btn>
        <Btn title="Code block" active={editor?.isActive("codeBlock")} onClick={() => editor?.chain().focus().toggleCodeBlock().run()}><Code className="h-3.5 w-3.5" /></Btn>
        <Btn title="Horizontal rule" onClick={() => editor?.chain().focus().setHorizontalRule().run()}><Minus className="h-3.5 w-3.5" /></Btn>
        <Btn title="Insert table" onClick={addTable}><TableIcon className="h-3.5 w-3.5" /></Btn>
        <Btn title="Insert image" onClick={addImage}><ImageIcon className="h-3.5 w-3.5" /></Btn>
        <Btn title="Insert link" active={editor?.isActive("link")} onClick={addLink}><LinkIcon className="h-3.5 w-3.5" /></Btn>
      </div>

      {/* ── Find & Replace bar ── */}
      {showFind && (
        <div className="flex items-center gap-2 px-3 py-2 border-b border-yellow-200 dark:border-yellow-800 bg-yellow-50 dark:bg-yellow-900/20 z-10">
          <Search className="h-3.5 w-3.5 text-gray-400 shrink-0" />
          <input value={findVal} onChange={e => setFindVal(e.target.value)} placeholder="Find…"
            onKeyDown={e => e.key === "Enter" && doFind()}
            className="text-sm px-2 py-1 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800 w-40 outline-none focus:border-blue-400" />
          <span className="text-xs text-gray-400">→</span>
          <input value={replaceVal} onChange={e => setReplaceVal(e.target.value)} placeholder="Replace with…"
            className="text-sm px-2 py-1 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800 w-40 outline-none focus:border-blue-400" />
          <button type="button" onClick={() => doFind("prev")} className="text-xs px-2 py-1 rounded bg-gray-200 dark:bg-gray-700 hover:bg-gray-300">◀ Prev</button>
          <button type="button" onClick={() => doFind("next")} className="text-xs px-2 py-1 rounded bg-gray-200 dark:bg-gray-700 hover:bg-gray-300">Next ▶</button>
          <button type="button" onClick={doReplaceAll} className="text-xs px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white">Replace all</button>
          <button type="button" className="ml-auto" onClick={() => setShowFind(false)}><X className="h-4 w-4 text-gray-400 hover:text-gray-600" /></button>
        </div>
      )}

      {/* ── Editor area ── */}
      <div ref={editorRef} className="flex-1 overflow-auto bg-gray-100 dark:bg-gray-900 py-8 px-4" onClick={closeDrops}>
        <div
          className="mx-auto transition-all duration-200"
          style={{ width: `${zoom}%`, maxWidth: zoom > 100 ? "none" : "816px", minWidth: "400px" }}>
          <div className="bg-white dark:bg-gray-800 shadow-md rounded border border-gray-200 dark:border-gray-700 px-16 py-12 min-h-[1056px]">
            <EditorContent editor={editor} className="prose prose-sm dark:prose-invert max-w-none focus:outline-none [&_.ProseMirror]:outline-none [&_li[data-checked]]:list-none [&_li[data-checked=true]>label]:line-through [&_li[data-checked]>label>input]:mr-2" />
          </div>
        </div>
      </div>

      {/* ── Status bar (like Word/Docs) ── */}
      <div className="flex items-center justify-between px-4 py-1 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs text-gray-400 shrink-0">
        <div className="flex items-center gap-4">
          <span>{(editor?.storage.characterCount?.words?.() as number | undefined) ?? 0} words</span>
          <span className="hidden sm:inline">{(editor?.storage.characterCount?.characters?.() as number | undefined) ?? 0} characters</span>
          <span className="hidden md:inline text-gray-300 dark:text-gray-600">|</span>
          <span className="hidden md:inline">{getCurrentStyleLabel()}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden lg:block text-gray-300 dark:text-gray-600">Ctrl+B bold · Ctrl+I italic · Ctrl+U underline</span>
          <span className="text-blue-500 font-medium">Resurect</span>
        </div>
      </div>
    </div>
  );
}
