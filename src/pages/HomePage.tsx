import { useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useDocuments } from "@/hooks/useDocuments";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import {
  FileText, FileArchive, Image, Plus, Trash2, LogOut, FileUp,
  Loader2, Clock, Sparkles, RefreshCw, ChevronRight,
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
];

export function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { documents, isLoading, createDoc, deleteDoc } = useDocuments();
  const [creating, setCreating] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));

  function toggleDark() {
    document.documentElement.classList.toggle("dark");
    setDark(v => !v);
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

  async function handleFileOpen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setCreating(true);
    try {
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      const isImage = file.type.startsWith("image/");
      const type: "text" | "pdf" | "image" = isPdf ? "pdf" : isImage ? "image" : "text";
      const title = file.name.replace(/\.[^.]+$/, "");
      const path = `${user!.id}/${Date.now()}-${file.name}`;
      const { error: uploadError } = await supabase.storage.from("resurect-files").upload(path, file);
      if (uploadError) throw uploadError;
      const { data, error } = await supabase.from("resurect_documents")
        .insert({ title, type, content: "", word_count: 0, storage_path: path, user_id: user!.id })
        .select().single();
      if (error) throw error;
      navigate(`/doc/${data.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not open file");
    } finally { setCreating(false); }
  }

  return (
    <div className={cn("min-h-screen", dark ? "dark bg-gray-950" : "bg-[#f8f9fa]")}>
      {/* ── Header ── */}
      <header className="sticky top-0 z-30 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 px-6 h-14 flex items-center justify-between shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-gradient-to-br from-blue-500 to-blue-700 rounded-lg flex items-center justify-center shadow">
            <RefreshCw className="h-4 w-4 text-white" />
          </div>
          <span className="font-bold text-lg text-gray-900 dark:text-white tracking-tight">Resurect</span>
          <span className="text-[10px] bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded-full font-semibold uppercase tracking-wider">Beta</span>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={toggleDark} className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">
            {dark ? "☀️ Light" : "🌙 Dark"}
          </button>
          <span className="text-sm text-gray-500 dark:text-gray-400 hidden sm:block">{user?.email}</span>
          <button onClick={() => supabase.auth.signOut()}
            className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-10">
        {/* ── Hero ── */}
        <div className="mb-10">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-1">Your documents</h1>
          <p className="text-gray-500 dark:text-gray-400 text-sm">Word + Acrobat + Google Docs — in one place, with what all three are missing.</p>
        </div>

        {/* ── Create bar ── */}
        <div className="flex flex-wrap gap-3 mb-8">
          <button disabled={creating} onClick={() => void newDoc()}
            className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl text-sm font-semibold transition-colors shadow-sm">
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            New document
          </button>
          <button disabled={creating} onClick={() => fileRef.current?.click()}
            className="flex items-center gap-2 px-4 py-2.5 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-xl text-sm font-semibold transition-colors shadow-sm">
            <FileUp className="h-4 w-4" /> Open file
          </button>
          <input ref={fileRef} type="file" accept=".pdf,.docx,.doc,image/*" className="hidden" onChange={(e) => void handleFileOpen(e)} />
        </div>

        {/* ── Unique features banner ── */}
        <div className="mb-10 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { icon: "🔄", label: "Doc Revival", desc: "Restore old damaged docs" },
            { icon: "🤖", label: "AI Assist", desc: "Rewrite, summarize, translate" },
            { icon: "📄", label: "PDF Editor", desc: "Acrobat-level editing" },
            { icon: "📝", label: "Rich Editor", desc: "Word-level formatting" },
          ].map(f => (
            <div key={f.label} className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-3 flex items-start gap-2.5 hover:border-blue-300 dark:hover:border-blue-600 transition-colors">
              <span className="text-xl">{f.icon}</span>
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-white">{f.label}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">{f.desc}</p>
              </div>
            </div>
          ))}
        </div>

        {/* ── Templates ── */}
        <div className="mb-10">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider">Start from a template</h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {TEMPLATES.map((t) => (
              <button key={t.label} disabled={creating} onClick={() => void newDoc(t.content, t.title)}
                className="flex flex-col items-center gap-1.5 p-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-blue-400 dark:hover:border-blue-500 hover:shadow-md rounded-xl text-xs text-gray-700 dark:text-gray-300 transition-all">
                <span className="text-2xl">{t.emoji}</span>
                <span className="font-medium">{t.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* ── Documents grid ── */}
        <div>
          <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-4">Recent documents</h2>
          {isLoading ? (
            <div className="flex items-center justify-center py-20 text-gray-400"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : documents.length === 0 ? (
            <div className="text-center py-20 text-gray-400 bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700">
              <div className="text-5xl mb-4">📄</div>
              <p className="font-semibold text-gray-600 dark:text-gray-300">No documents yet</p>
              <p className="text-sm mt-1">Create your first document or open a file above.</p>
              <button disabled={creating} onClick={() => void newDoc()}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition-colors">
                <Plus className="h-4 w-4" /> Create document
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {documents.map((doc) => (
                <div key={doc.id}
                  className="group relative bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 hover:border-blue-300 dark:hover:border-blue-600 hover:shadow-lg transition-all cursor-pointer"
                  onClick={() => navigate(`/doc/${doc.id}`)}>
                  {/* Doc preview area */}
                  <div className="h-32 bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-700 dark:to-gray-800 rounded-t-xl flex items-center justify-center border-b border-gray-200 dark:border-gray-700">
                    <div className="text-4xl opacity-40">{doc.type === "pdf" ? "📄" : doc.type === "image" ? "🖼" : "📝"}</div>
                  </div>
                  <div className="p-3">
                    <div className="flex items-start justify-between">
                      <div className="min-w-0 flex-1">
                        <h3 className={cn("font-medium text-sm text-gray-900 dark:text-white truncate", !doc.title && "text-gray-400 italic")}>
                          {doc.title || "Untitled"}
                        </h3>
                        <div className="flex items-center gap-1.5 mt-1">
                          {TYPE_ICON[doc.type]}
                          <span className="text-xs text-gray-400">{TYPE_LABEL[doc.type]}</span>
                          <span className="text-gray-300 dark:text-gray-600">·</span>
                          <Clock className="h-3 w-3 text-gray-400" />
                          <span className="text-xs text-gray-400">{formatDistanceToNow(new Date(doc.updated_at), { addSuffix: true })}</span>
                        </div>
                        {doc.word_count > 0 && <p className="text-xs text-gray-400 mt-0.5">{doc.word_count} words</p>}
                      </div>
                    </div>
                  </div>
                  {/* Hover actions */}
                  <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 flex gap-1 transition-opacity">
                    <button
                      onClick={(e) => { e.stopPropagation(); navigate(`/doc/${doc.id}`); }}
                      className="p-1.5 bg-white dark:bg-gray-700 rounded-lg shadow border border-gray-200 dark:border-gray-600 hover:bg-blue-50 dark:hover:bg-blue-900 transition-colors">
                      <ChevronRight className="h-3.5 w-3.5 text-gray-600 dark:text-gray-300" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (window.confirm("Delete this document?")) deleteDoc.mutate(doc.id);
                      }}
                      className="p-1.5 bg-white dark:bg-gray-700 rounded-lg shadow border border-gray-200 dark:border-gray-600 hover:bg-red-50 dark:hover:bg-red-900 transition-colors">
                      <Trash2 className="h-3.5 w-3.5 text-gray-400 hover:text-red-500" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── Footer note ── */}
        <div className="mt-16 pt-6 border-t border-gray-200 dark:border-gray-800 flex items-center gap-2 text-xs text-gray-400">
          <Sparkles className="h-3.5 w-3.5" />
          <span>Resurect — the document workspace that beats Word, Acrobat, and Google Docs combined.</span>
        </div>
      </main>
    </div>
  );
}
