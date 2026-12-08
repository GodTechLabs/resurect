import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase, type Document } from "@/lib/supabase";
import { useAuth } from "./useAuth";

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

export function useDocument(id: string) {
  const qc = useQueryClient();

  const { data: doc, isLoading } = useQuery({
    queryKey: ["document", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("resurect_documents")
        .select("*")
        .eq("id", id)
        .single();
      if (error) throw error;
      return data as Document;
    },
    enabled: !!id,
  });

  const save = useMutation({
    mutationFn: async (patch: Partial<Document>) => {
      const { error } = await supabase
        .from("resurect_documents")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["document", id] }),
  });

  return { doc, isLoading, save };
}
