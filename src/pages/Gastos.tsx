import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { accountKind, addExpense, baseCurrency, sectionItems, localToday, monthOf, monthSpending, removeExpense, removeMonthExpenses, secondaryCurrency, shiftMonth, toDisplay, updateExpense } from "../shared/calc";
import { uid } from "../shared/defaults";
import { money } from "../shared/format";
import { MAX_EXPENSES, fitsBodyLimit, isValidIsoDate, type Budget, type Expense, type ItemSection } from "../shared/schema";
import { AmountField, Card, CardHead, DeleteButton, EditButton, Empty, SelectField, Stat, TextField, recordDateError } from "../ui/primitives";
import { ViewHead } from "@/components/ui/fy";
import { useBudget, useStore } from "../store";

const inputBase =
  "h-12 w-full rounded-xl border-[1.5px] border-border bg-muted px-3.5 text-[15px] text-foreground outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/70 focus-visible:border-[var(--fy-600)] focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--fy-600)_20%,transparent)]";

const secondaryBtn =
  "fy-focus inline-flex min-h-11 items-center justify-center rounded-full border-[1.5px] border-border px-5 text-sm font-medium transition-colors hover:bg-[var(--fy-soft)]";

const SECTION_LABEL: Record<ItemSection, string> = { essentials: "Esenciales", savings: "Ahorro del mes", luxuries: "Lujos", giving: "Donaciones y Regalos" };
const SECTIONS: ItemSection[] = ["essentials", "savings", "luxuries", "giving"];

const dateFmt = new Intl.DateTimeFormat("es-CR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtDate = (d: string) => (isValidIsoDate(d) ? dateFmt.format(new Date(`${d}T00:00:00Z`)) : d);
const monthFmt = new Intl.DateTimeFormat("es-CR", { month: "long", year: "numeric", timeZone: "UTC" });
const fmtMonth = (m: string) => monthFmt.format(new Date(`${m}-01T00:00:00Z`));
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `ratio` null = sin presupuesto ni gasto; Infinity = gasto sin presupuesto. */
function Bar({ ratio, label }: { ratio: number | null; label: string }) {
  const pct = ratio === null ? 0 : Number.isFinite(ratio) ? Math.round(ratio * 100) : 100;
  const over = ratio !== null && ratio > 1;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(pct, 100)}
      aria-valuetext={ratio === Infinity ? "Sin presupuesto, con gastos" : over ? `${pct} %, te pasaste` : `${pct} %`}
      className="mt-1.5 h-2 overflow-hidden rounded-full bg-border"
    >
      <div className="h-full rounded-full" style={{ width: `${Math.min(pct, 100)}%`, background: over ? "var(--fy-rose)" : "var(--fy-700)" }} />
    </div>
  );
}

type Option = { value: string; label: string };

/** Opciones de cuenta de origen: «Ninguna» y las cuentas de «Tu dinero actual», agrupadas por tipo. */
function accountOptions(b: Budget): Option[] {
  const label = (k: "available" | "savings") => (k === "available" ? "Disponible hoy" : "Ahorro");
  const sorted = [...b.accounts].sort((x, y) => (accountKind(x) === accountKind(y) ? 0 : accountKind(x) === "available" ? -1 : 1));
  return [{ value: "", label: "Ninguna" }, ...sorted.map((a) => ({ value: a.id, label: `${label(accountKind(a))} · ${a.name.trim() || "Sin nombre"}` }))];
}

