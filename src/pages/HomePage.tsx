import { useState, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useDocuments } from "@/hooks/useDocuments";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import {
  FileText, FileArchive, Image, Plus, Trash2, LogOut, FileUp,
  Loader2, ChevronRight, Search, Grid3x3, List,
  SortAsc, SortDesc, Moon, Sun, Star,
} from "lucide-react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";

const TYPE_ICON = {
  text: <FileText className="h-5 w-5 text-blue-500" />,
  pdf: <FileArchive className="h-5 w-5 text-red-500" />,
  image: <Image className="h-5 w-5 text-green-500" />,
};
const TYPE_LABEL = { text: "Document", pdf: "PDF", image: "Image" };

const TEMPLATES = [
  { label: "Blank", emoji: "📄", content: "", title: "Untitled document" },
  {
    label: "Resume", emoji: "👤", title: "My Resume",
    content: `<h1>Your Name</h1><p><em>your@email.com · (555) 000-0000 · City, State</em></p><hr/><h2>Summary</h2><p>A driven professional with expertise in…</p><h2>Experience</h2><h3>Job Title — Company</h3><p><em>Jan 2022 – Present</em></p><ul><li>Key achievement</li><li>Another achievement</li></ul><h2>Education</h2><h3>Degree — University</h3><p><em>Graduated 2021</em></p><h2>Skills</h2><p>Skill 1 · Skill 2 · Skill 3</p>`,
  },
  {
    label: "Invoice", emoji: "🧾", title: "Invoice #001",
    content: `<h1>INVOICE</h1><p><strong>Invoice #:</strong> 001 &nbsp; <strong>Date:</strong> ${new Date().toLocaleDateString()}</p><hr/><p><strong>Bill To:</strong><br/>Client Name<br/>client@email.com</p><p><strong>From:</strong><br/>Your Name<br/>your@email.com</p><h2>Services</h2><table><tbody><tr><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr><tr><td>Service Item</td><td>1</td><td>$500</td><td>$500</td></tr></tbody></table><p><br/><strong>Total Due: $500</strong></p><p><em>Payment due within 30 days. Thank you!</em></p>`,
  },
  {
    label: "Meeting Notes", emoji: "📋", title: "Meeting Notes",
    content: `<h1>Meeting Notes</h1><p><strong>Date:</strong> ${new Date().toLocaleDateString()} &nbsp; <strong>Attendees:</strong> </p><h2>Agenda</h2><ul><li>Topic 1</li><li>Topic 2</li></ul><h2>Discussion</h2><p></p><h2>Action Items</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"/></label><div>Action item 1 — Owner</div></li></ul><h2>Next Meeting</h2><p></p>`,
  },
  {
    label: "To-Do List", emoji: "✅", title: "To-Do List",
    content: `<h1>To-Do List</h1><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"/></label><div>First task</div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"/></label><div>Second task</div></li></ul>`,
  },
  {
    label: "Letter", emoji: "✉️", title: "Letter",
    content: `<p>${new Date().toLocaleDateString()}</p><br/><p>Dear [Recipient],</p><br/><p>I am writing to you regarding…</p><br/><p>Sincerely,</p><br/><p><strong>[Your Name]</strong></p>`,
  },
  {
    label: "Report", emoji: "📊", title: "Project Report",
    content: `<h1>Project Report</h1><p><strong>Date:</strong> ${new Date().toLocaleDateString()} &nbsp; <strong>Prepared by:</strong> </p><hr/><h2>Executive Summary</h2><p>Brief overview of the project and key outcomes.</p><h2>Background</h2><p></p><h2>Findings</h2><p></p><h2>Recommendations</h2><ul><li>Recommendation 1</li><li>Recommendation 2</li></ul><h2>Conclusion</h2><p></p>`,
  },
  {
    label: "Proposal", emoji: "💼", title: "Business Proposal",
    content: `<h1>Business Proposal</h1><p><strong>Prepared for:</strong> [Client Name]<br/><strong>Date:</strong> ${new Date().toLocaleDateString()}</p><hr/><h2>Overview</h2><p>We propose to deliver…</p><h2>Scope of Work</h2><ul><li>Deliverable 1</li><li>Deliverable 2</li></ul><h2>Timeline</h2><p></p><h2>Pricing</h2><table><tbody><tr><th>Service</th><th>Cost</th></tr><tr><td>Item 1</td><td>$0</td></tr></tbody></table><h2>Terms</h2><p></p>`,
  },
  {
    label: "Contract", emoji: "📜", title: "Service Contract",
    content: `<h1>Service Contract</h1><p>This agreement is entered into as of ${new Date().toLocaleDateString()} between <strong>[Party A]</strong> and <strong>[Party B]</strong>.</p><h2>1. Services</h2><p>Party A agrees to provide the following services:</p><ul><li>Service 1</li><li>Service 2</li></ul><h2>2. Payment</h2><p>Party B agrees to pay $[Amount] within [X] days of invoice.</p><h2>3. Term</h2><p>This contract begins on [Start Date] and ends on [End Date].</p><h2>4. Signatures</h2><p>Party A: ______________ &nbsp;&nbsp; Party B: ______________</p>`,
  },
  {
    label: "Essay", emoji: "📝", title: "Essay",
    content: `<h1>Essay Title</h1><p><em>Author · Course · Date</em></p><h2>Introduction</h2><p>Begin with a hook. State your thesis: [your main argument here].</p><h2>Body Paragraph 1</h2><p>Topic sentence. Supporting evidence. Analysis.</p><h2>Body Paragraph 2</h2><p>Topic sentence. Supporting evidence. Analysis.</p><h2>Conclusion</h2><p>Restate thesis. Summarize key points. Closing thought.</p><h2>References</h2><ul><li>Source 1</li><li>Source 2</li></ul>`,
  },
  {
    label: "Budget", emoji: "💰", title: "Budget Planner",
    content: `<h1>Budget Planner</h1><p><strong>Month:</strong> ${new Date().toLocaleString("default", { month: "long", year: "numeric" })}</p><h2>Income</h2><table><tbody><tr><th>Source</th><th>Amount</th></tr><tr><td>Salary</td><td>$0</td></tr></tbody></table><h2>Expenses</h2><table><tbody><tr><th>Category</th><th>Budgeted</th><th>Actual</th></tr><tr><td>Rent</td><td>$0</td><td>$0</td></tr><tr><td>Food</td><td>$0</td><td>$0</td></tr><tr><td>Transport</td><td>$0</td><td>$0</td></tr></tbody></table><h2>Summary</h2><p><strong>Total Income:</strong> $0 &nbsp; <strong>Total Expenses:</strong> $0 &nbsp; <strong>Balance:</strong> $0</p>`,
  },
  {
    label: "Press Release", emoji: "📰", title: "Press Release",
    content: `<p><strong>FOR IMMEDIATE RELEASE</strong></p><p><em>Contact: [Name] | [Email] | [Phone]</em></p><h1>[HEADLINE: Company/Organization Announces ...]</h1><p><strong>[City, Date]</strong> — [Company name] today announced [key news in one sentence].</p><p>[Second paragraph: more context and details about the announcement.]</p><p>"[Quote from key spokesperson]," said [Name], [Title] of [Company].</p><p>[Additional background or supporting information.]</p><p><strong>About [Company]</strong></p><p>[One paragraph boilerplate about the company.]</p><p>###</p>`,
  },
];

