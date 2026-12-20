import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { LoaderCircle } from "lucide-react";
import { Logo } from "@/ui/Logo";
import { TextField } from "@/ui/primitives";
import { ProfileKindPicker } from "@/components/ProfileOnboarding";
import { authPost, type AuthStatus } from "@/authApi";
import { saveViewCurrency } from "@/store";
import { CURRENCY_META, currencySymbol, suggestCurrency } from "../shared/format";
import { CURRENCIES, type BaseCurrency, type ProfileKind } from "../shared/schema";

const fieldLabel = "block text-xs font-medium text-muted-foreground";
const secondaryBtn =
  "fy-focus inline-flex h-12 items-center justify-center rounded-full border-[1.5px] border-border px-5 text-[15px] font-medium transition-colors hover:bg-[var(--fy-soft)]";
const primaryBtn = "fy-primary fy-focus inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-[15px] font-medium disabled:cursor-not-allowed disabled:opacity-50";

/** Nombre sin el código entre paréntesis: «Dólares estadounidenses». */
const currencyName = (c: BaseCurrency) => CURRENCY_META[c].label.replace(/\s*\([A-Z]{3}\)$/, "");

/** Radiogroup de monedas: mismo estilo y teclado que ProfileKindPicker, en dos columnas. */
export function CurrencyPicker({ value, onChange }: { value: BaseCurrency; onChange: (c: BaseCurrency) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + CURRENCIES.length) % CURRENCIES.length;
    onChange(CURRENCIES[next]!);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label="Moneda principal" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      {CURRENCIES.map((c, i) => {
        const on = c === value;
        return (
          <button
            key={c}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onKeyDown={(e) => onKey(e, i)}
            onClick={() => onChange(c)}
            className={`fy-focus min-h-11 rounded-[18px] px-4 py-3 text-left transition-[background-color,box-shadow] duration-300 ${
              on ? "bg-[var(--fy-soft)] shadow-[inset_0_0_0_2px_var(--fy-600)]" : "bg-muted shadow-[inset_0_0_0_1.5px_var(--border)] hover:bg-[var(--fy-soft)]"
            }`}
          >
            <span className="block text-[16px] font-medium text-foreground">{currencySymbol(c)}</span>
            <span className="mt-0.5 block text-sm text-muted-foreground">{currencyName(c)}</span>
          </button>
        );
      })}
    </div>
  );
}

type Step = "kind" | "currency" | "account";
type FieldErrors = Partial<Record<"email" | "password" | "confirm" | "code", string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Primera vez que se abre la app: tipo de ingreso → moneda → correo y contraseña.
 * Crea la única cuenta. Los pasos que el presupuesto guardado ya tiene se saltan.
 */
