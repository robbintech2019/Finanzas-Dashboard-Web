import { useEffect, useRef, useState } from "react";
import { baseCurrency, goalPlan, goalsMonthly, localToday, monthOf, toDisplay, totals, secondaryCurrency } from "../shared/calc";
import { uid } from "../shared/defaults";
import { money } from "../shared/format";
import { MAX_GOALS, type Goal } from "../shared/schema";
import { AddButton, AmountField, Card, CardHead, DeleteButton, Empty, SelectField, TextField } from "../ui/primitives";
import { useBudget, useStore } from "../store";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/**
 * Fecha límite con dos selectores (mes y año): `<input type="month">` no existe en Firefox
 * ni en Safari de escritorio. Sin mes = sin fecha.
 */
function DueField({ due, label, onChange }: { due: string; label: string; onChange: (due: string) => void }) {
  const thisYear = Number(localToday().slice(0, 4));
  const [year, setYear] = useState(due ? due.slice(0, 4) : String(thisYear));
  const month = due ? due.slice(5, 7) : "";
  const first = Math.min(thisYear, Number(year));
  const years = Array.from({ length: thisYear + 30 - first + 1 }, (_, i) => String(first + i));
  return (
    <div className="mt-1 grid grid-cols-[1fr_6.5rem] gap-2">
      <SelectField
        label={`Mes límite de ${label}`}
        value={month}
        onChange={(m) => onChange(m ? `${year}-${m}` : "")}
        options={[{ value: "", label: "Sin fecha" }, ...MONTHS.map((n, i) => ({ value: String(i + 1).padStart(2, "0"), label: n }))]}
      />
      <SelectField
        label={`Año límite de ${label}`}
        value={year}
        onChange={(y) => {
          setYear(y);
          if (month) onChange(`${y}-${month}`);
        }}
        options={years.map((y) => ({ value: y, label: y }))}
      />
    </div>
  );
}

const secondaryBtn =
  "fy-focus inline-flex min-h-11 items-center justify-center rounded-full border-[1.5px] border-border px-5 text-sm font-medium transition-colors hover:bg-[var(--fy-soft)]";

