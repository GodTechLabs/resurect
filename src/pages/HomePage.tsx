import { useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useDocuments } from "@/hooks/useDocuments";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { FileText, FileArchive, Image, Plus, Trash2, LogOut, FileUp, Loader2, Clock, FileType } from "lucide-react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";

const typeIcon = {
  text: <FileText className="h-5 w-5 text-blue-500" />,
  pdf: <FileArchive className="h-5 w-5 text-red-500" />,
  image: <Image className="h-5 w-5 text-emerald-500" />,
};

const typeLabel = { text: "Document", pdf: "PDF", image: "Image doc" };

export function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { documents, isLoading, createDoc, deleteDoc } = useDocuments();
  const [creating, setCreating] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function newTextDoc(content = "", titleOverride = "") {
    setCreating(true);
    try {
      const doc = await createDoc.mutateAsync("text");
      if (content || titleOverride) {
        await supabase.from("resurect_documents").update({
          content,
          ...(titleOverride ? { title: titleOverride } : {}),
        }).eq("id", doc.id);
      }
      navigate(`/doc/${doc.id}`);
    } catch { toast.error("Could not create document"); }
    finally { setCreating(false); }
  }

  const TEMPLATES = [
    { label: "Blank", emoji: "📄", content: "", title: "" },
    { label: "Resume", emoji: "👤", title: "My Resume", content: `<h1>Your Name</h1><p><strong>Email:</strong> you@email.com · <strong>Phone:</strong> (555) 000-0000 · <strong>Location:</strong> City, State</p><hr/><h2>Summary</h2><p>A brief professional summary highlighting your experience and goals.</p><h2>Experience</h2><h3>Job Title — Company Name</h3><p><em>Jan 2022 – Present</em></p><ul><li>Key achievement or responsibility</li><li>Another key achievement</li></ul><h2>Education</h2><h3>Degree — University Name</h3><p><em>Graduated 2021</em></p><h2>Skills</h2><p>Skill 1 · Skill 2 · Skill 3 · Skill 4</p>` },
    { label: "Invoice", emoji: "🧾", title: "Invoice #001", content: `<h1>INVOICE</h1><p><strong>Invoice #:</strong> 001 &nbsp;&nbsp; <strong>Date:</strong> ${new Date().toLocaleDateString()}</p><hr/><p><strong>Bill To:</strong><br/>Client Name<br/>Client Address</p><p><strong>From:</strong><br/>Your Name / Company<br/>your@email.com</p><h2>Services</h2><table><tbody><tr><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr><tr><td>Service Item</td><td>1</td><td>$500</td><td>$500</td></tr></tbody></table><p><strong>Total: $500</strong></p><p><em>Payment due within 30 days. Thank you!</em></p>` },
    { label: "Meeting Notes", emoji: "📋", title: "Meeting Notes", content: `<h1>Meeting Notes</h1><p><strong>Date:</strong> ${new Date().toLocaleDateString()} &nbsp; <strong>Attendees:</strong> </p><h2>Agenda</h2><ul><li>Topic 1</li><li>Topic 2</li></ul><h2>Discussion</h2><p></p><h2>Action Items</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="false">Action item 1 — Owner</li><li data-type="taskItem" data-checked="false">Action item 2 — Owner</li></ul><h2>Next Meeting</h2><p></p>` },
    { label: "To-Do List", emoji: "✅", title: "To-Do List", content: `<h1>To-Do List</h1><ul data-type="taskList"><li data-type="taskItem" data-checked="false">First task</li><li data-type="taskItem" data-checked="false">Second task</li><li data-type="taskItem" data-checked="false">Third task</li></ul>` },
    { label: "Letter", emoji: "✉️", title: "Letter", content: `<p>${new Date().toLocaleDateString()}</p><br/><p>Dear [Recipient Name],</p><br/><p>I am writing to you regarding...</p><br/><p>Please feel free to contact me at any time if you have questions.</p><br/><p>Sincerely,</p><br/><p><strong>[Your Name]</strong></p>` },
  ];

  async function handleFileOpen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setCreating(true);
    try {
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      const isDocx = /\.(docx|doc)$/i.test(file.name);
      const isImage = file.type.startsWith("image/");

      let type: "text" | "pdf" | "image" = isPdf ? "pdf" : isDocx ? "text" : isImage ? "image" : "text";
      const title = file.name.replace(/\.[^.]+$/, "");

      // Upload file to Supabase storage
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
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      {/* Header */}
      <header className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center">
            <FileText className="h-4 w-4 text-white" />
          </div>
          <span className="font-bold text-lg text-gray-900 dark:text-white">Resurect</span>
          <span className="text-xs bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300 px-2 py-0.5 rounded-full font-medium">Beta</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-gray-500 dark:text-gray-400">{user?.email}</span>
          <button onClick={() => supabase.auth.signOut()} className="text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 flex items-center gap-1">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-10">
        {/* Hero section */}
        <div className="mb-10">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">Your documents</h1>
          <p className="text-gray-500 dark:text-gray-400">Write, edit PDFs, sign, annotate, and collaborate — all in one place.</p>
        </div>

        {/* Create bar */}
        <div className="flex flex-wrap gap-3 mb-10">
          <button disabled={creating} onClick={() => void newTextDoc()} className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium transition-colors">
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            New document
          </button>
          <button disabled={creating} onClick={() => fileRef.current?.click()} className="flex items-center gap-2 px-4 py-2.5 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-sm font-medium transition-colors">
            <FileUp className="h-4 w-4" />
            Open file (PDF, DOCX, image)
          </button>
          <input ref={fileRef} type="file" accept=".pdf,.docx,.doc,image/*" className="hidden" onChange={(e) => void handleFileOpen(e)} />
        </div>

        {/* Templates */}
        <div className="mb-10">
          <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">Start from a template</p>
          <div className="flex flex-wrap gap-2">
            {TEMPLATES.map((t) => (
              <button key={t.label} disabled={creating} onClick={() => void newTextDoc(t.content, t.title)}
                className="flex items-center gap-2 px-3 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-blue-400 dark:hover:border-blue-500 hover:shadow-sm rounded-lg text-sm text-gray-700 dark:text-gray-300 transition-all">
                <span className="text-base">{t.emoji}</span>
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Capability pills */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-10">
          {[
            { icon: <FileType className="h-5 w-5 text-blue-600" />, label: "Rich text editor", desc: "Microsoft Word-style writing with full formatting, tables, and styles." },
            { icon: <FileArchive className="h-5 w-5 text-red-600" />, label: "PDF editor", desc: "Open, annotate, sign, fill forms, OCR scan, and export any PDF." },
            { icon: <FileText className="h-5 w-5 text-emerald-600" />, label: "Real-time collab", desc: "Comments, version history, and shared editing coming soon." },
          ].map((c) => (
            <div key={c.label} className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4 flex items-start gap-3">
              <div className="mt-0.5 shrink-0">{c.icon}</div>
              <div>
                <p className="font-semibold text-sm text-gray-900 dark:text-white">{c.label}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{c.desc}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Document grid */}
        {isLoading ? (
          <div className="flex items-center justify-center py-20 text-gray-400"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : documents.length === 0 ? (
          <div className="text-center py-20 text-gray-400">
            <FileText className="h-12 w-12 mx-auto mb-3 opacity-30" />
            <p className="font-medium">No documents yet</p>
            <p className="text-sm mt-1">Create your first document or open a file above.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {documents.map((doc) => (
              <div key={doc.id} className="group relative bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 hover:border-blue-300 dark:hover:border-blue-600 hover:shadow-md transition-all cursor-pointer" onClick={() => navigate(`/doc/${doc.id}`)}>
                <div className="p-4">
                  <div className="flex items-start justify-between mb-3">
                    {typeIcon[doc.type]}
                    <button onClick={(e) => { e.stopPropagation(); if (confirm("Delete this document?")) deleteDoc.mutate(doc.id); }} className="opacity-0 group-hover:opacity-100 p-1 text-gray-400 hover:text-red-500 transition-all rounded">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <h3 className={cn("font-medium text-sm text-gray-900 dark:text-white truncate mb-1", !doc.title && "text-gray-400 italic")}>{doc.title || "Untitled"}</h3>
                  <div className="flex items-center gap-1 text-xs text-gray-400">
                    <span className="bg-gray-100 dark:bg-gray-700 px-1.5 py-0.5 rounded text-xs">{typeLabel[doc.type]}</span>
                    <span>·</span>
                    <Clock className="h-3 w-3" />
                    <span>{formatDistanceToNow(new Date(doc.updated_at), { addSuffix: true })}</span>
                  </div>
                  {doc.word_count > 0 && <p className="text-xs text-gray-400 mt-1">{doc.word_count} words</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
