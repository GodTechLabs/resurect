import { useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase, type Document } from "@/lib/supabase";
import { useAuth } from "./useAuth";
import { toast } from "sonner";

export function useDocuments() {
  const { user } = useAuth();
  const qc = useQueryClient();

  const { data: documents = [], isLoading } = useQuery({
    queryKey: ["documents", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("resurect_documents")
        .select("*")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return data as Document[];
    },
    enabled: !!user,
  });

  const createDoc = useMutation({
    mutationFn: async (type: Document["type"] = "text") => {
      const { data, error } = await supabase
        .from("resurect_documents")
        .insert({ title: "Untitled document", type, content: "", word_count: 0, user_id: user!.id })
        .select()
        .single();
      if (error) throw error;
      return data as Document;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["documents"] }),
  });

  const deleteDoc = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("resurect_documents").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["documents"] }),
  });

  return { documents, isLoading, createDoc, deleteDoc };
}

export class SaveConflict extends Error {
  constructor() { super("Someone else saved this document. Copy your changes, then reload."); }
}

export function useDocument(id: string) {
  const qc = useQueryClient();
  const version = useRef<{ id: string; at: string } | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const { data: doc, isLoading } = useQuery({
    queryKey: ["document", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("resurect_documents")
        .select("*")
        .eq("id", id)
        .single();
      if (error) throw error;
      // Remember the version first loaded; later refetches must not move it.
      if (version.current?.id !== id) version.current = { id, at: (data as Document).updated_at };
      return data as Document;
    },
    enabled: !!id,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  const save = useMutation({
    mutationFn: (patch: Partial<Document>) => {
      // One save at a time, each only if nobody else has saved since.
      const run = queue.current.then(async () => {
        const { data, error } = await supabase
          .from("resurect_documents")
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq("id", id)
          .eq("updated_at", version.current?.at ?? "")
          .select("updated_at");
        if (error) throw error;
        if (!data.length) throw new SaveConflict();
        version.current = { id, at: data[0].updated_at };
      });
      queue.current = run.catch(() => {});
      return run;
    },
    onError: (e: Error) => { if (e instanceof SaveConflict) toast.error(e.message, { id: "conflict", duration: Infinity, closeButton: true }); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["document", id] }),
  });

  return { doc, isLoading, save };
}
