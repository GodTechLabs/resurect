import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Editor } from "@tiptap/core";
import { Check, X, Trash2, RotateCcw, Loader2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";
import { canComment, canEdit, type Role } from "@/hooks/useRole";
import { commentRanges, findQuote, listChanges, removeCommentMark, resolveChanges, type Change } from "@/lib/review";

interface Comment {
  id: string;
  user_id: string;
  parent_id: string | null;
  anchor_id: string;
  quoted_text: string;
  body: string;
  author_name: string;
  resolved: boolean;
  created_at: string;
}

export interface Draft { anchorId: string; quoted: string }

interface Props {
  editor: Editor;
  documentId: string;
  role: Role;
  draft: Draft | null;
  onDraftDone: () => void;
  onClose: () => void;
}

const ago = (d: string) => (d ? formatDistanceToNow(new Date(d), { addSuffix: true }) : "");

export function ReviewPanel({ editor, documentId, role, draft, onDraftDone, onClose }: Props) {
  const { user } = useAuth();
  const name = user?.email?.split("@")[0] ?? "You";
  const qc = useQueryClient();
  const key = ["comments", documentId];
  const [tab, setTab] = useState<"comments" | "changes">("comments");
  const [text, setText] = useState("");
  const [reply, setReply] = useState<Record<string, string>>({});
  const [showResolved, setShowResolved] = useState(false);

  const { data: comments = [], isLoading, error } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.from("resurect_comments")
        .select("*").eq("document_id", documentId).order("created_at");
      if (error) throw error;
      return data as Comment[];
    },
  });

  const write = useMutation({
    mutationFn: async (op: () => PromiseLike<{ error: { message: string } | null }>) => {
      const { error } = await op();
      if (error) throw new Error(error.message);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (e: Error) => toast.error(`Comment not saved: ${e.message}`),
  });

  const insert = (row: { anchor_id: string; body: string; quoted_text?: string; parent_id?: string }) =>
    write.mutateAsync(() => supabase.from("resurect_comments")
      .insert({ ...row, document_id: documentId, user_id: user!.id, author_name: name }));

  async function submitDraft() {
    if (!draft || !text.trim()) return;
    await insert({ anchor_id: draft.anchorId, quoted_text: draft.quoted, body: text.trim() });
    setText("");
    onDraftDone();
  }

  function cancelDraft() {
    if (draft) removeCommentMark(editor, draft.anchorId);
    setText("");
    onDraftDone();
  }

  function jump(from: number, to: number) {
    editor.chain().focus().setTextSelection({ from, to }).scrollIntoView().run();
  }

  const ranges = commentRanges(editor);
  const changes = listChanges(editor);
  const threads = comments.filter((c) => !c.parent_id);
  const open = threads.filter((c) => !c.resolved);
  const shown = showResolved ? threads : open;
  const resolvedIds = threads.filter((c) => c.resolved).map((c) => c.anchor_id);

  const btn = "px-2 py-1 text-[11px] rounded-md border border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center gap-1";

  return (
    <aside className="w-72 shrink-0 border-l border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 flex flex-col overflow-hidden text-gray-800 dark:text-gray-200">
      {resolvedIds.length > 0 && (
        <style>{resolvedIds.map((id) => `.ProseMirror [data-comment-id="${CSS.escape(id)}"]`).join(",") + "{background:transparent;border-bottom:none}"}</style>
      )}
      <div className="flex items-center border-b border-gray-200 dark:border-gray-700 shrink-0">
        {([["comments", `Comments (${open.length})`], ["changes", `Changes (${changes.length})`]] as const).map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)}
            className={cn("flex-1 py-2.5 text-[11px] font-semibold", tab === id ? "text-blue-600 border-b-2 border-blue-600" : "text-gray-500")}>
            {label}
          </button>
        ))}
        <button onClick={onClose} title="Close review panel" className="px-2 text-gray-400 hover:text-gray-600"><X className="h-4 w-4" /></button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {tab === "comments" && (
          <>
            {draft && (
              <div className="rounded-xl border-2 border-blue-400 p-2.5">
                <p className="text-[11px] italic text-gray-500 border-l-2 border-amber-400 pl-2 mb-2 line-clamp-2">{draft.quoted}</p>
                <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a comment…"
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submitDraft(); }}
                  className="w-full h-16 text-xs resize-none outline-none bg-transparent" />
                <div className="flex justify-end gap-1.5">
                  <button onClick={cancelDraft} className={btn}>Cancel</button>
                  <button onClick={() => void submitDraft()} disabled={!text.trim() || write.isPending}
                    className="px-2.5 py-1 text-[11px] rounded-md bg-blue-600 text-white disabled:opacity-50">Comment</button>
                </div>
              </div>
            )}

            {isLoading && <Loader2 className="h-4 w-4 animate-spin mx-auto text-gray-400" />}
            {error && <p className="text-xs text-red-500">Could not load comments: {(error as Error).message}</p>}
            {!isLoading && !error && !draft && shown.length === 0 && (
              <p className="text-xs text-gray-400 text-center py-8">Select some text and press the comment button to start a thread.</p>
            )}

            {shown.map((c) => {
              // Commenters cannot write to the document, so their threads locate by quote.
              const range = ranges.get(c.anchor_id) ?? findQuote(editor, c.quoted_text);
              return (
                <div key={c.id} className={cn("rounded-xl border border-gray-200 dark:border-gray-700 p-2.5", c.resolved && "opacity-60")}>
                  <button onClick={() => range && jump(range.from, range.to)} disabled={!range}
                    className="block w-full text-left text-[11px] italic text-gray-500 border-l-2 border-amber-400 pl-2 mb-2 line-clamp-2">
                    {range ? c.quoted_text : `${c.quoted_text} (no longer in the document)`}
                  </button>
                  {[c, ...comments.filter((r) => r.parent_id === c.id)].map((m) => (
                    <div key={m.id} className="mb-1.5">
                      <p className="text-[10px] text-gray-400"><span className="font-semibold text-gray-600 dark:text-gray-300">{m.author_name}</span> · {ago(m.created_at)}</p>
                      <p className="text-xs whitespace-pre-wrap break-words">{m.body}</p>
                    </div>
                  ))}
                  {!c.resolved && canComment(role) && (
                    <input value={reply[c.id] ?? ""} onChange={(e) => setReply({ ...reply, [c.id]: e.target.value })} placeholder="Reply…"
                      onKeyDown={(e) => {
                        const body = reply[c.id]?.trim();
                        if (e.key !== "Enter" || !body) return;
                        void insert({ anchor_id: c.anchor_id, parent_id: c.id, body }).then(() => setReply((r) => ({ ...r, [c.id]: "" })));
                      }}
                      className="w-full text-xs px-2 py-1.5 mb-1.5 rounded-md border border-gray-200 dark:border-gray-600 bg-transparent outline-none focus:border-blue-400" />
                  )}
                  <div className="flex gap-1.5">
                    {(canEdit(role) || (c.user_id === user?.id && canComment(role))) && <button className={btn} onClick={() => write.mutate(() => supabase.from("resurect_comments").update({ resolved: !c.resolved }).eq("id", c.id))}>
                      {c.resolved ? <><RotateCcw className="h-3 w-3" /> Reopen</> : <><Check className="h-3 w-3" /> Resolve</>}
                    </button>}
                    {(role === "owner" || c.user_id === user?.id) && <button className={cn(btn, "text-red-500")} onClick={() => {
                      if (!window.confirm("Delete this comment and its replies?")) return;
                      write.mutate(() => supabase.from("resurect_comments").delete().eq("id", c.id), {
                        onSuccess: () => removeCommentMark(editor, c.anchor_id),
                      });
                    }}>
                      <Trash2 className="h-3 w-3" /> Delete
                    </button>}
                  </div>
                </div>
              );
            })}

            {resolvedIds.length > 0 && (
              <button onClick={() => setShowResolved((v) => !v)} className="w-full text-[11px] text-blue-500 hover:underline">
                {showResolved ? "Hide" : "Show"} {resolvedIds.length} resolved
              </button>
            )}
          </>
        )}

        {tab === "changes" && (
          changes.length === 0 ? (
            <p className="text-xs text-gray-400 text-center py-8">No suggested changes. Switch to Suggesting and type to record some.</p>
          ) : (
            <>
              {canEdit(role) && <div className="flex gap-1.5">
                <button className={cn(btn, "flex-1 justify-center")} onClick={() => resolveChanges(editor, changes, true)}><Check className="h-3 w-3" /> Accept all</button>
                <button className={cn(btn, "flex-1 justify-center")} onClick={() => resolveChanges(editor, changes, false)}><X className="h-3 w-3" /> Reject all</button>
              </div>}
              {changes.map((c: Change) => (
                <div key={`${c.kind}-${c.from}`} className="rounded-xl border border-gray-200 dark:border-gray-700 p-2.5">
                  <p className="text-[10px] text-gray-400 mb-1">{c.author} · {ago(c.date)}</p>
                  <button onClick={() => jump(c.from, c.to)} className="block w-full text-left text-xs break-words mb-2">
                    <span className="font-semibold">{c.kind === "insertion" ? "Added: " : "Deleted: "}</span>
                    <span className={c.kind === "insertion" ? "text-emerald-600" : "text-red-500 line-through"}>{c.text.slice(0, 160)}</span>
                  </button>
                  {canEdit(role) && <div className="flex gap-1.5">
                    <button className={btn} onClick={() => resolveChanges(editor, [c], true)}><Check className="h-3 w-3" /> Accept</button>
                    <button className={btn} onClick={() => resolveChanges(editor, [c], false)}><X className="h-3 w-3" /> Reject</button>
                  </div>}
                </div>
              ))}
            </>
          )
        )}
      </div>
    </aside>
  );
}
