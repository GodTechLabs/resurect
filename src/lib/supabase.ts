import { createClient } from "@supabase/supabase-js";

// Resurect's own project. Accounts live in GODTech and arrive through "Sign in with GODTech".
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storageKey: "resurect-auth",
    flowType: "pkce",
    autoRefreshToken: true,
    persistSession: true,
  },
});

export type Document = {
  id: string;
  user_id: string;
  title: string;
  type: "text" | "pdf" | "image";
  content: string;
  word_count: number;
  storage_path: string | null;
  created_at: string;
  updated_at: string;
};
