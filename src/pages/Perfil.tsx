import { useRef, useState, type FormEvent } from "react";
import { Check, Copy, Download, KeyRound, Link2, LogOut, Monitor, Moon, Sun, TriangleAlert, Upload } from "lucide-react";
import { Card, CardHead, SelectField, TextField } from "../ui/primitives";
import { ViewHead } from "@/components/ui/fy";
import { ProfileKindPicker } from "@/components/ProfileOnboarding";
import { baseCurrency, localToday, profileKind, sanitizeAccountRefs, setGuideHidden } from "../shared/calc";
import { CURRENCY_META } from "../shared/format";
import { CURRENCIES, budgetSchema, fitsBodyLimit, type BaseCurrency } from "../shared/schema";
import { useBudget, useStore } from "../store";
import { useThemePref, type ThemePref } from "@/theme";
import { useAuth } from "@/auth";

const THEMES: { id: ThemePref; label: string; icon: typeof Monitor }[] = [
  { id: "auto", label: "Automático", icon: Monitor },
  { id: "light", label: "Claro", icon: Sun },
  { id: "dark", label: "Oscuro", icon: Moon },
];

const ACCENTS = [
  { hex: "#1d4f91", label: "Azul ejecutivo" },
  { hex: "#1f4fa8", label: "Océano" },
  { hex: "#0f766e", label: "Turquesa" },
  { hex: "#1d7347", label: "Bosque" },
];

