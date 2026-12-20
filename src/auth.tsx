import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { LoaderCircle, TriangleAlert } from "lucide-react";
import { LoginScreen } from "@/components/LoginScreen";
import { SetupWizard } from "@/components/SetupWizard";
import { authPost, type AuthStatus } from "@/authApi";

export type { AuthStatus };

interface AuthCtx {
  email: string;
  logout: () => Promise<void>;
  /** Devuelve null si se cambió, o el mensaje de error. */
  changePassword: (current: string, next: string) => Promise<string | null>;
}

const Ctx = createContext<AuthCtx | null>(null);
export const useAuth = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth fuera de AuthGate");
  return c;
};

const Centered = ({ children }: { children: ReactNode }) => <div className="grid min-h-dvh place-items-center p-6">{children}</div>;

/**
 * Decide qué mostrar al abrir la app:
 * - sin cuenta creada → asistente inicial (crea la única cuenta);
 * - con cuenta y sin sesión → login;
 * - con sesión → la app.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthStatus | "loading" | "error">("loading");

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/status");
      if (!res.ok) throw new Error(String(res.status));
      setState((await res.json()) as AuthStatus);
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    await authPost("logout", {});
    setState((s) => (typeof s === "object" ? { ...s, authenticated: false, email: undefined } : s));
  }, []);

  const changePassword = useCallback(async (current: string, next: string) => {
    const r = await authPost("password", { current, next });
    if (r.status === 200) return null;
    if (r.status === 401) return "Tu sesión venció. Vuelve a entrar.";
    return r.error ?? "No se pudo cambiar la contraseña.";
  }, []);

  const email = typeof state === "object" ? (state.email ?? "") : "";
  const value = useMemo<AuthCtx>(() => ({ email, logout, changePassword }), [email, logout, changePassword]);

  if (state === "loading") {
    return (
      <div className="grid min-h-dvh place-items-center text-muted-foreground" role="status">
        <LoaderCircle className="animate-spin" aria-label="Cargando" />
      </div>
    );
  }
  if (state === "error") {
    return (
      <Centered>
        <div className="max-w-sm rounded-[20px] bg-card p-6 text-center shadow-[var(--fy-shadow)]">
          <TriangleAlert className="mx-auto text-[var(--fy-rose)]" aria-hidden />
          <h1 className="mt-3 text-2xl font-semibold">No se pudo cargar</h1>
          <p className="mt-1 text-muted-foreground">Sin conexión con el servidor.</p>
          <button onClick={() => void refresh()} className="fy-primary fy-focus mt-4 h-11 rounded-full px-5 font-medium">
            Reintentar
          </button>
        </div>
      </Centered>
    );
  }
  if (!state.hasOwner) return <SetupWizard status={state} onDone={() => void refresh()} />;
  if (!state.authenticated) return <LoginScreen onSuccess={() => void refresh()} />;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
