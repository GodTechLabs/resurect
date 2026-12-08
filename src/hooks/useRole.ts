import { useQuery } from "@tanstack/react-query";
import { supabase, type Document } from "@/lib/supabase";
import { useAuth } from "./useAuth";

export type Role = "owner" | "editor" | "commenter" | "viewer";

export const canEdit = (r: Role) => r === "owner" || r === "editor";
export const canComment = (r: Role) => r !== "viewer";

/** null while unknown. The database enforces these; this only shapes the UI. */
export function useRole(doc: Document | undefined): Role | null {
  const { user } = useAuth();
  const mine = !!doc && !!user && doc.user_id === user.id;
  const { data } = useQuery({
    queryKey: ["role", doc?.id, user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("resurect_role", { doc: doc!.id });
      if (error) throw error;
      return (data ?? "viewer") as Role;
    },
    enabled: !!doc && !!user && !mine,
  });
  return mine ? "owner" : data ?? null;
}