/** Campos de un gasto (alta y edición). `suffix` distingue las etiquetas accesibles del formulario de edición. */
function ExpenseFields({
  amount,
  setAmount,
  cat,
  setCat,
  catOptions,
  account,
  setAccount,
  accOptions,
  date,
  setDate,
  note,
  setNote,
  max,
  suffix = "",
}: {
  amount: number;
  setAmount: (v: number) => void;
  cat: string;
  setCat: (v: string) => void;
  catOptions: Option[];
  account: string;
  setAccount: (v: string) => void;
  accOptions: Option[];
  date: string;
  setDate: (v: string) => void;
  note: string;
  setNote: (v: string) => void;
  max: string;
  suffix?: string;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="block text-xs font-medium text-muted-foreground">
        Monto
        <AmountField className="mt-1" label={`Monto del gasto${suffix}`} periodic={false} value={amount} onChange={setAmount} />
      </label>
      <label className="block text-xs font-medium text-muted-foreground">
        Rubro
        <SelectField className="mt-1" label={`Rubro del gasto${suffix}`} value={cat} onChange={setCat} options={catOptions} />
      </label>
      {accOptions.length > 1 && (
        <label className="block text-xs font-medium text-muted-foreground sm:col-span-2">
          Cuenta (opcional)
          <SelectField className="mt-1" label={`Cuenta de la que sale el gasto${suffix}`} value={account} onChange={setAccount} options={accOptions} />
        </label>
      )}
      <label className="block text-xs font-medium text-muted-foreground">
        Fecha
        <input
          type="date"
          aria-label={`Fecha del gasto${suffix}`}
          className={`${inputBase} mt-1`}
          value={date}
          min="2000-01-01"
          max={max}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      <label className="block text-xs font-medium text-muted-foreground">
        Nota (opcional)
        <TextField className="mt-1" label={`Nota del gasto${suffix}`} placeholder="Ej. Supermercado" max={60} value={note} onChange={setNote} />
      </label>
    </div>
  );
}

