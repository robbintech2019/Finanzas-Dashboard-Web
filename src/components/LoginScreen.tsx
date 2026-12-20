import { useId, useState, type FormEvent } from "react";
import { LoaderCircle } from "lucide-react";
import { Logo } from "@/ui/Logo";
import { TextField } from "@/ui/primitives";
import { authPost } from "@/authApi";

const fieldLabel = "block text-xs font-medium text-muted-foreground";

/**
 * Entrar con correo y contraseña.
 * - Pantalla completa cuando no hay sesión.
 * - `overlay`: sobre la app cuando la sesión vence, sin desmontarla (los cambios pendientes se guardan al entrar).
 */
export function LoginScreen({ onSuccess, overlay = false }: { onSuccess: () => void; overlay?: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const errorId = useId();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!email.trim() || !password) {
      setError("Escribe tu correo y tu contraseña.");
      return;
    }
    setBusy(true);
    setError("");
    const r = await authPost("login", { email, password });
    setBusy(false);
    if (r.status === 200) {
      setPassword("");
      onSuccess();
      return;
    }
    // Mensaje único: no se dice si el correo existe.
    setError(r.status === 401 ? "Correo o contraseña incorrectos." : (r.error ?? "No se pudo entrar. Intenta de nuevo."));
  };

  const card = (
    <form
      onSubmit={submit}
      noValidate
      role={overlay ? "dialog" : undefined}
      aria-modal={overlay || undefined}
      aria-labelledby={titleId}
      className="w-full max-w-md rounded-[24px] bg-card p-5 shadow-[var(--fy-shadow)] sm:p-7"
    >
      <Logo size={40} />
      <h1 id={titleId} className="mt-4 text-2xl font-semibold tracking-[-0.02em]">
        {overlay ? "Tu sesión venció" : "Entra a tus finanzas"}
      </h1>
      <p className="mt-1 mb-5 text-sm text-muted-foreground">
        {overlay ? "Vuelve a entrar. Lo que estabas anotando se guarda en cuanto entres." : "Escribe el correo y la contraseña de tu cuenta."}
      </p>
      <div className="grid gap-3">
        <label className={fieldLabel}>
          Correo
          <TextField className="mt-1" label="Correo" type="email" autoComplete="username" max={120} placeholder="tu@correo.com" value={email} onChange={setEmail} describedBy={error ? errorId : undefined} />
        </label>
        <label className={fieldLabel}>
          Contraseña
          <TextField className="mt-1" label="Contraseña" type="password" autoComplete="current-password" max={200} placeholder="Tu contraseña" value={password} onChange={setPassword} describedBy={error ? errorId : undefined} />
        </label>
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-3 text-sm text-[var(--fy-rose)]">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className="fy-primary fy-focus mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full text-[15px] font-medium disabled:opacity-70">
        {busy && <LoaderCircle size={16} className="animate-spin" aria-hidden />}
        Entrar
      </button>
      {!overlay && <p className="mt-4 text-xs text-[var(--fy-faint)]">¿Olvidaste la contraseña? Restablécela desde la terminal con «npm run auth:reset-password».</p>}
    </form>
  );

  return overlay ? (
    <div className="fixed inset-0 z-50 grid place-items-center bg-background/80 p-4 backdrop-blur-sm">{card}</div>
  ) : (
    <main className="grid min-h-dvh place-items-center p-4">{card}</main>
  );
}
