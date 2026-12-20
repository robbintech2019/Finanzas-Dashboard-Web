import type { BaseCurrency, Budget } from "./schema";

export const uid = () => crypto.randomUUID().slice(0, 12);

/**
 * Presupuesto limpio: sin ninguna fila ni dato; cada persona arma el suyo.
 * La moneda la elige la persona en el asistente inicial; sin indicarla se usa CRC
 * (igual que los presupuestos anteriores, que no guardaban `baseCurrency`).
 */
export function emptyBudget(base: BaseCurrency = "CRC"): Budget {
  return {
    baseCurrency: base,
    profile: { name: "", age: "", profession: "", goals: "", motivators: "", notes: "" },
    // En CRC es ₡ por US$1 (se sincroniza solo); en las demás es la moneda principal por 1 de la secundaria
    // y se ajusta a mano en Presupuesto.
    exchangeRate: base === "CRC" ? 445 : 1,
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
