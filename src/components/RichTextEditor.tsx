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
  Bold, Italic, Underline as UIcon, Heading1, Heading2, Heading3,
  List, ListOrdered, Quote, Code, Minus, Undo2, Redo2,
  AlignLeft, AlignCenter, AlignRight, AlignJustify,
  Table as TableIcon, Image as ImageIcon, Link as LinkIcon,
  Strikethrough, Highlighter, Subscript as SubIcon, Superscript as SupIcon,
  CheckSquare, Indent, Outdent, RemoveFormatting, Search, X, ChevronDown,
  Heading4,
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
];

const SIZES = ["8","9","10","11","12","14","16","18","20","24","28","32","36","48","60","72","96"];

const HIGHLIGHT_COLORS = ["#ffeb3b","#ff9800","#f44336","#e91e63","#9c27b0","#2196f3","#4caf50","#00bcd4","#ffffff"];

function Btn({ onClick, active, title, children, disabled, className }: {
  onClick?: () => void; active?: boolean; title: string; children: React.ReactNode;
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
      Placeholder.configure({ placeholder: "Start writing… or type / for commands" }),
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
      const style = (ed.view.state.selection.$anchor.parent as { attrs?: { style?: string } }).attrs?.style ?? "";
      const match = /font-size:\s*([\d.]+)/.exec(attrs.fontSize ?? style);
      if (match) setCurrentSize(match[1]);
    },
  });

  useEffect(() => {
    if (editor && content && editor.isEmpty) editor.commands.setContent(content);
  }, [editor, content]);

  // Find & replace
  function doFind(dir: "next" | "prev" = "next") {
    if (!findVal || !editor) return;
    const html = editor.getHTML();
    const regex = new RegExp(findVal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    const matches = [...html.matchAll(regex)];
    if (!matches.length) { window.alert(`"${findVal}" not found.`); return; }
    // Highlight all — basic implementation using browser find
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

  function setFont(family: string) {
    setCurrentFont(family);
    setShowFontDrop(false);
    if (family) editor?.chain().focus().setFontFamily(family).run();
    else editor?.chain().focus().unsetFontFamily().run();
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

  if (!editable) return (
    <div className="prose prose-sm dark:prose-invert max-w-none px-12 py-10">
      <EditorContent editor={editor} />
    </div>
  );

  const fontLabel = FONTS.find(f => f.value === currentFont)?.label ?? "Font";

  return (
    <div className="flex flex-col h-full">
      {/* ── Toolbar row 1: history, font, size, colors ── */}
      <div className="flex flex-wrap items-center gap-0.5 px-3 py-1.5 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50 sticky top-0 z-10">
        <Btn title="Undo (Ctrl+Z)" disabled={!editor?.can().undo()} onClick={() => editor?.chain().focus().undo().run()}><Undo2 className="h-3.5 w-3.5" /></Btn>
        <Btn title="Redo (Ctrl+Y)" disabled={!editor?.can().redo()} onClick={() => editor?.chain().focus().redo().run()}><Redo2 className="h-3.5 w-3.5" /></Btn>
        <Sep />

        {/* Font family */}
        <div className="relative">
          <button type="button" onClick={() => { setShowFontDrop(v => !v); setShowSizeDrop(false); }}
            className="h-7 px-2 rounded flex items-center gap-1 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-600 min-w-[90px]">
            <span className="truncate max-w-[70px]">{fontLabel}</span>
            <ChevronDown className="h-3 w-3 shrink-0" />
          </button>
          {showFontDrop && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg py-1 min-w-[160px]">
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

        {/* Font size */}
        <div className="relative ml-1">
          <button type="button" onClick={() => { setShowSizeDrop(v => !v); setShowFontDrop(false); }}
            className="h-7 px-2 rounded flex items-center gap-1 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-600 w-[52px]">
            <span>{currentSize}</span>
            <ChevronDown className="h-3 w-3 shrink-0" />
          </button>
          {showSizeDrop && (
            <div className="absolute top-8 left-0 z-50 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg py-1 max-h-48 overflow-y-auto min-w-[60px]">
              {SIZES.map(s => (
                <button key={s} type="button" onClick={() => setFontSize(s)}
                  className={cn("w-full text-left px-3 py-1 text-sm hover:bg-gray-100 dark:hover:bg-gray-700", s === currentSize && "text-blue-600 font-medium")}>
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
        <Sep />

        {/* Text color */}
        <label title="Text color" className="relative h-7 w-7 rounded flex items-center justify-center hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer">
          <span className="text-xs font-bold" style={{ color: editor?.getAttributes("textStyle").color ?? "#000" }}>A</span>
          <input type="color" className="absolute opacity-0 inset-0 w-full h-full cursor-pointer"
            onChange={e => editor?.chain().focus().setColor(e.target.value).run()} />
        </label>

        {/* Highlight color */}
        <div className="relative group">
          <Btn title="Highlight color" onClick={() => editor?.chain().focus().toggleHighlight({ color: "#ffeb3b" }).run()} active={editor?.isActive("highlight")}>
            <Highlighter className="h-3.5 w-3.5" />
          </Btn>
          <div className="absolute top-8 left-0 z-50 hidden group-hover:flex flex-wrap gap-1 p-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg w-[108px]">
            {HIGHLIGHT_COLORS.map(c => (
              <button key={c} type="button" title={c}
                onClick={() => editor?.chain().focus().toggleHighlight({ color: c }).run()}
                className="w-6 h-6 rounded border border-gray-300 dark:border-gray-600"
                style={{ background: c }} />
            ))}
          </div>
        </div>

        <Btn title="Clear formatting" onClick={() => editor?.chain().focus().clearNodes().unsetAllMarks().run()}><RemoveFormatting className="h-3.5 w-3.5" /></Btn>
        <Sep />

        {/* Headings */}
        <Btn title="Heading 1" active={editor?.isActive("heading", { level: 1 })} onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}><Heading1 className="h-3.5 w-3.5" /></Btn>
        <Btn title="Heading 2" active={editor?.isActive("heading", { level: 2 })} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}><Heading2 className="h-3.5 w-3.5" /></Btn>
        <Btn title="Heading 3" active={editor?.isActive("heading", { level: 3 })} onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}><Heading3 className="h-3.5 w-3.5" /></Btn>
        <Btn title="Heading 4" active={editor?.isActive("heading", { level: 4 })} onClick={() => editor?.chain().focus().toggleHeading({ level: 4 }).run()}><Heading4 className="h-3.5 w-3.5" /></Btn>
        <Sep />

        {/* Find & replace */}
        <Btn title="Find & Replace (Ctrl+H)" active={showFind} onClick={() => setShowFind(v => !v)}><Search className="h-3.5 w-3.5" /></Btn>
        {onExportPdf && (
          <Btn title="Export as PDF" onClick={triggerExportPdf} className="text-xs px-2 font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30 w-auto">PDF</Btn>
        )}
      </div>

      {/* ── Toolbar row 2: inline formatting ── */}
      <div className="flex flex-wrap items-center gap-0.5 px-3 py-1 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/30">
        <Btn title="Bold (Ctrl+B)" active={editor?.isActive("bold")} onClick={() => editor?.chain().focus().toggleBold().run()}><Bold className="h-3.5 w-3.5" /></Btn>
        <Btn title="Italic (Ctrl+I)" active={editor?.isActive("italic")} onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic className="h-3.5 w-3.5" /></Btn>
        <Btn title="Underline (Ctrl+U)" active={editor?.isActive("underline")} onClick={() => editor?.chain().focus().toggleUnderline().run()}><UIcon className="h-3.5 w-3.5" /></Btn>
        <Btn title="Strikethrough" active={editor?.isActive("strike")} onClick={() => editor?.chain().focus().toggleStrike().run()}><Strikethrough className="h-3.5 w-3.5" /></Btn>
        <Btn title="Subscript" active={editor?.isActive("subscript")} onClick={() => editor?.chain().focus().toggleSubscript().run()}><SubIcon className="h-3.5 w-3.5" /></Btn>
        <Btn title="Superscript" active={editor?.isActive("superscript")} onClick={() => editor?.chain().focus().toggleSuperscript().run()}><SupIcon className="h-3.5 w-3.5" /></Btn>
        <Sep />
        <Btn title="Bullet list" active={editor?.isActive("bulletList")} onClick={() => editor?.chain().focus().toggleBulletList().run()}><List className="h-3.5 w-3.5" /></Btn>
        <Btn title="Ordered list" active={editor?.isActive("orderedList")} onClick={() => editor?.chain().focus().toggleOrderedList().run()}><ListOrdered className="h-3.5 w-3.5" /></Btn>
        <Btn title="Task list" active={editor?.isActive("taskList")} onClick={() => editor?.chain().focus().toggleTaskList().run()}><CheckSquare className="h-3.5 w-3.5" /></Btn>
        <Btn title="Blockquote" active={editor?.isActive("blockquote")} onClick={() => editor?.chain().focus().toggleBlockquote().run()}><Quote className="h-3.5 w-3.5" /></Btn>
        <Btn title="Code block" active={editor?.isActive("codeBlock")} onClick={() => editor?.chain().focus().toggleCodeBlock().run()}><Code className="h-3.5 w-3.5" /></Btn>
        <Btn title="Horizontal rule" onClick={() => editor?.chain().focus().setHorizontalRule().run()}><Minus className="h-3.5 w-3.5" /></Btn>
        <Sep />
        <Btn title="Align left" active={editor?.isActive({ textAlign: "left" })} onClick={() => editor?.chain().focus().setTextAlign("left").run()}><AlignLeft className="h-3.5 w-3.5" /></Btn>
        <Btn title="Align center" active={editor?.isActive({ textAlign: "center" })} onClick={() => editor?.chain().focus().setTextAlign("center").run()}><AlignCenter className="h-3.5 w-3.5" /></Btn>
        <Btn title="Align right" active={editor?.isActive({ textAlign: "right" })} onClick={() => editor?.chain().focus().setTextAlign("right").run()}><AlignRight className="h-3.5 w-3.5" /></Btn>
        <Btn title="Justify" active={editor?.isActive({ textAlign: "justify" })} onClick={() => editor?.chain().focus().setTextAlign("justify").run()}><AlignJustify className="h-3.5 w-3.5" /></Btn>
        <Sep />
        <Btn title="Indent" onClick={() => editor?.chain().focus().sinkListItem("listItem").run()}><Indent className="h-3.5 w-3.5" /></Btn>
        <Btn title="Outdent" onClick={() => editor?.chain().focus().liftListItem("listItem").run()}><Outdent className="h-3.5 w-3.5" /></Btn>
        <Sep />
        <Btn title="Insert table" onClick={addTable}><TableIcon className="h-3.5 w-3.5" /></Btn>
        <Btn title="Insert image" onClick={addImage}><ImageIcon className="h-3.5 w-3.5" /></Btn>
        <Btn title="Insert link" active={editor?.isActive("link")} onClick={addLink}><LinkIcon className="h-3.5 w-3.5" /></Btn>
      </div>

      {/* ── Find & Replace bar ── */}
      {showFind && (
        <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-200 dark:border-gray-700 bg-yellow-50 dark:bg-yellow-900/20">
          <Search className="h-3.5 w-3.5 text-gray-400 shrink-0" />
          <input value={findVal} onChange={e => setFindVal(e.target.value)} placeholder="Find…"
            onKeyDown={e => e.key === "Enter" && doFind()}
            className="text-sm px-2 py-1 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800 w-40 outline-none focus:border-blue-400" />
          <input value={replaceVal} onChange={e => setReplaceVal(e.target.value)} placeholder="Replace with…"
            className="text-sm px-2 py-1 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800 w-40 outline-none focus:border-blue-400" />
          <button type="button" onClick={() => doFind("prev")} className="text-xs px-2 py-1 rounded bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600">◀ Prev</button>
          <button type="button" onClick={() => doFind("next")} className="text-xs px-2 py-1 rounded bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600">Next ▶</button>
          <button type="button" onClick={doReplaceAll} className="text-xs px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white">Replace all</button>
          <button type="button" onClick={() => setShowFind(false)}><X className="h-4 w-4 text-gray-400 hover:text-gray-600" /></button>
        </div>
      )}

      {/* ── Editor area — Google Docs / Word style ── */}
      <div ref={editorRef} className="flex-1 overflow-auto bg-gray-100 dark:bg-gray-900 py-8 px-4" onClick={() => { setShowFontDrop(false); setShowSizeDrop(false); }}>
        <div className="mx-auto max-w-[816px] bg-white dark:bg-gray-800 shadow-sm rounded border border-gray-200 dark:border-gray-700 px-16 py-12 min-h-[1056px]">
          <EditorContent editor={editor} className="prose prose-sm dark:prose-invert max-w-none focus:outline-none [&_.ProseMirror]:outline-none [&_li[data-checked]]:list-none [&_li[data-checked=true]>label]:line-through [&_li[data-checked]>label>input]:mr-2" />
        </div>
      </div>

      {/* ── Footer ── */}
      <div className="flex items-center justify-between px-4 py-1.5 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs text-gray-400 shrink-0">
        <span>{(editor?.storage.characterCount?.words?.() as number | undefined) ?? 0} words · {(editor?.storage.characterCount?.characters?.() as number | undefined) ?? 0} characters</span>
        <span className="hidden sm:block text-gray-300 dark:text-gray-600">Ctrl+B bold · Ctrl+I italic · Ctrl+H find & replace</span>
        <span>Resurect</span>
      </div>
    </div>
  );
}
