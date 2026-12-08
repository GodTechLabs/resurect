import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";

interface Share {
  id: string; role: string; label: string; token: string;
  user_id: string | null; claimed_email: string | null; expires_at: string;
}

const ROLES = [
  ["viewer", "Can view"],
  ["commenter", "Can comment"],
  ["editor", "Can edit"],
] as const;

const linkFor = (token: string) => `${window.location.origin}/invite/${token}`;

async function copy(token: string) {
  try {
    await navigator.clipboard.writeText(linkFor(token));
    toast.success("Invite link copied. Send it to one person.");
  } catch {
    window.prompt("Copy this invite link", linkFor(token));
  }
}

export function ShareDialog({ documentId, onClose }: { documentId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const key = ["shares", documentId];
  const [role, setRole] = useState<string>("commenter");
  const [label, setLabel] = useState("");

  const { data: shares = [], error } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.from("resurect_shares").select("*").eq("document_id", documentId).order("created_at");
      if (error) throw error;
      return data as Share[];
    },
  });

  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.from("resurect_shares")
        .insert({ document_id: documentId, role, label: label.trim() }).select().single();
      if (error) throw error;
      return data as Share;
    },
    onSuccess: (s) => { setLabel(""); void qc.invalidateQueries({ queryKey: key }); void copy(s.token); },
    onError: (e: Error) => toast.error(e.message),
  });

  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("resurect_shares").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: key }); toast.success("Access removed"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const field = "text-sm px-2.5 py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 outline-none focus:border-blue-400";

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-label="Share document" onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white rounded-2xl shadow-2xl p-5">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-bold">Share document</h2>
          <button onClick={onClose} aria-label="Close" className="text-gray-400"><X className="h-4 w-4" /></button>
        </div>
        <p className="text-xs text-gray-500 mb-3">Each link works for one person, who signs in to claim it. Unused links expire in 14 days.</p>
        <div className="flex gap-2 mb-4">
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Who is it for?" className={`${field} flex-1 min-w-0`} />
          <select value={role} onChange={(e) => setRole(e.target.value)} className={field}>
            {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button onClick={() => create.mutate()} disabled={create.isPending}
            className="px-3 text-sm font-semibold rounded-lg bg-blue-600 text-white disabled:opacity-50">Create link</button>
        </div>
        {error && <p className="text-xs text-red-500">{(error as Error).message}</p>}
        <ul className="space-y-1.5 max-h-60 overflow-y-auto">
          {shares.map((s) => {
            const expired = !s.user_id && new Date(s.expires_at) < new Date();
            return (
              <li key={s.id} className="flex items-center gap-2 rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm truncate">{s.claimed_email ?? (s.label || "Unnamed invite")}</p>
                  <p className="text-[11px] text-gray-400">
                    {ROLES.find(([v]) => v === s.role)?.[1]} · {s.user_id ? "joined" : expired ? "expired" : "not used yet"}
                  </p>
                </div>
                {!s.user_id && !expired && <button title="Copy link" onClick={() => void copy(s.token)} className="p-1.5 text-gray-400 hover:text-blue-500"><Copy className="h-4 w-4" /></button>}
                <button title="Remove access" onClick={() => revoke.mutate(s.id)} className="p-1.5 text-gray-400 hover:text-red-500"><Trash2 className="h-4 w-4" /></button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
