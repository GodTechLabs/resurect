import { useState } from "react";
import { Navigate } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { FileText, Loader2 } from "lucide-react";

export function AuthPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(() => new URLSearchParams(window.location.search).get("error_description") ?? "");

  if (user) return <Navigate to={sessionStorage.getItem("resurect-return") ?? "/"} replace />;

  async function signIn() {
    setLoading(true);
    setError("");
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "custom:godtech",
      options: { redirectTo: `${window.location.origin}/auth`, scopes: "openid email profile" },
    });
    if (error) { setError(error.message); setLoading(false); }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-gray-900 dark:to-gray-800 p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-2 mb-4">
            <div className="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center">
              <FileText className="h-5 w-5 text-white" />
            </div>
            <span className="text-2xl font-bold text-gray-900 dark:text-white">Resurect</span>
          </div>
          <p className="text-gray-600 dark:text-gray-400">The universal document workspace</p>
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-xl p-8">
          <button type="button" disabled={loading} onClick={() => void signIn()}
            className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium rounded-lg text-sm transition-colors flex items-center justify-center gap-2">
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Sign in with GODTech
          </button>
          {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
          <p className="mt-4 text-center text-xs text-gray-500 dark:text-gray-400">
            One GODTech account for all GODTech apps. New here? You can create it on the next screen.
          </p>
        </div>
      </div>
    </div>
  );
}