export function SavingsGoals() {
  const b = useBudget();
  const { update, view } = useStore();
  const [addingId, setAddingId] = useState<string | null>(null);
  const [amount, setAmount] = useState(0);
  const items = useRef<Record<string, HTMLLIElement | null>>({});
  const [focusTarget, setFocusTarget] = useState<{ id: string; sel: string } | null>(null);

  // Lleva el foco al campo del abono al abrirlo y de vuelta al botón al cerrarlo.
  useEffect(() => {
    if (!focusTarget) return;
    items.current[focusTarget.id]?.querySelector<HTMLElement>(focusTarget.sel)?.focus();
    setFocusTarget(null);
  }, [focusTarget]);

  const baseCur = baseCurrency(b);
  const activeCur = view.currency === baseCur || view.currency === secondaryCurrency(baseCur) ? view.currency : baseCur;
  const show = (amt: number) => money(toDisplay(amt, "monthly", activeCur, b.exchangeRate, baseCur), activeCur);
  const goals = b.goals ?? [];
  const month = monthOf(localToday());
  const asked = goalsMonthly(b, month);
  const set = totals(b).savings;
  const missing = asked - set;
  const overdue = goals.filter((g) => goalPlan(g, month).overdue).length;

  const patch = (id: string, p: Partial<Goal>) =>
    update((x) => ({ ...x, goals: (x.goals ?? []).map((g) => (g.id === id ? { ...g, ...p } : g)) }));

  const addAmount = (g: Goal) => {
    if (amount > 0)
      update((x) => ({
        ...x,
        goals: (x.goals ?? []).map((i) => (i.id === g.id ? { ...i, saved: Math.min(Math.round((i.saved + amount) * 100) / 100, 1e12) } : i)),
      }));
    closeAbono(g.id);
  };

  const closeAbono = (id: string) => {
    setAddingId(null);
    setFocusTarget({ id, sel: "[data-abono]" });
  };

  return (
    <Card>
      <CardHead title="Metas de ahorro" hint="Para qué ahorras y cuánto apartar al mes" />
      {goals.length === 0 ? (
        <Empty>Aún no tienes metas. Por ejemplo: un fondo de emergencia de 3 meses de gastos, un viaje o la prima de una casa.</Empty>
      ) : (
        <ul className="space-y-3">
          {goals.map((g) => {
            const plan = goalPlan(g, month);
            const pct = Math.floor(plan.ratio * 100);
            const label = g.name.trim() || "meta sin nombre";
            return (
              <li
                key={g.id}
                ref={(el) => {
                  items.current[g.id] = el;
                }}
                className="rounded-xl bg-muted p-3"
              >
                <div className="flex items-center gap-1.5">
                  <TextField className="min-w-0 flex-1" label="Nombre de la meta" placeholder="Ej. Viaje a Japón" value={g.name} onChange={(v) => patch(g.id, { name: v })} />
                  <DeleteButton
                    label={`Quitar ${label}`}
                    onClick={() => {
                      if ((g.target > 0 || g.saved > 0) && !window.confirm("¿Borrar esta meta?")) return;
                      update((x) => ({ ...x, goals: (x.goals ?? []).filter((i) => i.id !== g.id) }));
                    }}
                  />
                </div>

                <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="block text-xs font-medium text-muted-foreground">
                    Meta
                    <AmountField className="mt-1" label={`Meta de ${label}`} periodic={false} value={g.target} onChange={(v) => patch(g.id, { target: v })} />
                  </label>
                  <label className="block text-xs font-medium text-muted-foreground">
                    Ya ahorrado
                    <AmountField className="mt-1" label={`Ya ahorrado en ${label}`} periodic={false} value={g.saved} onChange={(v) => patch(g.id, { saved: v })} />
                  </label>
                  <div className="block text-xs font-medium text-muted-foreground">
                    Fecha límite
                    <DueField due={g.due} label={label} onChange={(due) => patch(g.id, { due })} />
                  </div>
                </div>

                <div className="mt-3 space-y-1.5">
                  <div
                    role="progressbar"
                    aria-label={`Avance de ${label}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                    className="h-2 overflow-hidden rounded-full bg-border"
                  >
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: plan.done ? "var(--good)" : "var(--fy-700)" }} />
                  </div>
                  {plan.done ? (
                    <p className="text-sm font-medium text-[var(--good)]">¡Meta cumplida!</p>
                  ) : g.target <= 0 ? (
                    <p className="text-sm text-muted-foreground">Escribe cuánto quieres juntar.</p>
                  ) : plan.overdue ? (
                    <p className="text-sm text-[var(--fy-rose)]">
                      La fecha ya pasó y faltan <span className="num">{show(plan.remaining)}</span>. Pon una fecha nueva.
                    </p>
                  ) : plan.monthly !== null ? (
                    <p className="text-sm">
                      Llevas {pct} % · faltan <span className="num">{show(plan.remaining)}</span>. Aparta <strong className="num">{show(plan.monthly)} al mes</strong>{" "}
                      {plan.monthsLeft === 1 ? "este mes" : `durante ${plan.monthsLeft} meses`} para llegar a tiempo.
                    </p>
                  ) : (
                    <p className="text-sm">
                      Llevas {pct} % · faltan <span className="num">{show(plan.remaining)}</span>. Ponle fecha para saber cuánto apartar al mes.
                    </p>
                  )}
                </div>

                {!plan.done &&
                  (addingId === g.id ? (
                    <div data-abono-form className="mt-3 space-y-3 rounded-[14px] border border-border p-3">
                      <label className="block text-xs font-medium text-muted-foreground">
                        Monto del abono
                        <AmountField className="mt-1" label={`Monto del abono a ${label}`} periodic={false} value={amount} onChange={setAmount} />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="fy-primary fy-focus inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={!(amount > 0)}
                          onClick={() => addAmount(g)}
                        >
                          Sumar
                        </button>
                        <button type="button" className={secondaryBtn} onClick={() => closeAbono(g.id)}>
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-abono
                      className={`${secondaryBtn} mt-3`}
                      onClick={() => {
                        setAmount(0);
                        setAddingId(g.id);
                        setFocusTarget({ id: g.id, sel: "[data-abono-form] input" });
                      }}
                    >
                      Sumar un abono
                    </button>
                  ))}
              </li>
            );
          })}
        </ul>
      )}

      {goals.length < MAX_GOALS && (
        <AddButton onClick={() => update((x) => ({ ...x, goals: [...(x.goals ?? []), { id: uid(), name: "", target: 0, saved: 0, due: "" }].slice(0, MAX_GOALS) }))}>
          Añadir meta
        </AddButton>
      )}

      {(asked > 0 || overdue > 0) && (
        <div className="mt-3 space-y-2 border-t border-border pt-3 text-sm">
          {asked > 0 && (
            <p>
              Tus metas piden <strong className="num">{show(asked)}</strong> al mes. En tu presupuesto apartas <strong className="num">{show(set)}</strong> al mes en «Ahorro del mes».
            </p>
          )}
          {missing > 0.5 ? (
            <div role="status" className="rounded-xl bg-[var(--fy-rose-bg)] px-3 py-2 text-[var(--fy-rose)]">
              Te faltan <span className="num">{show(missing)}</span> al mes. Sube tu ahorro del mes o mueve las fechas.{" "}
              <a href="#/presupuesto" className="fy-focus inline-flex min-h-11 items-center font-medium underline">
                Ir a Presupuesto
              </a>
            </div>
          ) : overdue > 0 ? (
            <p className="text-[var(--fy-rose)]">
              {overdue === 1 ? "Tienes 1 meta vencida" : `Tienes ${overdue} metas vencidas`}: ponle una fecha nueva para incluirla en el cálculo.
            </p>
          ) : (
            <p className="font-medium text-[var(--good)]">Tu presupuesto alcanza para tus metas.</p>
          )}
        </div>
      )}
    </Card>
  );
}
