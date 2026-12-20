import { Calendar, CreditCard } from "lucide-react";
import { baseCurrency, cardMetrics, debtBalance, debtKind, debtsWithoutPayment, localToday, monthsToPayoff, nextPayday, secondaryCurrency, sum, toDisplay } from "../shared/calc";
import { uid } from "../shared/defaults";
import { currencySymbol, formatNextPayday, money, months, percent } from "../shared/format";
import type { DebtKind } from "../shared/schema";
import { AddButton, AmountField, Card, DeleteButton, Empty, NumberField, SelectField, Stat, TextField } from "../ui/primitives";
import { DebtPayments } from "@/components/DebtPayments";
import { ViewHead } from "@/components/ui/fy";
import { useBudget, useStore } from "../store";

const DAY_OPTS = [
  { value: "", label: "Sin definir" },
  ...Array.from({ length: 31 }, (_, i) => {
    const d = i + 1;
    return { value: String(d), label: d === 31 ? "Último día (31)" : `Día ${d}` };
  }),
];

export function Deudas() {
  const b = useBudget();
  const { update, view } = useStore();
  const today = localToday();
  const baseCur = baseCurrency(b);
  const secCur = secondaryCurrency(baseCur);
  // Tarjetas bimoneda (₡ y $) solo tienen sentido con colones como moneda principal.
  const dualCurrency = baseCur === "CRC";
  const activeCur = view.currency === baseCur || view.currency === secCur ? view.currency : baseCur;
  const show = (amt: number, periodic: boolean) =>
    money(toDisplay(amt, periodic ? view.period : "monthly", activeCur, b.exchangeRate, baseCur), activeCur);
  const totalBalance = sum(b.debts.map((d) => debtBalance(d, b.exchangeRate)));
  const totalPayment = sum(b.debts.map((d) => (debtKind(d) === "card" && d.payInFull ? 0 : d.payment)));
  const unpaid = debtsWithoutPayment(b).length;
  const payLabel = view.period === "monthly" ? "Lo que pagas al mes" : "Lo que pagas por quincena";
  const revolving = b.debts.filter((d) => !(debtKind(d) === "card" && d.payInFull) && debtBalance(d, b.exchangeRate) > 0);
  const priority = revolving.reduce<string | null>(
    (best, d) => (best === null || d.rate > (b.debts.find((x) => x.id === best)?.rate ?? -1) ? d.id : best),
    null,
  );

  const patch = (id: string, p: Partial<(typeof b.debts)[number]>) =>
    update((x) => ({ ...x, debts: x.debts.map((d) => (d.id === id ? { ...d, ...p } : d)) }));

  const addDebt = (kind: DebtKind) =>
    update((x) => ({
      ...x,
      debts: [
        ...x.debts,
        kind === "card"
          ? { id: uid(), kind: "card" as const, name: "", payment: 0, rate: 0, balance: 0, balanceUsd: 0, creditLimit: 0, payInFull: true }
          : { id: uid(), kind: "loan" as const, name: "", payment: 0, rate: 0, balance: 0 },
      ].slice(0, 80),
    }));

  return (
    <div className="space-y-4">
      <ViewHead title="Deudas y tarjetas" sub="Saldos de tus tarjetas de crédito, préstamos y en cuánto tiempo los saldas." id="fy-h-deudas" />
      <Card>
        <div className="grid grid-cols-2 gap-4">
          <Stat label="Saldo total" value={show(totalBalance, false)} tone={totalBalance > 0 ? "bad" : undefined} />
          <Stat label={view.period === "monthly" ? "Pagas al mes" : "Pagas por quincena"} value={show(totalPayment, true)} />
        </div>
        {unpaid > 0 && (
          <p role="status" className="mt-3 rounded-xl bg-[var(--fy-rose-bg)] px-3 py-2 text-sm text-[var(--fy-rose)]">
            {unpaid === 1 ? "1 deuda tiene" : `${unpaid} deudas tienen`} saldo pero no tienen pago mensual, así que no entran en tu presupuesto. Escribe en «{payLabel}» la
            cuota o lo que piensas abonar.
          </p>
        )}
        <ul className="mt-3 space-y-1 text-sm text-muted-foreground">
          <li>
            <strong className="font-medium text-foreground">Tarjetas de crédito:</strong> anota tu saldo{dualCurrency ? " en colones y dólares" : ""}, tu límite y fechas de corte/pago. Si la pagas de contado cada mes, marca esa opción para no duplicar gastos en tu presupuesto.
          </li>
          <li>
            <strong className="font-medium text-foreground">Préstamos o saldo a cuotas:</strong> anota lo que debes hoy, lo que pagas al mes y la tasa anual para calcular en cuánto tiempo sales de ella.
          </li>
        </ul>
      </Card>

      {b.debts.length === 0 ? (
        <Empty>No hay tarjetas ni deudas registradas. Agrega tus tarjetas de crédito o préstamos aquí.</Empty>
      ) : (
        b.debts.map((d) => {
          const isCard = debtKind(d) === "card";
          const isFull = isCard && Boolean(d.payInFull);
          const bal = debtBalance(d, b.exchangeRate);
          const cm = isCard ? cardMetrics(d, b.exchangeRate) : null;
          const nextDue = isCard && d.dueDay ? nextPayday([d.dueDay], today) : null;
          const m = monthsToPayoff({ ...d, balance: bal });
          return (
            <Card key={d.id}>
              <div className="flex flex-wrap items-center gap-1.5">
                <TextField
                  className="min-w-40 flex-1"
                  label={isCard ? "Nombre de la tarjeta" : "Nombre de la deuda"}
                  placeholder={isCard ? "Ej. Tarjeta Visa BAC" : "Ej. Préstamo personal"}
                  value={d.name}
                  onChange={(v) => patch(d.id, { name: v })}
                />
                {isCard && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--fy-soft)] px-2.5 py-1 text-xs font-medium text-[var(--fy-text)]">
                    <CreditCard className="h-3.5 w-3.5" aria-hidden />
                    {isFull ? "Tarjeta · de contado" : "Tarjeta"}
                  </span>
                )}
                {!isFull && priority === d.id && revolving.length > 1 && (
                  <span className="shrink-0 rounded-full bg-[var(--fy-rose-bg)] px-2.5 py-1 text-xs font-medium text-[var(--fy-rose)]">Pagar primero</span>
                )}
                <DeleteButton label={`Quitar ${d.name || (isCard ? "tarjeta" : "deuda")}`} onClick={() => update((x) => ({ ...x, debts: x.debts.filter((i) => i.id !== d.id) }))} />
              </div>

              {isCard ? (
                <>
                  <div className={`mt-3 grid grid-cols-1 gap-2 ${dualCurrency ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
                    <label className="block text-xs font-medium text-muted-foreground">
                      {dualCurrency ? "Saldo en colones" : "Saldo"}
                      <NumberField
                        className="mt-1"
                        label={dualCurrency ? "Saldo en colones" : "Saldo"}
                        prefix={currencySymbol(baseCur)}
                        value={d.balance}
                        onChange={(v) => patch(d.id, { balance: v })}
                      />
                    </label>
                    {dualCurrency && (
                      <label className="block text-xs font-medium text-muted-foreground">
                        Saldo en dólares
                        <NumberField className="mt-1" label="Saldo en dólares" prefix="$" value={d.balanceUsd ?? 0} onChange={(v) => patch(d.id, { balanceUsd: v })} />
                      </label>
                    )}
                    <label className="block text-xs font-medium text-muted-foreground">
                      Límite de crédito
                      <AmountField className="mt-1" label="Límite de crédito" periodic={false} value={d.creditLimit ?? 0} onChange={(v) => patch(d.id, { creditLimit: v })} />
                    </label>
                  </div>

                  {cm && cm.limit > 0 && cm.available !== null && cm.utilization !== null && (
                    <div className="mt-3 rounded-xl bg-muted p-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                        <span className="text-muted-foreground">
                          Usado: <strong className="num text-foreground">{show(cm.used, false)}</strong> ({percent(cm.utilization)})
                        </span>
                        <span className="text-muted-foreground">
                          Disponible: <strong className="num text-foreground">{show(cm.available, false)}</strong>
                        </span>
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-border" role="progressbar" aria-label="Uso del límite de crédito" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(Math.round(cm.utilization * 100), 100)}>
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${Math.min(cm.utilization * 100, 100)}%`,
                            background: cm.utilization > 0.8 ? "var(--fy-rose)" : cm.utilization > 0.3 ? "var(--fy-amber)" : "var(--fy-700)",
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-muted-foreground">
                      Día de corte (opcional)
                      <SelectField
                        className="mt-1"
                        label="Día de corte"
                        value={d.cutoffDay ? String(d.cutoffDay) : ""}
                        onChange={(v) => patch(d.id, { cutoffDay: v ? Number(v) : undefined })}
                        options={DAY_OPTS}
                      />
                    </label>
                    <label className="block text-xs font-medium text-muted-foreground">
                      Día límite de pago (opcional)
                      <SelectField
                        className="mt-1"
                        label="Día límite de pago"
                        value={d.dueDay ? String(d.dueDay) : ""}
                        onChange={(v) => patch(d.id, { dueDay: v ? Number(v) : undefined })}
                        options={DAY_OPTS}
                      />
                    </label>
                  </div>

                  {nextDue && (
                    <p className="mt-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--fy-text)]">
                      <Calendar className="h-4 w-4 shrink-0" aria-hidden />
                      Próximo pago límite: {formatNextPayday(nextDue)}
                    </p>
                  )}

                  <label className="mt-3 flex cursor-pointer items-center gap-2.5 rounded-xl bg-muted px-3 py-2.5 text-sm">
                    <input
                      type="checkbox"
                      checked={isFull}
                      onChange={(e) => patch(d.id, { payInFull: e.target.checked })}
                      className="h-4 w-4 accent-[var(--fy-700)]"
                    />
                    <span>La pago de contado cada mes (sin intereses)</span>
                  </label>

                  {isFull ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Cuenta en tu saldo total ({show(bal, false)}) y patrimonio, sin sumar una cuota fija extra a tu presupuesto mensual.
                    </p>
                  ) : (
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <label className="block text-xs font-medium text-muted-foreground">
                        {payLabel}
                        <AmountField className="mt-1" label={payLabel} value={d.payment} onChange={(v) => patch(d.id, { payment: v })} />
                      </label>
                      <label className="block text-xs font-medium text-muted-foreground">
                        Interés anual
                        <NumberField className="mt-1" label="Interés anual" suffix="%" value={d.rate} onChange={(v) => patch(d.id, { rate: Math.min(v, 1000) })} />
                      </label>
                    </div>
                  )}
                </>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <label className="block text-xs font-medium text-muted-foreground">
                    Lo que debes hoy
                    <AmountField className="mt-1" label="Lo que debes hoy" periodic={false} value={d.balance} onChange={(v) => patch(d.id, { balance: v })} />
                  </label>
                  <label className="block text-xs font-medium text-muted-foreground">
                    {payLabel}
                    <AmountField className="mt-1" label={payLabel} value={d.payment} onChange={(v) => patch(d.id, { payment: v })} />
                  </label>
                  <label className="block text-xs font-medium text-muted-foreground">
                    Interés anual
                    <NumberField className="mt-1" label="Interés anual" suffix="%" value={d.rate} onChange={(v) => patch(d.id, { rate: Math.min(v, 1000) })} />
                  </label>
                </div>
              )}

              {!isFull && (
                <>
                  {bal > 0 && !(d.payment > 0) && (
                    <p role="status" className="mt-3 rounded-xl bg-[var(--fy-rose-bg)] px-3 py-2 text-sm text-[var(--fy-rose)]">
                      Esta deuda no tiene pago mensual: no entra en tu presupuesto y no se puede estimar cuándo terminas de pagarla.
                    </p>
                  )}
                  {d.payment > 0 && bal <= 0 && !(d.payments?.length) && (
                    <p role="status" className="mt-3 rounded-xl bg-[var(--fy-rose-bg)] px-3 py-2 text-sm text-[var(--fy-rose)]">
                      Tienes un pago mensual pero lo que debes está en {money(0, baseCur)}. Si escribiste el saldo total en «Lo que pagas al mes», muévelo a «Lo que debes hoy». Si ya la pagaste, pon el pago en 0 o quita la deuda.
                    </p>
                  )}
                  {bal > 0 && d.payment > bal && (
                    <p role="status" className="mt-3 rounded-xl bg-[var(--fy-rose-bg)] px-3 py-2 text-sm text-[var(--fy-rose)]">
                      Lo que pagas al mes es mayor que lo que debes. Revisa si los dos montos quedaron al revés.
                    </p>
                  )}
                  <p className="mt-3 text-sm text-muted-foreground">
                    Tiempo estimado para saldarla: <strong className="text-foreground">{months(m)}</strong>
                    {m === Infinity && " — la cuota no cubre ni los intereses."}
                  </p>
                  <DebtPayments debt={d} />
                </>
              )}
            </Card>
          );
        })
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <AddButton onClick={() => addDebt("card")}>Añadir tarjeta de crédito</AddButton>
        <AddButton onClick={() => addDebt("loan")}>Añadir préstamo o deuda</AddButton>
      </div>
    </div>
  );
}