/** Edición en la misma fila de un gasto anotado. */
function ExpenseEditor({
  e,
  catOptions,
  catExists,
  onSave,
  onCancel,
}: {
  e: Expense;
  catOptions: Option[];
  catExists: (id: string) => boolean;
  onSave: (patch: Partial<Omit<Expense, "id">>) => string | null;
  onCancel: () => void;
}) {
  const b = useBudget();
  const now = localToday();
  const [amount, setAmount] = useState(e.amount);
  // Si el rubro original se borró, arranca en «Sin rubro» (no se puede guardar un rubro que ya no existe).
  const [cat, setCat] = useState(catExists(e.cat) ? e.cat : "");
  const [account, setAccount] = useState(e.account && b.accounts.some((a) => a.id === e.account) ? e.account : "");
  const [date, setDate] = useState(e.date);
  const [note, setNote] = useState(e.note);
  const [error, setError] = useState<string | null>(null);
  const dateError = recordDateError(date, now, "gasto");

  const save = () => {
    if (!(amount > 0)) return setError("Escribe un monto mayor que cero.");
    if (dateError) return setError(dateError);
    setError(onSave({ amount, cat, date, note: note.trim().slice(0, 60), account: account || undefined }));
  };

  return (
    <div className="rounded-[14px] bg-muted p-3">
      <ExpenseFields
        amount={amount}
        setAmount={setAmount}
        cat={cat}
        setCat={setCat}
        catOptions={catOptions}
        account={account}
        setAccount={setAccount}
        accOptions={accountOptions(b)}
        date={date}
        setDate={setDate}
        note={note}
        setNote={setNote}
        max={now}
        suffix=" (editando)"
      />
      {e.cat !== "" && !catExists(e.cat) && <p className="mt-2 text-xs text-muted-foreground">El rubro original de este gasto se borró; elige otro o déjalo sin rubro.</p>}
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

export function Gastos({ go }: { go: (p: string) => void }) {
  const b = useBudget();
  const { update, view } = useStore();
  const now = localToday();
  const thisMonth = monthOf(now);
  const [month, setMonth] = useState(thisMonth);
  const defaultDate = (m: string) => (m === thisMonth ? now : `${m}-01`);
  const firstEssential = b.essentials[0]?.id ?? "";
  const [amount, setAmount] = useState(0);
  const [cat, setCat] = useState(firstEssential);
  const [date, setDate] = useState(now);
  const [note, setNote] = useState("");
  const [account, setAccount] = useState("");
  const [announce, setAnnounce] = useState("");
  const [tooBig, setTooBig] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const baseCur = baseCurrency(b);
  const secCur = secondaryCurrency(baseCur);
  const activeCur = view.currency === baseCur || view.currency === secCur ? view.currency : baseCur;
  const show = (amt: number) => money(toDisplay(amt, "monthly", activeCur, b.exchangeRate, baseCur), activeCur);
  const sp = monthSpending(b, month);
  const label = fmtMonth(month);
  const expenses = (b.expenses ?? []).filter((e) => monthOf(e.date) === month);
  const allItems = SECTIONS.flatMap((s) => sectionItems(b, s));
  const hasCats = allItems.length > 0;
  const full = (b.expenses ?? []).length >= MAX_EXPENSES;
  const dateOk = isValidIsoDate(date);
  const validDate = dateOk && date <= now;
  const canSave = amount > 0 && validDate && !full;
  const oldestMonth = full ? monthOf((b.expenses ?? [])[(b.expenses ?? []).length - 1]?.date ?? now) : null;
  const isCurrent = month >= thisMonth;
  const catExists = cat === "" || allItems.some((i) => i.id === cat);
  const catValue = catExists ? cat : "";

  const catOptions = [
    ...SECTIONS.flatMap((s) => sectionItems(b, s).map((i) => ({ value: i.id, label: `${SECTION_LABEL[s]} · ${i.name.trim() || "Sin nombre"}` }))),
    { value: "", label: "Sin rubro" },
  ];
  const catName = (id: string) => {
    if (id === "") return "Sin rubro";
    const it = allItems.find((i) => i.id === id);
    return it ? it.name.trim() || "Sin nombre" : "Rubro borrado";
  };

  const accOptions = accountOptions(b);
  const accountValue = b.accounts.some((a) => a.id === account) ? account : "";
  const accountName = (id: string | undefined) => {
    const a = id ? b.accounts.find((x) => x.id === id) : undefined;
    return a ? a.name.trim() || "Sin nombre" : null;
  };
  /** Aviso si la cuenta quedó en negativo después de un gasto. */
  const negativeNote = (next: Budget, id: string | undefined) => {
    const a = id ? next.accounts.find((x) => x.id === id) : undefined;
    return a && a.crc < 0 ? ` ${a.name.trim() || "La cuenta"} quedó en negativo.` : "";
  };

  const goMonth = (m: string) => {
    setMonth(m);
    setDate(defaultDate(m));
  };

  const save = () => {
    if (!canSave) return;
    const e: Expense = { id: uid(), date, cat: catValue, amount, note: note.trim().slice(0, 60), ...(accountValue ? { account: accountValue } : {}) };
    const next = addExpense(b, e);
    if (!fitsBodyLimit(next)) {
      setTooBig(true);
      return;
    }
    setTooBig(false);
    update((x) => addExpense(x, e));
    setAmount(0);
    setNote("");
    setMonth(monthOf(date));
    setAnnounce(`Gasto anotado.${negativeNote(next, e.account)}`);
  };

  const saveEdit = (id: string, patch: Partial<Omit<Expense, "id">>): string | null => {
    const next = updateExpense(b, id, patch);
    if (next === b) return "No se pudo guardar: revisa el monto y la fecha.";
    if (!fitsBodyLimit(next)) return "Tu presupuesto ya no tiene espacio. Borra gastos o pagos antiguos.";
    update((x) => updateExpense(x, id, patch));
    setEditingId(null);
    const newMonth = patch.date ? monthOf(patch.date) : month;
    setAnnounce(`${newMonth !== month ? `Gasto movido a ${fmtMonth(newMonth)}.` : "Gasto actualizado."}${negativeNote(next, patch.account)}`);
    return null;
  };

  const totalRatio = sp.budget > 0 ? sp.spent / sp.budget : sp.spent > 0 ? Infinity : null;
  const negative = sp.remaining < 0;
  const rowsBySection = SECTIONS.map((s) => ({ s, rows: sp.rows.filter((r) => r.section === s && (r.budget > 0 || r.spent > 0)) })).filter((g) => g.rows.length > 0);
  const showDebts = sp.debtBudget > 0 || sp.debtPaid > 0;
  const nothing = rowsBySection.length === 0 && !showDebts && sp.uncategorized <= 0;

  return (
    <div className="space-y-4">
      <ViewHead title="Gastos" sub="Lo que de verdad gastas cada mes frente a tu presupuesto." id="fy-h-gastos" />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label="Mes anterior"
          disabled={month <= "2000-01"}
          onClick={() => goMonth(shiftMonth(month, -1))}
          className="fy-focus grid size-11 place-items-center rounded-full border-[1.5px] border-border transition-colors hover:bg-[var(--fy-soft)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ChevronLeft size={18} aria-hidden />
        </button>
        <p aria-live="polite" className="min-w-[10rem] text-center text-base font-medium">
          {capFirst(label)}
        </p>
        <button
          type="button"
          aria-label="Mes siguiente"
          disabled={isCurrent}
          onClick={() => goMonth(shiftMonth(month, 1))}
          className="fy-focus grid size-11 place-items-center rounded-full border-[1.5px] border-border transition-colors hover:bg-[var(--fy-soft)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ChevronRight size={18} aria-hidden />
        </button>
        {month !== thisMonth && (
          <button type="button" className={secondaryBtn} onClick={() => goMonth(thisMonth)}>
            Volver a este mes
          </button>
        )}
      </div>

      <Card>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Stat label="Gastado" value={show(sp.spent)} />
          <Stat label="Presupuesto" value={show(sp.budget)} />
          <div className="col-span-2 sm:col-span-1">
            <Stat label={negative ? "Te pasaste" : "Te queda"} value={show(Math.abs(sp.remaining))} tone={negative ? "bad" : undefined} />
          </div>
        </div>
        <Bar ratio={totalRatio} label="Gastado frente al presupuesto del mes" />
        {view.period === "biweekly" && <p className="mt-2 text-xs text-muted-foreground">En esta pantalla los montos son del mes completo.</p>}
      </Card>

      <Card>
        <CardHead title="Anotar gasto" />
        <ExpenseFields
          amount={amount}
          setAmount={(v) => {
            setAmount(v);
            setAnnounce("");
          }}
          cat={catValue}
          setCat={setCat}
          catOptions={catOptions}
          account={accountValue}
          setAccount={setAccount}
          accOptions={accOptions}
          date={date}
          setDate={setDate}
          note={note}
          setNote={setNote}
          max={now}
        />
        {!validDate && (
          <p role="alert" className="mt-3 text-sm text-[var(--fy-rose)]">
            {date === "" ? "Elige la fecha del gasto." : dateOk ? "La fecha no puede ser futura." : "Escribe una fecha válida (desde el año 2000)."}
          </p>
        )}
        {full && oldestMonth && (
          <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm text-[var(--fy-rose)]">
            <span>
              Llegaste al máximo de {MAX_EXPENSES} gastos guardados. Borra los de meses antiguos para anotar más; el más antiguo con gastos es {fmtMonth(oldestMonth)}.
            </span>
            {oldestMonth !== month && (
              <button type="button" className={secondaryBtn} onClick={() => goMonth(oldestMonth)}>
                Ir a {fmtMonth(oldestMonth)}
              </button>
            )}
          </div>
        )}
        {tooBig && !full && (
          <p role="alert" className="mt-3 text-sm text-[var(--fy-rose)]">
            Tu presupuesto ya no tiene espacio para más registros. Borra gastos o pagos antiguos para anotar este.
          </p>
        )}
        {!hasCats && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted-foreground">Aún no tienes rubros. Crea tu presupuesto para comparar tus gastos.</p>
            <button type="button" className={secondaryBtn} onClick={() => go("presupuesto")}>
              Ir a Presupuesto
            </button>
          </div>
        )}
        <div className="mt-4">
          <button
            type="button"
            className="fy-primary fy-focus inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canSave}
            onClick={save}
          >
            Anotar gasto
          </button>
        </div>
        <p role="status" aria-live="polite" className={`mt-2 text-sm ${announce.includes("negativo") ? "text-[var(--fy-rose)]" : "text-[var(--good)]"}`}>
          {announce}
        </p>
      </Card>

      <Card>
        <CardHead title="Por rubro" hint={label} />
        {nothing ? (
          <Empty>Cuando anotes gastos, aquí verás cuánto te queda en cada rubro.</Empty>
        ) : (
          <div className="space-y-4">
            {rowsBySection.map(({ s, rows }) => (
              <section key={s} aria-label={SECTION_LABEL[s]}>
                <h3 className="text-xs font-medium tracking-[0.06em] text-[var(--fy-faint)] uppercase">{SECTION_LABEL[s]}</h3>
                <ul className="mt-2 space-y-3">
                  {rows.map((r) => (
                    <li key={r.id}>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                        <span className="font-medium">{r.name.trim() || "Sin nombre"}</span>
                        <span className="num text-muted-foreground">
                          {show(r.spent)} de {show(r.budget)}
                        </span>
                      </div>
                      <Bar ratio={r.ratio ?? (r.spent > 0 ? Infinity : null)} label={`Gastado en ${r.name.trim() || "Sin nombre"} frente a su presupuesto`} />
                      <p className={`num mt-1 text-xs ${r.over ? "text-[var(--fy-rose)]" : "text-muted-foreground"}`}>
                        {r.over ? `Te pasaste ${show(-r.remaining)}` : `Te quedan ${show(r.remaining)}`}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {showDebts && (
              <div>
                <h3 className="text-xs font-medium tracking-[0.06em] text-[var(--fy-faint)] uppercase">Cuotas de deudas</h3>
                <p className="num mt-2 text-sm">
                  Pagado {show(sp.debtPaid)} de {show(sp.debtBudget)}
                </p>
                <Bar ratio={sp.debtBudget > 0 ? sp.debtPaid / sp.debtBudget : sp.debtPaid > 0 ? Infinity : null} label="Pagado en cuotas de deudas frente a lo presupuestado" />
                <button type="button" onClick={() => go("deudas")} className="fy-focus mt-1 inline-flex min-h-11 items-center text-sm font-medium text-[var(--fy-text)] underline">
                  Registrar pagos en Deudas
                </button>
              </div>
            )}
            {sp.uncategorized > 0 && (
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="font-medium">Sin rubro o rubro borrado</span>
                <span className="num text-muted-foreground">{show(sp.uncategorized)}</span>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card>
        <CardHead title={`Gastos de ${label}`} />
        {expenses.length === 0 ? (
          <Empty>Aún no anotaste gastos en {label}.</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {expenses.map((e) =>
              editingId === e.id ? (
                <li key={e.id} className="py-2">
                  <ExpenseEditor
                    e={e}
                    catOptions={catOptions}
                    catExists={(id) => id === "" || allItems.some((i) => i.id === id)}
                    onSave={(patch) => saveEdit(e.id, patch)}
                    onCancel={() => setEditingId(null)}
                  />
                </li>
              ) : (
                <li key={e.id} className="flex items-center gap-1 py-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                      <span>
                        {fmtDate(e.date)} · {catName(e.cat)}
                        {accountName(e.account) && <span className="text-muted-foreground"> · desde {accountName(e.account)}</span>}
                      </span>
                      <strong className="num">{show(e.amount)}</strong>
                    </div>
                    {e.note && <div className="break-words text-xs text-muted-foreground">{e.note}</div>}
                  </div>
                  <EditButton label={`Editar gasto de ${show(e.amount)} del ${fmtDate(e.date)}`} onClick={() => setEditingId(e.id)} />
                  <DeleteButton
                    label={`Borrar gasto de ${show(e.amount)} del ${fmtDate(e.date)}`}
                    onClick={() => {
                      if (window.confirm(e.account && accountName(e.account) ? `¿Borrar este gasto? Su monto vuelve a ${accountName(e.account)}.` : "¿Borrar este gasto?")) {
                        update((x) => removeExpense(x, e.id));
                        if (editingId === e.id) setEditingId(null);
                      }
                    }}
                  />
                </li>
              ),
            )}
          </ul>
        )}
        {month < thisMonth && expenses.length > 0 && (
          <div className="mt-3">
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => {
                if (window.confirm(`Se borrarán ${expenses.length} gastos de ${label}. Los saldos de tus cuentas no cambian. No se puede deshacer.`)) update((x) => removeMonthExpenses(x, month));
              }}
            >
              Borrar todos los gastos de {label}
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}
