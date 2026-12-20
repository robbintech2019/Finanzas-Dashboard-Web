import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { MCard } from "@/components/ui/fy";
import { baseCurrency, fromDisplay, secondaryCurrency, toDisplay } from "../shared/calc";
import { currencySymbol, formatTyped, parseTyped, typedDecimalSep, type DecimalSep } from "../shared/format";
import { useBudget, useStore } from "../store";
import { isValidIsoDate } from "../shared/schema";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <MCard className={className}>{children}</MCard>;
}

export function CardHead({ title, hint, right }: { title: string; hint?: string; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div>
        <h2 className="text-[18px] leading-tight font-medium tracking-[-0.02em]">{title}</h2>
        {hint && <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>}
      </div>
      {right && <div className="shrink-0 text-right">{right}</div>}
    </div>
  );
}

const inputBase =
  "h-12 w-full rounded-xl border-[1.5px] border-border bg-muted px-3.5 text-[15px] text-foreground outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/70 focus-visible:border-[var(--fy-600)] focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--fy-600)_20%,transparent)]";

export function TextField({
  value,
  onChange,
  label,
  placeholder,
  max = 80,
  className = "",
  type = "text",
  autoComplete,
  describedBy,
  invalid,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  placeholder?: string;
  max?: number;
  className?: string;
  type?: "text" | "email" | "password";
  autoComplete?: string;
  /** id del mensaje de error o ayuda que describe el campo. */
  describedBy?: string;
  invalid?: boolean;
}) {
  return (
    <input
      aria-label={label}
      className={`${inputBase} ${className}`}
      type={type}
      value={value}
      maxLength={max}
      placeholder={placeholder ?? label}
      autoComplete={autoComplete}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      spellCheck={type === "text" ? undefined : false}
      autoCapitalize={type === "text" ? undefined : "none"}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function TextArea({
  value,
  onChange,
  label,
  max = 800,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  max?: number;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-muted-foreground">
        {label}
      </label>
      <textarea
        id={id}
        rows={3}
        maxLength={max}
        className="w-full resize-y rounded-xl border-[1.5px] border-border bg-muted px-3.5 py-3 text-[15px] leading-[1.5] outline-none transition-[border-color,box-shadow] focus-visible:border-[var(--fy-600)] focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--fy-600)_20%,transparent)]"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** Número → texto con el separador decimal de la moneda principal (ver `setNumberLocale`). */
const fromNumber = (v: number, sep: DecimalSep, allowNegative = false) =>
  v ? formatTyped(String(v).replace(".", sep), sep, allowNegative) : "";

/** Campo numérico crudo (sin conversión de moneda ni periodo), con separadores de miles al escribir. */
export function NumberField({
  value,
  onChange,
  label,
  prefix,
  suffix,
  className = "",
  allowNegative = false,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  prefix?: string;
  suffix?: string;
  className?: string;
  /** Acepta un «-» al inicio (saldo de una cuenta que quedó en negativo). */
  allowNegative?: boolean;
}) {
  const [raw, setRaw] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  // Coma o punto decimal según la moneda principal (CRC: 1.234,56 · USD: 1,234.56).
  const sep = typedDecimalSep();
  const text = raw ?? fromNumber(value, sep, allowNegative);

  // Mantiene el cursor junto al mismo dígito después de reformatear.
  useLayoutEffect(() => {
    if (caret.current !== null && ref.current) {
      ref.current.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  });

  return (
    <div className={`relative ${className}`}>
      {prefix && (
        <span aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">
          {prefix}
        </span>
      )}
      <input
        ref={ref}
        aria-label={label}
        inputMode="decimal"
        placeholder="0"
        className={`${inputBase} num text-right ${suffix ? "pr-8" : ""}`}
        // El espacio a la izquierda crece con el símbolo (₡, US$, MX$, COP…) para que no tape el número.
        style={prefix ? { paddingLeft: `calc(${prefix.length}ch + 1.25rem)` } : undefined}
        value={text}
        onFocus={() => setRaw(fromNumber(value, sep, allowNegative))}
        onBlur={() => setRaw(null)}
        onChange={(e) => {
          const el = e.target;
          const pos = el.selectionStart ?? el.value.length;
          const significant = sep === "," ? (allowNegative ? /[-\d,]/ : /[\d,]/) : allowNegative ? /[-\d.]/ : /[\d.]/;
          const sig = (t: string) => [...t].filter((ch) => significant.test(ch)).length;
          const before = sig(el.value.slice(0, pos));
          const formatted = formatTyped(el.value, sep, allowNegative);
          // posición en el texto nuevo tras `before` caracteres significativos
          let seen = 0;
          let at = formatted.length;
          if (before === 0) at = 0;
          else
            for (let i = 0; i < formatted.length; i++) {
              if (significant.test(formatted[i]!)) seen++;
              if (seen === before) {
                at = i + 1;
                break;
              }
            }
          caret.current = at;
          setRaw(formatted);
          const n = parseTyped(formatted, sep, allowNegative);
          if (n !== null) onChange(n);
        }}
      />
      {suffix && (
        <span aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">
          {suffix}
        </span>
      )}
    </div>
  );
}

/** Importe guardado en la moneda principal, por mes; se muestra según el periodo y la moneda elegidos. */
export function AmountField({
  value,
  onChange,
  label,
  periodic = true,
  className = "",
}: {
  value: number;
  onChange: (baseMonthly: number) => void;
  label: string;
  periodic?: boolean;
  className?: string;
}) {
  const { view } = useStore();
  const b = useBudget();
  const baseCur = baseCurrency(b);
  const secCur = secondaryCurrency(baseCur);
  const activeCur = view.currency === baseCur || view.currency === secCur ? view.currency : baseCur;
  const period = periodic ? view.period : "monthly";
  const shown = toDisplay(value, period, activeCur, b.exchangeRate, baseCur);
  return (
    <NumberField
      className={className}
      label={label}
      prefix={currencySymbol(activeCur)}
      value={Math.round(shown * 100) / 100}
      onChange={(n) => onChange(Math.min(fromDisplay(n, period, activeCur, b.exchangeRate, baseCur), 1e12))}
    />
  );
}

export function IconButton({
  label,
  onClick,
  children,
  tone = "default",
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  tone?: "default" | "danger";
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--fy-soft)] ${
        tone === "danger" ? "hover:text-[var(--fy-rose)]" : "hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

export const DeleteButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <IconButton label={label} onClick={onClick} tone="danger">
    <Trash2 size={18} aria-hidden />
  </IconButton>
);

/** Lápiz para editar un registro (mismo tamaño de 44 px que DeleteButton). */
export const EditButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <IconButton label={label} onClick={onClick}>
    <Pencil size={17} aria-hidden />
  </IconButton>
);

/** Mensaje para una fecha de registro (gasto o ingreso): vacía, inválida o futura. null si está bien. */
export function recordDateError(date: string, today: string, what: string): string | null {
  if (date === "") return `Elige la fecha del ${what}.`;
  if (!isValidIsoDate(date) || date < "2000-01-01") return "Escribe una fecha válida (desde el año 2000).";
  if (date > today) return "La fecha no puede ser futura.";
  return null;
}

export function AddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-dashed border-[var(--fy-hatch)] text-sm font-medium text-[var(--fy-text)] transition-colors hover:border-[var(--fy-600)] hover:bg-[var(--fy-soft)] focus-visible:shadow-[0_0_0_3px_var(--card),0_0_0_5px_var(--fy-600)]"
    >
      <Plus size={18} aria-hidden />
      {children}
    </button>
  );
}

export function Stat({ label, value, tone }: { label: string; value: string; tone?: "good" | "bad" }) {
  return (
    <div>
      <div className="text-[13.5px] text-muted-foreground">{label}</div>
      <div
        className={`num text-2xl font-semibold ${
          tone === "bad" ? "text-[var(--fy-rose)]" : tone === "good" ? "text-[var(--good)]" : ""
        }`}
      >
        {value}
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-[14px] bg-muted px-3 py-5 text-center text-[13.5px] text-muted-foreground">{children}</p>;
}

/** Selector con flecha propia y espacio suficiente (la nativa queda pegada al texto). */
export function SelectField({
  value,
  onChange,
  label,
  options,
  className = "",
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  options: { value: string; label: string }[];
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputBase} cursor-pointer appearance-none pr-10`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden size={18} strokeWidth={2} className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}