function Appearance() {
  const [themePref, setThemePref] = useThemePref();
  const [accent, setAccent] = useState(() => {
    try {
      return localStorage.getItem("pf-accent") ?? "#1d4f91";
    } catch {
      return "#1d4f91";
    }
  });
  const pick = (hex: string) => {
    setAccent(hex);
    document.documentElement.style.setProperty("--fy-a", hex);
    try {
      localStorage.setItem("pf-accent", hex);
    } catch {
      /* sin almacenamiento */
    }
  };
  return (
    <Card>
      <CardHead title="Apariencia" hint="El tema y el color de acento se guardan solo en este dispositivo." />
      <p className="mb-2 text-xs font-medium text-muted-foreground">Tema</p>
      <div role="radiogroup" aria-label="Tema" className="mb-4 flex flex-wrap gap-2">
        {THEMES.map((t) => {
          const on = t.id === themePref;
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setThemePref(t.id)}
              className={`fy-focus inline-flex h-11 items-center gap-2 rounded-full px-4 text-[14.5px] font-medium transition-[background-color,box-shadow] duration-300 ${
                on ? "bg-[var(--fy-soft)] text-foreground shadow-[inset_0_0_0_2px_var(--fy-600)]" : "bg-muted text-muted-foreground shadow-[inset_0_0_0_1.5px_var(--border)] hover:text-foreground"
              }`}
            >
              <Icon className="h-4 w-4" strokeWidth={1.9} aria-hidden />
              {t.label}
            </button>
          );
        })}
      </div>
      <p className="mb-2 text-xs font-medium text-muted-foreground">Color de acento</p>
      <div role="radiogroup" aria-label="Color de acento" className="flex flex-wrap gap-2.5">
        {ACCENTS.map((a) => {
          const on = a.hex.toLowerCase() === accent.toLowerCase();
          return (
            <button
              key={a.hex}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => pick(a.hex)}
              className={`fy-focus inline-flex h-11 items-center gap-2.5 rounded-full pr-4 pl-2 text-[14.5px] font-medium transition-[background-color,box-shadow] duration-300 ${
                on ? "bg-[var(--fy-soft)] text-foreground shadow-[inset_0_0_0_2px_var(--fy-600)]" : "bg-muted text-muted-foreground shadow-[inset_0_0_0_1.5px_var(--border)] hover:text-foreground"
              }`}
            >
              <span className="grid h-7 w-7 flex-none place-items-center rounded-full text-white" style={{ background: a.hex }}>
                {on ? <Check className="h-4 w-4" strokeWidth={2.6} aria-hidden /> : null}
              </span>
              {a.label}
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function McpInfoCard() {
  const [copied, setCopied] = useState(false);
  const mcpUrl = `${location.origin}/mcp`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* portapapeles bloqueado */
    }
  };

  return (
    <Card>
      <CardHead title="Conectar con una IA (MCP)" hint="Endpoint Streamable HTTP con 31 herramientas. Protege el acceso con el secreto MCP_TOKEN (Authorization: Bearer)." />
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted p-3">
        <Link2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <code className="min-w-0 flex-1 truncate text-sm font-medium">{mcpUrl}</code>
        <button
          type="button"
          onClick={copy}
          className="fy-focus inline-flex h-9 items-center gap-1.5 rounded-full bg-card px-3.5 text-xs font-medium shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--fy-soft)]"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-[var(--good)]" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
          {copied ? "Copiada" : "Copiar URL"}
        </button>
      </div>
    </Card>
  );
}

function BackupCard() {
  const b = useBudget();
  const { update } = useStore();
  const inputRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const download = () => {
    const blob = new Blob([JSON.stringify(b, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `finanzas-respaldo-${localToday()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const restore = async (file: File | undefined) => {
    if (!file) return;
    setMsg(null);
    try {
      const parsed = budgetSchema.safeParse(JSON.parse(await file.text()));
      if (!parsed.success || !fitsBodyLimit(parsed.data)) {
        setMsg({ ok: false, text: "El archivo no es un respaldo válido o supera el límite de tamaño." });
        return;
      }
      if (!window.confirm("¿Reemplazar tus datos actuales con este respaldo?")) return;
      // Un gasto que apunta a una cuenta que no está en el respaldo queda sin cuenta.
      const data = sanitizeAccountRefs(parsed.data);
      update(() => data);
      setMsg({ ok: true, text: "Respaldo restaurado y guardado." });
    } catch {
      setMsg({ ok: false, text: "No se pudo leer el archivo JSON." });
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <Card>
      <CardHead title="Respaldo de tus datos" hint="Descarga una copia en JSON o restaura un respaldo anterior." />
      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={download}
          className="fy-focus inline-flex min-h-11 items-center gap-2 rounded-full border-[1.5px] border-border px-5 text-sm font-medium transition-colors hover:bg-[var(--fy-soft)]"
        >
          <Download className="h-4 w-4" aria-hidden />
          Descargar respaldo (JSON)
        </button>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="fy-focus inline-flex min-h-11 items-center gap-2 rounded-full border-[1.5px] border-border px-5 text-sm font-medium transition-colors hover:bg-[var(--fy-soft)]"
        >
          <Upload className="h-4 w-4" aria-hidden />
          Importar respaldo
        </button>
        <input ref={inputRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void restore(e.target.files?.[0])} />
      </div>
      {msg && (
        <p role="status" className={`mt-3 flex items-center gap-1.5 text-sm ${msg.ok ? "text-[var(--good)]" : "text-[var(--fy-rose)]"}`}>
          {!msg.ok && <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />}
          {msg.text}
        </p>
      )}
    </Card>
  );
}

const outlineBtn =
  "fy-focus inline-flex min-h-11 items-center gap-2 rounded-full border-[1.5px] border-border px-5 text-sm font-medium transition-colors hover:bg-[var(--fy-soft)] disabled:cursor-not-allowed disabled:opacity-50";

/** Correo de la cuenta, cambio de contraseña y cerrar sesión. */
function AccountCard() {
  const { email, logout, changePassword } = useAuth();
  const { status } = useStore();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // No se cierra la sesión con cambios sin guardar: se perderían.
  const pending = status === "saving" || status === "error";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!current) return setMsg({ ok: false, text: "Escribe tu contraseña actual." });
    if (next.length < 10) return setMsg({ ok: false, text: "La contraseña nueva debe tener al menos 10 caracteres." });
    if (next !== confirm) return setMsg({ ok: false, text: "Las contraseñas nuevas no coinciden." });
    setBusy(true);
    const err = await changePassword(current, next);
    setBusy(false);
    if (err) return setMsg({ ok: false, text: err });
    setCurrent("");
    setNext("");
    setConfirm("");
    setOpen(false);
    setMsg({ ok: true, text: "Contraseña cambiada. Cerramos las sesiones en otros dispositivos." });
  };

  return (
    <Card>
      <CardHead title="Cuenta y seguridad" hint="La única cuenta de esta app." />
      <p className="text-sm">
        Entraste como <strong className="font-medium break-all">{email}</strong>
      </p>
      {open ? (
        <form onSubmit={submit} noValidate className="mt-3 grid gap-3 rounded-[14px] bg-muted p-3 sm:grid-cols-3">
          <label className="block text-xs font-medium text-muted-foreground">
            Contraseña actual
            <TextField className="mt-1" label="Contraseña actual" type="password" autoComplete="current-password" max={200} placeholder="Actual" value={current} onChange={setCurrent} />
          </label>
          <label className="block text-xs font-medium text-muted-foreground">
            Contraseña nueva
            <TextField className="mt-1" label="Contraseña nueva" type="password" autoComplete="new-password" max={200} placeholder="Mínimo 10 caracteres" value={next} onChange={setNext} />
          </label>
          <label className="block text-xs font-medium text-muted-foreground">
            Repite la nueva
            <TextField className="mt-1" label="Repite la contraseña nueva" type="password" autoComplete="new-password" max={200} placeholder="La misma" value={confirm} onChange={setConfirm} />
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-3">
            <button type="submit" disabled={busy} className="fy-primary fy-focus inline-flex h-11 items-center justify-center rounded-full px-5 text-sm font-medium disabled:opacity-70">
              Guardar contraseña
            </button>
            <button
              type="button"
              className={outlineBtn}
              onClick={() => {
                setOpen(false);
                setMsg(null);
              }}
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2.5">
        {!open && (
          <button
            type="button"
            className={outlineBtn}
            onClick={() => {
              setOpen(true);
              setMsg(null);
            }}
          >
            <KeyRound className="h-4 w-4" aria-hidden />
            Cambiar contraseña
          </button>
        )}
        <button type="button" className={outlineBtn} disabled={pending} onClick={() => void logout()}>
          <LogOut className="h-4 w-4" aria-hidden />
          Cerrar sesión
        </button>
      </div>
      {pending && <p className="mt-2 text-xs text-muted-foreground">Espera a que se guarden tus cambios para cerrar sesión.</p>}
      <p role="status" className={`mt-3 flex items-center gap-1.5 text-sm ${msg?.ok ? "text-[var(--good)]" : "text-[var(--fy-rose)]"}`}>
        {msg && !msg.ok && <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />}
        {msg?.text}
      </p>
    </Card>
  );
}

export function Perfil({ go }: { go: (p: string) => void }) {
  const b = useBudget();
  const { update, setView } = useStore();
  const setName = (name: string) => update((x) => ({ ...x, profile: { ...x.profile, name } }));
  const curBase = baseCurrency(b);
  const currencyOptions = CURRENCIES.map((c) => ({ value: c, label: CURRENCY_META[c].label }));

  return (
    <div className="space-y-4">
      <ViewHead title="Perfil" sub="Tu nombre, moneda y aspecto de la app." id="fy-h-perfil" />

      <Card>
        <CardHead title="Tu nombre" hint="Se usa para saludarte en el Resumen." />
        <TextField label="Nombre" value={b.profile.name} onChange={setName} />
      </Card>

      <Card>
        <CardHead title="Moneda principal" hint="Elige la moneda en la que guardas tu presupuesto. Puedes alternar con moneda secundaria en la barra superior." />
        <SelectField
          label="Moneda principal"
          value={curBase}
          onChange={(v) => {
            const next = v as BaseCurrency;
            // El tipo de cambio anterior no sirve para la nueva pareja de monedas: en CRC se vuelve a
            // sincronizar solo; en las demás arranca en 1 y se ajusta a mano en Presupuesto.
            update((x) =>
              x.baseCurrency === next
                ? x
                : { ...x, baseCurrency: next, exchangeAuto: next === "CRC", exchangeRate: next === "CRC" ? 445 : 1, exchangeDate: undefined },
            );
            setView({ currency: next });
          }}
          options={currencyOptions}
        />
      </Card>

      <Card>
        <CardHead title="Cómo recibes tus ingresos" hint="Cambiarlo no borra tus datos: solo muestra u oculta opciones." />
        <ProfileKindPicker value={profileKind(b)} onChange={(kind) => update((x) => ({ ...x, profile: { ...x.profile, kind } }))} />
      </Card>

      {b.guide?.hidden ? (
        <Card>
          <CardHead title="Guía de primeros pasos" hint="La ocultaste del Resumen. Puedes volver a mostrarla cuando quieras." />
          <button
            type="button"
            onClick={() => {
              update((x) => setGuideHidden(x, false));
              go("resumen");
            }}
            className="fy-focus inline-flex min-h-11 items-center justify-center rounded-full border-[1.5px] border-border px-5 text-sm font-medium transition-colors hover:bg-[var(--fy-soft)]"
          >
            Mostrar la guía en el Resumen
          </button>
        </Card>
      ) : null}

      <AccountCard />

      <McpInfoCard />

      <BackupCard />

      <Appearance />

      <p className="num pt-1 text-center text-xs text-muted-foreground">Finanzas · v{__APP_VERSION__}</p>
    </div>
  );
}