export function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { documents, isLoading, createDoc, deleteDoc } = useDocuments();
  const [creating, setCreating] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [sortAsc, setSortAsc] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [starred, setStarred] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("resurect-starred") ?? "[]")); } catch { return new Set(); }
  });

  function toggleDark() {
    document.documentElement.classList.toggle("dark");
    setDark(v => !v);
  }

  function toggleStar(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    setStarred(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      localStorage.setItem("resurect-starred", JSON.stringify([...next]));
      return next;
    });
  }

  async function newDoc(content = "", title = "Untitled document") {
    setCreating(true);
    try {
      const doc = await createDoc.mutateAsync("text");
      if (content || title !== "Untitled document") {
        await supabase.from("resurect_documents").update({ content, title }).eq("id", doc.id);
      }
      navigate(`/doc/${doc.id}`);
    } catch { toast.error("Could not create document"); }
    finally { setCreating(false); }
  }

  const uploadFile = useCallback(async (file: File) => {
    if (!user) return;
    setCreating(true);
    try {
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      const isImage = file.type.startsWith("image/");
      const isDocx = /\.(docx|doc)$/i.test(file.name);
      const type: "text" | "pdf" | "image" = isPdf ? "pdf" : isImage ? "image" : "text";
      const title = file.name.replace(/\.[^.]+$/, "");
      if (isDocx) {
        // Create text doc and let EditorPage handle the DOCX conversion
        const path = `${user.id}/${Date.now()}-${file.name}`;
        await supabase.storage.from("resurect-files").upload(path, file);
        const { data, error } = await supabase.from("resurect_documents")
          .insert({ title, type: "text", content: "", word_count: 0, storage_path: path, user_id: user.id })
          .select().single();
        if (error) throw error;
        navigate(`/doc/${data.id}`);
        return;
      }
      const path = `${user.id}/${Date.now()}-${file.name}`;
      const { error: uploadError } = await supabase.storage.from("resurect-files").upload(path, file);
      if (uploadError) throw uploadError;
      const { data, error } = await supabase.from("resurect_documents")
        .insert({ title, type, content: "", word_count: 0, storage_path: path, user_id: user.id })
        .select().single();
      if (error) throw error;
      navigate(`/doc/${data.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not open file");
    } finally { setCreating(false); }
  }, [user, navigate]);

  async function handleFileOpen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) await uploadFile(file);
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void uploadFile(file);
  }

  async function confirmDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (deleteConfirm === id) {
      await deleteDoc.mutateAsync(id);
      setDeleteConfirm(null);
      toast.success("Deleted");
    } else {
      setDeleteConfirm(id);
      setTimeout(() => setDeleteConfirm(null), 3000);
    }
  }

  const filtered = (documents ?? [])
    .filter(d => !search || d.title.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      const diff = new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
      return sortAsc ? -diff : diff;
    });

  const starredDocs = filtered.filter(d => starred.has(d.id));
  const recentDocs = filtered.filter(d => !starred.has(d.id));

  function DocCard({ doc }: { doc: (typeof documents)[0] }) {
    const isDeleting = deleteConfirm === doc.id;
    const isStarred = starred.has(doc.id);
    const shared = doc.user_id !== user?.id;
    if (viewMode === "list") {
      return (
        <div className="group flex items-center gap-3 px-4 py-3 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 hover:border-blue-300 dark:hover:border-blue-600 hover:shadow-sm cursor-pointer transition-all"
          onClick={() => navigate(`/doc/${doc.id}`)}>
          <div className="shrink-0">{TYPE_ICON[doc.type]}</div>
          <div className="flex-1 min-w-0">
            <span className={cn("font-medium text-sm text-gray-900 dark:text-white truncate block", !doc.title && "italic text-gray-400")}>
              {doc.title || "Untitled"}{shared && <span className="ml-1.5 text-[10px] font-semibold text-emerald-600">Shared</span>}
            </span>
            <span className="text-xs text-gray-400">{TYPE_LABEL[doc.type]}{doc.word_count > 0 ? ` · ${doc.word_count} words` : ""} · {formatDistanceToNow(new Date(doc.updated_at), { addSuffix: true })}</span>
          </div>
          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <button onClick={(e) => toggleStar(doc.id, e)}
              className={cn("p-1.5 rounded-lg transition-colors", isStarred ? "text-amber-400" : "text-gray-300 hover:text-amber-400")}>
              <Star className="h-3.5 w-3.5" fill={isStarred ? "currentColor" : "none"} />
            </button>
            <button hidden={shared} onClick={(e) => void confirmDelete(doc.id, e)}
              className={cn("p-1.5 rounded-lg transition-colors", isDeleting ? "bg-red-100 text-red-600" : "text-gray-300 hover:text-red-500")}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            {isDeleting && <span className="text-xs text-red-500 font-medium">click again</span>}
          </div>
          <ChevronRight className="h-4 w-4 text-gray-300 dark:text-gray-600 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
        </div>
      );
    }
    return (
      <div className="group relative bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 hover:border-blue-300 dark:hover:border-blue-600 hover:shadow-lg cursor-pointer transition-all"
        onClick={() => navigate(`/doc/${doc.id}`)}>
        <div className="h-28 bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-700 dark:to-gray-800 rounded-t-xl flex items-center justify-center border-b border-gray-200 dark:border-gray-700">
          <span className="text-5xl opacity-30">{doc.type === "pdf" ? "📄" : doc.type === "image" ? "🖼" : "📝"}</span>
        </div>
        <div className="p-3">
          <h3 className={cn("font-medium text-sm text-gray-900 dark:text-white truncate mb-1", !doc.title && "text-gray-400 italic")}>
            {doc.title || "Untitled"}{shared && <span className="ml-1.5 text-[10px] font-semibold text-emerald-600">Shared</span>}
          </h3>
          <div className="flex items-center gap-1.5">
            {TYPE_ICON[doc.type]}
            <span className="text-xs text-gray-400">{formatDistanceToNow(new Date(doc.updated_at), { addSuffix: true })}</span>
          </div>
          {doc.word_count > 0 && <p className="text-xs text-gray-400 mt-0.5">{doc.word_count} words</p>}
        </div>
        <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <button onClick={(e) => toggleStar(doc.id, e)}
            className={cn("p-1.5 bg-white dark:bg-gray-700 rounded-lg shadow border border-gray-200 dark:border-gray-600 transition-colors", isStarred ? "text-amber-400" : "hover:text-amber-400 text-gray-400")}>
            <Star className="h-3.5 w-3.5" fill={isStarred ? "currentColor" : "none"} />
          </button>
          <button hidden={shared} onClick={(e) => void confirmDelete(doc.id, e)}
            className={cn("p-1.5 bg-white dark:bg-gray-700 rounded-lg shadow border border-gray-200 dark:border-gray-600 transition-colors", isDeleting ? "bg-red-100 dark:bg-red-900 text-red-600 border-red-300" : "hover:text-red-500 text-gray-400")}>
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
        {isDeleting && (
          <div className="absolute bottom-2 right-2 text-xs text-red-500 font-medium bg-white dark:bg-gray-800 px-2 py-0.5 rounded-full border border-red-200">
            click again to delete
          </div>
        )}
      </div>
    );
  }

  const gridCls = viewMode === "grid"
    ? "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4"
    : "flex flex-col gap-2";

  return (
    <div className={cn("min-h-screen", dark ? "dark bg-gray-950" : "bg-[#f1f3f4]")}
      onDragOver={e => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}>

      {/* Drag overlay */}
      {dragOver && (
        <div className="fixed inset-0 z-50 bg-blue-500/20 backdrop-blur-sm flex items-center justify-center pointer-events-none">
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl p-10 text-center border-2 border-blue-500 border-dashed">
            <div className="text-5xl mb-4">📂</div>
            <p className="text-lg font-bold text-blue-600">Drop file to open</p>
            <p className="text-sm text-gray-400 mt-1">PDF, Word, images supported</p>
          </div>
        </div>
      )}

      {/* ── Header ── */}
      <header className="sticky top-0 z-30 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 px-5 h-14 flex items-center justify-between shadow-sm">
        <div className="flex items-center gap-3">
          <img src="/favicon-logo.webp" alt="Resurect" className="h-8 w-auto" />
          <span className="font-black text-xl text-gray-900 dark:text-white tracking-tight">Resurect</span>
          <span className="text-[9px] bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">by GODTech</span>
        </div>
        <div className="flex-1 max-w-sm mx-6 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search documents…"
            className="w-full pl-9 pr-3 py-1.5 text-sm bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl outline-none focus:border-blue-400 focus:bg-white dark:focus:bg-gray-700 transition-colors" />
        </div>
        <div className="flex items-center gap-2">
          <button onClick={toggleDark} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors text-gray-500 dark:text-gray-400">
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <span className="text-sm text-gray-500 dark:text-gray-400 hidden md:block">{user?.email?.split("@")[0]}</span>
          <button onClick={() => supabase.auth.signOut()}
            className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors px-2 py-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800">
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-5 py-8">
        {/* ── Create / Upload bar ── */}
        <div className="flex flex-wrap items-center gap-3 mb-8">
          <button disabled={creating} onClick={() => void newDoc()}
            className="flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl text-sm font-semibold transition-colors shadow-sm">
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            New document
          </button>
          <button disabled={creating} onClick={() => fileRef.current?.click()}
            className="flex items-center gap-2 px-4 py-2.5 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-xl text-sm font-semibold transition-colors shadow-sm">
            <FileUp className="h-4 w-4 text-blue-500" /> Open / Upload
          </button>
          <input ref={fileRef} type="file" accept=".pdf,.docx,.doc,image/*,.txt,.md" className="hidden" onChange={(e) => void handleFileOpen(e)} />
          <div className="text-xs text-gray-400 dark:text-gray-500 hidden sm:block">or drag & drop a file anywhere</div>
          <div className="flex-1" />
          <div className="flex items-center gap-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-1">
            <button onClick={() => setViewMode("grid")}
              className={cn("p-1.5 rounded-lg transition-colors", viewMode === "grid" ? "bg-blue-100 dark:bg-blue-900 text-blue-600" : "text-gray-400 hover:text-gray-600")}>
              <Grid3x3 className="h-4 w-4" />
            </button>
            <button onClick={() => setViewMode("list")}
              className={cn("p-1.5 rounded-lg transition-colors", viewMode === "list" ? "bg-blue-100 dark:bg-blue-900 text-blue-600" : "text-gray-400 hover:text-gray-600")}>
              <List className="h-4 w-4" />
            </button>
          </div>
          <button onClick={() => setSortAsc(v => !v)}
            className="flex items-center gap-1 px-3 py-2 text-xs font-medium text-gray-500 dark:text-gray-400 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
            {sortAsc ? <SortAsc className="h-3.5 w-3.5" /> : <SortDesc className="h-3.5 w-3.5" />}
            {sortAsc ? "Oldest" : "Newest"}
          </button>
        </div>

        {/* ── Features banner ── */}
        <div className="mb-8 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { icon: "🔄", label: "Doc Revival", desc: "Restore faded and damaged pages", to: "/restore", color: "from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 border-green-200 dark:border-green-800" },
            { icon: "🤖", label: "AI Assist", desc: "Rewrite, summarize, translate", color: "from-purple-50 to-violet-50 dark:from-purple-900/20 dark:to-violet-900/20 border-purple-200 dark:border-purple-800" },
            { icon: "📄", label: "PDF Editor", desc: "Annotate, draw, sign, extract", color: "from-red-50 to-orange-50 dark:from-red-900/20 dark:to-orange-900/20 border-red-200 dark:border-red-800" },
            { icon: "✏️", label: "Rich Editor", desc: "Word-level power, Docs simplicity", color: "from-blue-50 to-sky-50 dark:from-blue-900/20 dark:to-sky-900/20 border-blue-200 dark:border-blue-800" },
          ].map(f => (
            <div key={f.label} onClick={() => f.to && navigate(f.to)} role={f.to ? "button" : undefined} tabIndex={f.to ? 0 : undefined}
              onKeyDown={(e) => { if (e.key === "Enter" && f.to) navigate(f.to); }}
              className={cn(f.to && "cursor-pointer hover:shadow-md", "bg-gradient-to-br rounded-xl border p-3 flex items-start gap-2.5", f.color)}>
              <span className="text-xl">{f.icon}</span>
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-white">{f.label}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400 leading-tight">{f.desc}</p>
              </div>
            </div>
          ))}
        </div>

        {/* ── Templates ── */}
        <div className="mb-10">
          <h2 className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest mb-3">Start from a template</h2>
          <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-12 gap-2">
            {TEMPLATES.map((t) => (
              <button key={t.label} disabled={creating} onClick={() => void newDoc(t.content, t.title)}
                className="flex flex-col items-center gap-1 p-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-blue-400 dark:hover:border-blue-500 hover:shadow-md rounded-xl text-[11px] text-gray-700 dark:text-gray-300 transition-all group">
                <span className="text-xl group-hover:scale-110 transition-transform">{t.emoji}</span>
                <span className="font-medium leading-tight text-center">{t.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* ── Documents ── */}
        {isLoading ? (
          <div className="flex items-center justify-center py-20 text-gray-400"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : filtered.length === 0 && search ? (
          <div className="text-center py-16 text-gray-400">
            <div className="text-4xl mb-3">🔍</div>
            <p className="font-medium">No documents match "{search}"</p>
            <button onClick={() => setSearch("")} className="mt-3 text-sm text-blue-500 hover:underline">Clear search</button>
          </div>
        ) : documents.length === 0 ? (
          <div className="text-center py-20 text-gray-400 bg-white dark:bg-gray-800 rounded-2xl border-2 border-dashed border-gray-200 dark:border-gray-700">
            <div className="text-5xl mb-4">📂</div>
            <p className="font-semibold text-gray-600 dark:text-gray-300 text-lg">No documents yet</p>
            <p className="text-sm mt-1">Create a document or drag & drop a file to get started.</p>
            <button disabled={creating} onClick={() => void newDoc()}
              className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-semibold hover:bg-blue-700 transition-colors">
              <Plus className="h-4 w-4" /> Create first document
            </button>
          </div>
        ) : (
          <>
            {starredDocs.length > 0 && (
              <div className="mb-8">
                <h2 className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest mb-3 flex items-center gap-1.5">
                  <Star className="h-3 w-3 text-amber-400" fill="currentColor" /> Starred
                </h2>
                <div className={gridCls}>
                  {starredDocs.map(doc => <DocCard key={doc.id} doc={doc} />)}
                </div>
              </div>
            )}
            <div>
              <h2 className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest mb-3">
                {starredDocs.length > 0 ? "Recent" : "Documents"} {search && `· "${search}"`}
              </h2>
              {recentDocs.length === 0 && starredDocs.length > 0 ? (
                <p className="text-sm text-gray-400">All documents are starred.</p>
              ) : (
                <div className={gridCls}>
                  {recentDocs.map(doc => <DocCard key={doc.id} doc={doc} />)}
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
