import { useState } from "react";
import { baseCurrency, addIncome, localToday, monthOf, removeIncome, toDisplay, updateIncome, variableIncome, secondaryCurrency } from "../shared/calc";
import { uid } from "../shared/defaults";
import { money } from "../shared/format";
import { MAX_INCOMES, fitsBodyLimit, isValidIsoDate, type Income, type IncomeBasis } from "../shared/schema";
import { AmountField, Card, CardHead, DeleteButton, EditButton, SelectField, TextField, recordDateError } from "../ui/primitives";
import { useBudget, useStore } from "../store";

const inputBase =
  "h-12 w-full rounded-xl border-[1.5px] border-border bg-muted px-3.5 text-[15px] text-foreground outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/70 focus-visible:border-[var(--fy-600)] focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--fy-600)_20%,transparent)]";

const dateFmt = new Intl.DateTimeFormat("es-CR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtDate = (d: string) => (isValidIsoDate(d) ? dateFmt.format(new Date(`${d}T00:00:00Z`)) : d);
const monthFmt = new Intl.DateTimeFormat("es-CR", { month: "long", timeZone: "UTC" });
const fmtMonth = (m: string) => monthFmt.format(new Date(`${m}-01T00:00:00Z`));

const BASIS_OPTIONS: { value: IncomeBasis; label: string }[] = [
  { value: "average", label: "Promedio de los últimos 3 meses" },
  { value: "lowest", label: "El mes más bajo (más prudente)" },
];

const secondaryBtn =
  "fy-focus inline-flex min-h-11 items-center justify-center rounded-full border-[1.5px] border-border px-5 text-sm font-medium transition-colors hover:bg-[var(--fy-soft)]";

/** Edición en la misma fila de un ingreso variable anotado (monto, fecha y nota). */
function IncomeEditor({ i, onSave, onCancel }: { i: Income; onSave: (patch: Partial<Omit<Income, "id">>) => string | null; onCancel: () => void }) {
  const now = localToday();
  const [amount, setAmount] = useState(i.amount);
  const [date, setDate] = useState(i.date);
  const [note, setNote] = useState(i.note);
  const [error, setError] = useState<string | null>(null);
  const dateError = recordDateError(date, now, "ingreso");
  const save = () => {
    if (!(amount > 0)) return setError("Escribe un monto mayor que cero.");
    if (dateError) return setError(dateError);
    setError(onSave({ amount, date, note: note.trim().slice(0, 60) }));
  };
  return (
    <div className="rounded-[14px] bg-card p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-muted-foreground">
          Monto
          <AmountField className="mt-1" label="Monto del ingreso (editando)" periodic={false} value={amount} onChange={setAmount} />
        </label>
        <label className="block text-xs font-medium text-muted-foreground">
          Fecha
          <input type="date" aria-label="Fecha del ingreso (editando)" className={`${inputBase} mt-1`} value={date} min="2000-01-01" max={now} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="block text-xs font-medium text-muted-foreground sm:col-span-2">
          Nota (opcional)
          <TextField className="mt-1" label="Nota del ingreso (editando)" placeholder="Ej. Proyecto para cliente X" max={60} value={note} onChange={setNote} />
        </label>
      </div>
      {(error || dateError) && (
        <p role="alert" className="mt-2 text-sm text-[var(--fy-rose)]">
          {error ?? dateError}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={save} className="fy-primary fy-focus inline-flex h-11 items-center justify-center rounded-full px-5 text-sm font-medium">
          Guardar
        </button>
        <button type="button" onClick={onCancel} className={secondaryBtn}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

export function VariableIncomes() {
  const b = useBudget();
  const { update, view, status } = useStore();
  const now = localToday();
  const month = monthOf(now);
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(now);
  const [note, setNote] = useState("");
  const [tooBig, setTooBig] = useState(false);
  const [saved, setSaved] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);

  const baseCur = baseCurrency(b);
  const activeCur = view.currency === baseCur || view.currency === secondaryCurrency(baseCur) ? view.currency : baseCur;
  const show = (amt: number) => money(toDisplay(amt, "monthly", activeCur, b.exchangeRate, baseCur), activeCur);
  const vi = variableIncome(b, month);
  const incomes = b.incomes ?? [];
  const dateOk = isValidIsoDate(date) && date >= "2000-01-01";
  const validDate = dateOk && date <= now;
  const full = incomes.length >= MAX_INCOMES;
  const canSave = amount > 0 && validDate && !full;

  const save = () => {
    if (!canSave) return;
    const income = { id: uid(), date, amount, note: note.trim() };
    if (!fitsBodyLimit(addIncome(b, income))) {
      setTooBig(true);
      setSaved("");
      return;
    }
    update((x) => addIncome(x, income));
    setTooBig(false);
    setAmount(0);
    setNote("");
    setSaved("Ingreso anotado");
  };

  const saveEdit = (id: string, patch: Partial<Omit<Income, "id">>): string | null => {
    const next = updateIncome(b, id, patch);
    if (next === b) return "No se pudo guardar: revisa el monto y la fecha.";
    if (!fitsBodyLimit(next)) return "Tu presupuesto ya no tiene espacio. Borra ingresos o gastos antiguos.";
    update((x) => updateIncome(x, id, patch));
    setEditingId(null);
    setSaved("Ingreso actualizado");
    return null;
  };

  const pct = vi.estimate > 0 ? Math.min(100, Math.max(0, Math.round((vi.current / vi.estimate) * 100))) : 0;
  const diff = vi.estimate - vi.current;

  return (
    <Card>
      <CardHead title="Ingresos variables" hint="Anota cada ingreso cuando lo recibes" />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-muted-foreground">
          Monto
          <AmountField className="mt-1" label="Monto del ingreso" periodic={false} value={amount} onChange={(v) => { setAmount(v); setSaved(""); }} />
        </label>
        <label className="block text-xs font-medium text-muted-foreground">
          Fecha
          <input
            type="date"
            aria-label="Fecha del ingreso"
            className={`${inputBase} mt-1`}
            value={date}
            min="2000-01-01"
            max={now}
            onChange={(e) => {
              setDate(e.target.value);
              setSaved("");
            }}
          />
        </label>
        <label className="block text-xs font-medium text-muted-foreground sm:col-span-2">
          Nota (opcional)
          <TextField className="mt-1" label="Nota del ingreso" placeholder="Ej. Proyecto para cliente X" max={60} value={note} onChange={(v) => { setNote(v); setSaved(""); }} />
        </label>
      </div>
      {!validDate && (
        <p role="alert" className="mt-3 text-sm text-[var(--fy-rose)]">
          {date === "" ? "Elige la fecha del ingreso." : dateOk ? "La fecha no puede ser futura." : "Escribe una fecha válida (desde el año 2000)."}
        </p>
      )}
      {full && (
        <p role="alert" className="mt-3 text-sm text-[var(--fy-rose)]">
          Llegaste al máximo de {MAX_INCOMES} ingresos guardados. Borra los más antiguos para anotar más.
        </p>
      )}
      {tooBig && !full && (
        <p role="alert" className="mt-3 text-sm text-[var(--fy-rose)]">
          Tu presupuesto ya no tiene espacio para más registros. Borra ingresos o gastos antiguos.
        </p>
      )}
      <button
        type="button"
        disabled={!canSave}
        onClick={save}
        className="fy-primary fy-focus mt-3 inline-flex h-12 w-full items-center justify-center rounded-full px-6 text-[15px] font-medium disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
      >
        Anotar ingreso
      </button>
      <p role="status" aria-live="polite" className="mt-2 text-sm text-[var(--good)]">
        {status === "invalid" || status === "error" || status === "conflict" ? "" : saved}
      </p>

      <div className="mt-4">
        <p className="mb-1 text-sm font-medium text-muted-foreground">Base para tu presupuesto</p>
        <SelectField
          label="Base para tu presupuesto"
          value={vi.basis}
          onChange={(v) => update((x) => ({ ...x, incomeBasis: v as IncomeBasis }))}
          options={BASIS_OPTIONS}
        />
      </div>

      <div className="mt-4 rounded-[14px] bg-muted p-3 text-sm sm:p-4">
        {vi.source === "history" && vi.average !== null && vi.lowest !== null ? (
          <>
            <ul className="space-y-0.5">
              {vi.months.map((m) => (
                <li key={m.month}>
                  <span className="capitalize">{fmtMonth(m.month)}</span>: <span className="num">{show(m.total)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2">
              Promedio <span className="num">{show(vi.average)}</span> · Mes más bajo <span className="num">{show(vi.lowest)}</span>
            </p>
            <p className="mt-1 font-bold">
              Tu presupuesto usa <span className="num">{show(vi.estimate)}</span> al mes de ingreso variable.
            </p>
          </>
        ) : (
          <p>
            Todavía no tienes un mes completo anotado (el mes en que empiezas no cuenta, porque puede estar incompleto). Mientras tanto se usa tu
            estimado de <span className="num">{show(vi.estimate)}</span>; en cuanto cierre un mes completo con ingresos anotados, se usará lo que anotes.
          </p>
        )}
      </div>

      <div className="mt-4">
        <p className="text-sm">
          Recibido en {fmtMonth(month)}: <strong className="num">{show(vi.current)}</strong>
        </p>
        {vi.estimate > 0 && (
          <>
            <div
              role="progressbar"
              aria-label="Ingreso recibido frente a lo presupuestado"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-valuetext={`${pct}% de lo presupuestado`}
              className="mt-1.5 h-2 overflow-hidden rounded-full bg-border"
            >
              <div className="h-full rounded-full bg-[var(--fy-700)]" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {diff >= 0 ? (
                <>Te faltan <span className="num">{show(diff)}</span> para lo presupuestado</>
              ) : (
                <>Vas <span className="num">{show(-diff)}</span> por encima de lo presupuestado</>
              )}
            </p>
          </>
        )}
      </div>

      {incomes.length > 0 && (
        <details className="mt-4 rounded-[14px] bg-muted px-3 py-1">
          <summary className="fy-focus flex min-h-11 cursor-pointer items-center text-sm font-medium">Historial de ingresos ({incomes.length})</summary>
          <ul className="divide-y divide-border">
            {incomes.map((i) =>
              editingId === i.id ? (
                <li key={i.id} className="py-2">
                  <IncomeEditor i={i} onSave={(patch) => saveEdit(i.id, patch)} onCancel={() => setEditingId(null)} />
                </li>
              ) : (
                <li key={i.id} className="flex items-center gap-1 py-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                      <span>{fmtDate(i.date)}</span>
                      <strong className="num">{show(i.amount)}</strong>
                    </div>
                    {i.note && <div className="truncate text-xs text-muted-foreground">{i.note}</div>}
                  </div>
                  <EditButton label={`Editar ingreso de ${show(i.amount)} del ${fmtDate(i.date)}`} onClick={() => setEditingId(i.id)} />
                  <DeleteButton
                    label={`Borrar ingreso de ${show(i.amount)} del ${fmtDate(i.date)}`}
                    onClick={() => {
                      if (window.confirm("¿Borrar este ingreso?")) {
                        update((x) => removeIncome(x, i.id));
                        if (editingId === i.id) setEditingId(null);
                      }
                    }}
                  />
                </li>
              ),
            )}
          </ul>
        </details>
      )}
    </Card>
  );
}
