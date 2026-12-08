import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { AuthPage } from "@/pages/AuthPage";
import { HomePage } from "@/pages/HomePage";
import { EditorPage } from "@/pages/EditorPage";
import { InvitePage } from "@/pages/InvitePage";
import { RestorePage } from "@/pages/RestorePage";

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();
  if (loading) return <div className="flex h-screen items-center justify-center text-sm text-gray-500">Loading…</div>;
  if (!user) {
    sessionStorage.setItem("resurect-return", pathname);
    return <Navigate to="/auth" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/auth" element={<AuthPage />} />
      <Route path="/" element={<ProtectedRoute><HomePage /></ProtectedRoute>} />
      <Route path="/doc/:id" element={<ProtectedRoute><EditorPage /></ProtectedRoute>} />
      <Route path="/restore" element={<ProtectedRoute><RestorePage /></ProtectedRoute>} />
      <Route path="/invite/:token" element={<ProtectedRoute><InvitePage /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
