import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/lib/supabase";

export function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [error, setError] = useState("");

  useEffect(() => {
    void supabase.rpc("resurect_claim_invite", { invite: token }).then(({ data, error }) => {
      if (error) setError(error.message);
      else navigate(`/doc/${data}`, { replace: true });
    });
  }, [token, navigate]);

  return (
    <div className="flex h-screen flex-col items-center justify-center gap-3 text-sm text-gray-500">
      {error ? <><p>{error}</p><Link to="/" className="text-blue-500 underline">Go to your documents</Link></> : <p>Opening the shared document…</p>}
    </div>
  );
}
