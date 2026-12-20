import { accountKind, baseCurrency, emergencyCoverage, expensesUsingAccount, hasAssets, netWorth, removeAccount, secondaryCurrency, toDisplay } from "../shared/calc";
import { uid } from "../shared/defaults";
import { currencySymbol, money, oneDecimal } from "../shared/format";
import type { AccountKind, Asset } from "../shared/schema";
import { AddButton, AmountField, Card, CardHead, DeleteButton, Empty, NumberField, SelectField, Stat, TextField } from "../ui/primitives";
import { SavingsGoals } from "../components/SavingsGoals";
import { ViewHead } from "@/components/ui/fy";
import { useBudget, useStore } from "../store";

const KIND_LABEL: Record<Asset["kind"], string> = { property: "Propiedad", vehicle: "Vehículo", investment: "Inversión" };
const ACC_KIND_OPTIONS: { value: AccountKind; label: string }[] = [
  { value: "available", label: "Disponible hoy" },
  { value: "savings", label: "Ahorro" },
];

export function Ahorros() {
  const b = useBudget();
  const { update, view } = useStore();
  const nw = netWorth(b);
  const nwKnown = hasAssets(nw);
  const cov = emergencyCoverage(b);
  const baseCur = baseCurrency(b);
  const secCur = secondaryCurrency(baseCur);
  const dualCurrency = baseCur === "CRC";
  const activeCur = view.currency === baseCur || view.currency === secCur ? view.currency : baseCur;
  const show = (amt: number) => money(toDisplay(amt, "monthly", activeCur, b.exchangeRate, baseCur), activeCur);

  const patchAcc = (id: string, p: Partial<(typeof b.accounts)[number]>) =>
    update((x) => ({ ...x, accounts: x.accounts.map((a) => (a.id === id ? { ...a, ...p } : a)) }));
  const addAcc = (kind: AccountKind) =>
    update((x) => ({ ...x, accounts: [...x.accounts, { id: uid(), kind, name: "", bank: "", crc: 0, usd: 0 }].slice(0, 80) }));
  const patchAsset = (id: string, p: Partial<Asset>) =>
    update((x) => ({ ...x, assets: x.assets.map((a) => (a.id === id ? { ...a, ...p } : a)) }));

  const rows: [string, number, boolean?][] = [
    ["Disponible hoy", nw.available],
    ["Ahorrado en cuentas", nw.savings],
    ["Propiedades", nw.property],
    ["Vehículos", nw.vehicle],
    ["Inversiones", nw.investment],
    ["Deudas", -nw.debts, true],
  ];

  return (
    <div className="space-y-4">
      <ViewHead title="Dinero y ahorros" sub="Lo que tienes hoy en efectivo o cuentas, tus ahorros, metas y patrimonio." id="fy-h-ahorros" />

      <Card>
        <CardHead
          title="Tu dinero actual"
          hint="Anota lo que tienes hoy en efectivo, cuentas del día a día y cuentas de ahorro."
          right={<span className="num text-xl font-semibold">{show(nw.liquid)}</span>}
        />

        <div className="mb-3 grid gap-2 sm:grid-cols-2">
          <div className="rounded-xl bg-muted px-3.5 py-2.5">
            <p className="text-xs text-muted-foreground">Disponible hoy (efectivo y día a día)</p>
            <p className="num mt-0.5 text-lg font-semibold">{show(nw.available)}</p>
          </div>
          <div className="rounded-xl bg-muted px-3.5 py-2.5">
            <p className="text-xs text-muted-foreground">Ahorrado (cuenta para tu colchón)</p>
            <p className="num mt-0.5 text-lg font-semibold">{show(nw.savings)}</p>
          </div>
        </div>

        {b.accounts.length === 0 ? (
          <Empty>Aún no has anotado dinero. Agrega tu efectivo, tu cuenta del día a día o tus ahorros.</Empty>
        ) : (
          <ul className="space-y-3">
            {b.accounts.map((a) => {
              const kind = accountKind(a);
              return (
                <li key={a.id} className="rounded-xl bg-muted p-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SelectField
                      className="w-full sm:w-44"
                      label="Tipo de dinero"
                      value={kind}
                      onChange={(v) => patchAcc(a.id, { kind: v as AccountKind })}
                      options={ACC_KIND_OPTIONS}
                    />
                    <TextField
                      className="min-w-36 flex-1"
                      label="Nombre de la cuenta"
                      placeholder={kind === "available" ? "Ej. Efectivo o cuenta planilla" : "Ej. Ahorro SOS"}
                      value={a.name}
                      onChange={(v) => patchAcc(a.id, { name: v })}
                    />
                    <DeleteButton
                      label={`Quitar ${a.name || "cuenta"}`}
                      onClick={() => {
                        const used = expensesUsingAccount(b, a.id);
                        const name = a.name.trim() || "esta cuenta";
                        if (used > 0 && !window.confirm(`${used === 1 ? "1 gasto sale" : `${used} gastos salen`} de ${name}. Si la quitas, ${used === 1 ? "quedará" : "quedarán"} sin cuenta (los montos no cambian). ¿Quitar la cuenta?`)) return;
                        update((x) => removeAccount(x, a.id));
                      }}
                    />
                  </div>
                  <div className={`mt-2 grid grid-cols-1 gap-2 ${dualCurrency ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
                    <TextField
                      label="Banco o lugar"
                      placeholder={kind === "available" ? (dualCurrency ? "Banco, SINPE o efectivo" : "Banco, ATH Móvil o efectivo") : "Banco"}
                      value={a.bank}
                      onChange={(v) => patchAcc(a.id, { bank: v })}
                    />
                    {/* `crc` guarda el monto en la moneda principal; el campo en dólares solo aplica a cuentas bimoneda en colones. */}
                    <div>
                      <NumberField
                        label={dualCurrency ? "Monto en colones" : "Monto"}
                        prefix={currencySymbol(baseCur)}
                        allowNegative
                        value={a.crc}
                        onChange={(v) => patchAcc(a.id, { crc: v })}
                      />
                      {a.crc < 0 && <p className="mt-1 text-xs text-[var(--fy-rose)]">Saldo en negativo: los gastos anotados superan lo que tenía la cuenta.</p>}
                    </div>
                    {dualCurrency && <NumberField label="Monto en dólares" prefix="$" value={a.usd} onChange={(v) => patchAcc(a.id, { usd: v })} />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          <AddButton onClick={() => addAcc("available")}>Añadir dinero disponible</AddButton>
          <AddButton onClick={() => addAcc("savings")}>Añadir cuenta de ahorro</AddButton>
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <Stat label="Patrimonio neto" value={nwKnown ? show(nw.total) : "—"} tone={!nwKnown ? undefined : nw.total < 0 ? "bad" : "good"} />
          {!nwKnown && <p className="mt-1 text-sm text-muted-foreground">Anota tu dinero actual y tus bienes para calcularlo.</p>}
          <dl className="mt-4 space-y-1.5 border-t border-border pt-3 text-[15px]">
            {rows.map(([k, v, neg]) => (
              <div key={k} className="flex justify-between">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className={`num ${neg && v < 0 ? "text-[var(--fy-rose)]" : ""}`}>{show(v)}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card>
          <Stat label="Colchón de emergencia" value={cov === null ? "—" : `${oneDecimal(cov)} meses`} />
          <p className="mt-2 text-sm text-muted-foreground">
            Cuántos meses de gastos obligatorios (esenciales + cuotas) cubre tu dinero marcado como <strong className="font-medium text-foreground">Ahorro</strong>. El dinero disponible del día a día no se suma aquí. Una meta común es entre 3 y 6 meses.
          </p>
        </Card>
      </div>

      <SavingsGoals />

      <Card>
        <CardHead title="Bienes e inversiones" hint="Propiedades, vehículos e inversiones suman a tu patrimonio" />
        {b.assets.length === 0 ? (
          <Empty>Sin bienes registrados.</Empty>
        ) : (
          <ul className="space-y-2">
            {b.assets.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-1.5">
                <SelectField
                  className="w-full sm:w-40"
                  label="Tipo de bien"
                  value={a.kind}
                  onChange={(v) => patchAsset(a.id, { kind: v as Asset["kind"] })}
                  options={Object.entries(KIND_LABEL).map(([k, l]) => ({ value: k, label: l }))}
                />
                <TextField className="min-w-32 flex-1" label="Nombre del bien" placeholder="Descripción" value={a.name} onChange={(v) => patchAsset(a.id, { name: v })} />
                <AmountField className="min-w-28 flex-1 sm:w-36 sm:flex-none" label="Valor" periodic={false} value={a.value} onChange={(v) => patchAsset(a.id, { value: v })} />
                <DeleteButton label={`Quitar ${a.name || "bien"}`} onClick={() => update((x) => ({ ...x, assets: x.assets.filter((i) => i.id !== a.id) }))} />
              </li>
            ))}
          </ul>
        )}
        <AddButton onClick={() => update((x) => ({ ...x, assets: [...x.assets, { id: uid(), kind: "property" as const, name: "", value: 0 }].slice(0, 80) }))}>Añadir bien</AddButton>
      </Card>

      <Card>
        <h2 className="text-[17px] font-semibold tracking-[-0.015em]">Cómo se diferencia tu dinero</h2>
        <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
          <li>
            <strong className="font-medium text-foreground">Disponible hoy</strong>: efectivo o cuentas que usas en el día a día. Suma a tu dinero actual y patrimonio, pero no al colchón de emergencia.
          </li>
          <li>
            <strong className="font-medium text-foreground">Ahorrado</strong>: dinero guardado que no tocas para gastos cotidianos. Cuenta para tu patrimonio y tu colchón de emergencia.
          </li>
          <li>
            <strong className="font-medium text-foreground">Ahorro del mes</strong> (en{" "}
            <a href="#/presupuesto" className="fy-focus text-[var(--fy-text)] underline-offset-4 hover:underline">
              Presupuesto
            </a>
            ): lo que apartas cada mes de tus ingresos.
          </li>
          <li>
            <strong className="font-medium text-foreground">Metas</strong>: para qué ahorras. Cuando apartes dinero, súmalo a tu cuenta de ahorro y como abono a la meta.
          </li>
        </ul>
      </Card>
    </div>
  );
}
