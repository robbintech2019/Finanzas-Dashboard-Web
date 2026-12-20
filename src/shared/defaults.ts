import type { Budget } from "./schema";

export const uid = () => crypto.randomUUID().slice(0, 12);

/** Moneda principal de un presupuesto nuevo (Puerto Rico: dólares). */
export const DEFAULT_BASE_CURRENCY = "USD" as const;

/** Presupuesto limpio: sin ninguna fila ni dato; cada persona arma el suyo. */
export function emptyBudget(): Budget {
  return {
    baseCurrency: DEFAULT_BASE_CURRENCY,
    profile: { name: "", age: "", profession: "", goals: "", motivators: "", notes: "" },
    // Con base USD es «US$ por 1 EUR» (moneda secundaria); se puede ajustar en Presupuesto.
    exchangeRate: 1.07,
    exchangeAuto: true,
    income: { fixed: 0, extras: 0, taxes: 0 },
    essentials: [],
    savings: [],
    luxuries: [],
    debts: [],
    accounts: [],
    assets: [],
    steps: [],
    resources: [],
  };
}