export function SetupWizard({ status, onDone }: { status: AuthStatus; onDone: () => void }) {
  const legacy = status.legacy;
  const steps: Step[] = [...(legacy?.kind ? [] : ["kind" as const]), ...(legacy?.currency ? [] : ["currency" as const]), "account"];
  const [idx, setIdx] = useState(0);
  const step = steps[idx]!;

  const [kind, setKind] = useState<ProfileKind | null>(legacy?.kind ?? null);
  const [currency, setCurrency] = useState<BaseCurrency>(() => legacy?.currency ?? suggestCurrency(typeof navigator === "undefined" ? [] : navigator.languages));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState("");
  const [busy, setBusy] = useState(false);
  const ids = { email: useId(), password: useId(), confirm: useId(), code: useId(), server: useId() };

  const titles: Record<Step, { h: string; p: string }> = {
    kind: { h: "¿Cómo recibes tus ingresos?", p: "Así adaptamos tu presupuesto. Puedes cambiarlo cuando quieras en Perfil." },
    currency: { h: "¿En qué moneda manejas tu dinero?", p: "Todos tus montos se guardan en esta moneda. Puedes cambiarla en Perfil, pero los montos no se convierten." },
    account: { h: "Crea tu cuenta", p: "Con este correo y contraseña entras a tus finanzas. Es la única cuenta de la app: nadie más podrá crear otra." },
  };

  const validate = (): FieldErrors => {
    const e: FieldErrors = {};
    if (!EMAIL_RE.test(email.trim())) e.email = "Escribe un correo válido, por ejemplo tu@correo.com.";
    if (password.length < 10) e.password = "La contraseña debe tener al menos 10 caracteres.";
    else if (password.length > 200) e.password = "La contraseña puede tener hasta 200 caracteres.";
    if (confirm !== password) e.confirm = "Las contraseñas no coinciden.";
    if (status.setupCodeRequired && !code.trim()) e.code = "Escribe el código de configuración.";
    return e;
  };

  const next = async (ev?: FormEvent) => {
    ev?.preventDefault();
    if (step === "kind" && !kind) return;
    if (step !== "account") {
      setIdx((i) => i + 1);
      return;
    }
    const e = validate();
    setErrors(e);
    setServerError("");
    if (Object.keys(e).length) return;
    setBusy(true);
    const r = await authPost("setup", {
      email,
      password,
      kind: kind ?? "salaried",
      baseCurrency: currency,
      ...(status.setupCodeRequired ? { setupCode: code } : {}),
    });
    setBusy(false);
    if (r.status === 200) {
      saveViewCurrency(legacy?.currency ?? currency);
      onDone();
      return;
    }
    if (r.status === 409) {
      // Alguien la creó antes (u otra pestaña): pasa al login.
      onDone();
      return;
    }
    if (r.status === 403) {
      setErrors({ code: "El código de configuración no es correcto." });
      return;
    }
    setServerError(r.status === 400 ? "Revisa los datos: correo válido y contraseña de 10 a 200 caracteres." : (r.error ?? "No se pudo crear la cuenta. Intenta de nuevo."));
  };

  const err = (k: keyof FieldErrors) =>
    errors[k] ? (
      <span id={ids[k]} className="mt-1 block text-sm text-[var(--fy-rose)]">
        {errors[k]}
      </span>
    ) : null;

  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <form onSubmit={next} noValidate className="w-full max-w-md rounded-[24px] bg-card p-5 shadow-[var(--fy-shadow)] sm:p-7">
        <Logo size={40} />
        {steps.length > 1 && (
          <p className="mt-4 text-xs text-[var(--fy-faint)]">
            Paso {idx + 1} de {steps.length}
          </p>
        )}
        <h1 className={`${steps.length > 1 ? "mt-1" : "mt-4"} text-2xl font-semibold tracking-[-0.02em]`}>{titles[step].h}</h1>
        <p className="mt-1 mb-5 text-sm text-muted-foreground">{titles[step].p}</p>

        {step === "kind" && <ProfileKindPicker value={kind} onChange={setKind} />}
        {step === "currency" && <CurrencyPicker value={currency} onChange={setCurrency} />}
        {step === "account" && (
          <div className="grid gap-3">
            <label className={fieldLabel}>
              Correo
              <TextField className="mt-1" label="Correo" type="email" autoComplete="username" max={120} placeholder="tu@correo.com" value={email} onChange={setEmail} describedBy={errors.email ? ids.email : undefined} invalid={!!errors.email} />
              {err("email")}
            </label>
            <label className={fieldLabel}>
              Contraseña
              <TextField className="mt-1" label="Contraseña" type="password" autoComplete="new-password" max={200} placeholder="Mínimo 10 caracteres" value={password} onChange={setPassword} describedBy={errors.password ? ids.password : undefined} invalid={!!errors.password} />
              {err("password")}
            </label>
            <label className={fieldLabel}>
              Repite la contraseña
              <TextField className="mt-1" label="Repite la contraseña" type="password" autoComplete="new-password" max={200} placeholder="La misma contraseña" value={confirm} onChange={setConfirm} describedBy={errors.confirm ? ids.confirm : undefined} invalid={!!errors.confirm} />
              {err("confirm")}
            </label>
            {status.setupCodeRequired && (
              <label className={fieldLabel}>
                Código de configuración
                <TextField className="mt-1" label="Código de configuración" type="password" autoComplete="off" max={200} placeholder="El que definiste en SETUP_CODE" value={code} onChange={setCode} describedBy={errors.code ? ids.code : undefined} invalid={!!errors.code} />
                {err("code")}
              </label>
            )}
            {serverError && (
              <p id={ids.server} role="alert" className="text-sm text-[var(--fy-rose)]">
                {serverError}
              </p>
            )}
            {Object.keys(errors).length > 0 && (
              <p role="alert" className="sr-only">
                Hay {Object.keys(errors).length === 1 ? "un campo" : "campos"} por corregir.
              </p>
            )}
          </div>
        )}

        <div className="mt-5 flex gap-2.5">
          {idx > 0 && (
            <button type="button" className={secondaryBtn} onClick={() => setIdx((i) => i - 1)}>
              Atrás
            </button>
          )}
          <button type="submit" disabled={(step === "kind" && !kind) || busy} className={primaryBtn}>
            {busy && <LoaderCircle size={16} className="animate-spin" aria-hidden />}
            {step === "account" ? "Crear cuenta y entrar" : "Continuar"}
          </button>
        </div>
      </form>
    </main>
  );
}
