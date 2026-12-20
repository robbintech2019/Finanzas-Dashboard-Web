import { describe, expect, it } from "vitest";
import { emptyBudget } from "./defaults";
import { addExpense, budgetRule, expensesUsingAccount, needsOnboarding, removeAccount, removeExpense, removeMonthExpenses, sanitizeAccountRefs, updateExpense, updateIncome } from "./calc";
import { budgetSchema } from "./schema";
import { applyPayment, cardMetrics, debtBalance, debtProgress, debtsWithoutPayment, hasAssets, monthSpending, totalPayments, emergencyCoverage, fromDisplay, monthsToPayoff, netWorth, nextPayday, payoffTolerance, previewPayment, resolveViewCurrency, removePayment, toDisplay, totals } from "./calc";
import type { Debt } from "./schema";

describe("totals", () => {
  it("un presupuesto limpio está en cero y no divide entre cero", () => {
    const t = totals(emptyBudget());
    expect(t.net).toBe(0);
    expect(t.balance).toBe(0);
    expect(t.pct.essentials).toBe(0);
  });

  it("calcula balance y porcentajes sobre el ingreso neto", () => {
    const b = emptyBudget();
    b.income = { fixed: 1_000_000, extras: 100_000, taxes: 100_000 };
    b.essentials = [{ id: "e", name: "Vivienda", monthly: 400_000 }];
    b.savings = [{ id: "s", name: "Ahorro", monthly: 100_000 }];
    b.luxuries = [{ id: "l", name: "Ocio", monthly: 200_000 }];
    b.debts = [{ id: "d", name: "Tarjeta", payment: 50_000, rate: 30, balance: 500_000 }];
    const t = totals(b);
    expect(t.net).toBe(1_000_000);
    expect(t.spent).toBe(750_000);
    expect(t.balance).toBe(250_000);
    expect(t.pct.essentials).toBeCloseTo(0.4);
    expect(t.pct.debts).toBeCloseTo(0.05);
  });
});

describe("presupuesto nuevo", () => {
  it("no trae ninguna fila ni recurso precargado", () => {
    const b = emptyBudget();
    expect([b.essentials, b.savings, b.luxuries, b.debts, b.accounts, b.assets, b.steps, b.resources].every((l) => l.length === 0)).toBe(true);
  });
});

describe("monthsToPayoff", () => {
  it("sin interés divide saldo entre cuota", () => {
    expect(monthsToPayoff({ id: "x", name: "", payment: 100, rate: 0, balance: 1000 })).toBe(10);
  });
  it("detecta cuota que no cubre intereses", () => {
    expect(monthsToPayoff({ id: "x", name: "", payment: 10, rate: 60, balance: 10_000 })).toBe(Infinity);
  });
  it("con interés tarda más que sin interés", () => {
    const m = monthsToPayoff({ id: "x", name: "", payment: 100, rate: 24, balance: 1000 })!;
    expect(m).toBeGreaterThan(10);
    expect(m).toBeLessThan(14);
  });
  it("sin cuota devuelve null y sin saldo 0", () => {
    expect(monthsToPayoff({ id: "x", name: "", payment: 0, rate: 5, balance: 100 })).toBeNull();
    expect(monthsToPayoff({ id: "x", name: "", payment: 0, rate: 5, balance: 0 })).toBe(0);
  });
});

describe("deudas sin pago mensual", () => {
  it("lista solo las que tienen saldo y no tienen pago", () => {
    const b = emptyBudget();
    b.debts = [
      { id: "a", name: "Sin pago", payment: 0, rate: 20, balance: 1000 },
      { id: "b", name: "Con pago", payment: 100, rate: 20, balance: 1000 },
      { id: "c", name: "Pagada", payment: 0, rate: 20, balance: 0 },
    ];
    expect(debtsWithoutPayment(b).map((d) => d.id)).toEqual(["a"]);
  });
});

describe("patrimonio y cobertura", () => {
  it("sin ahorros ni bienes anotados el patrimonio no se considera calculable", () => {
    const b = emptyBudget();
    b.debts = [{ id: "a", name: "", payment: 0, rate: 0, balance: 5000 }];
    expect(hasAssets(netWorth(b))).toBe(false);
    b.accounts = [{ id: "c", name: "", bank: "", crc: 100, usd: 0 }];
    expect(hasAssets(netWorth(b))).toBe(true);
  });

  it("suma ahorros en ambas monedas, activos y resta deudas", () => {
    const b = emptyBudget();
    b.exchangeRate = 500;
    b.accounts = [{ id: "a", name: "SOS", bank: "", crc: 100_000, usd: 100 }];
    b.assets = [{ id: "v", kind: "vehicle", name: "Auto", value: 2_000_000 }];
    b.debts = [{ id: "d", name: "", payment: 0, rate: 0, balance: 300_000 }];
    const n = netWorth(b);
    expect(n.savings).toBe(150_000);
    expect(n.total).toBe(150_000 + 2_000_000 - 300_000);
  });
  it("cobertura en meses de gastos obligatorios", () => {
    const b = emptyBudget();
    b.essentials = [{ id: "e", name: "Vivienda", monthly: 100_000 }];
    b.accounts = [{ id: "a", name: "", bank: "", crc: 300_000, usd: 0 }];
    expect(emergencyCoverage(b)).toBe(3);
    expect(emergencyCoverage(emptyBudget())).toBeNull();
    const neg = emptyBudget();
    neg.essentials = [{ id: "e", name: "Renta", monthly: 100 }];
    neg.accounts = [{ id: "s", name: "Ahorro", bank: "", crc: -50, usd: 0, kind: "savings" }];
    expect(emergencyCoverage(neg)).toBe(0);
  });

  it("separa dinero disponible y ahorro: ambos suman al patrimonio, solo ahorro al colchón", async () => {
    const { budgetSchema } = await import("./schema");
    const b = emptyBudget();
    b.exchangeRate = 500;
    b.essentials = [{ id: "e", name: "Vivienda", monthly: 100_000 }];
    b.accounts = [
      { id: "c1", kind: "available", name: "Planilla", bank: "BAC", crc: 200_000, usd: 100 }, // 250.000
      { id: "c2", kind: "savings", name: "SOS", bank: "BN", crc: 300_000, usd: 0 }, // 300.000
      { id: "c3", name: "Cuenta vieja", bank: "", crc: 100_000, usd: 0 }, // sin kind → ahorro (100.000)
    ];
    const n = netWorth(b);
    expect(n.available).toBe(250_000);
    expect(n.savings).toBe(400_000);
    expect(n.liquid).toBe(650_000);
    expect(n.total).toBe(650_000);
    expect(hasAssets(n)).toBe(true);
    // Solo los 400.000 de ahorro cuentan para el colchón (400.000 / 100.000 = 4 meses)
    expect(emergencyCoverage(b)).toBe(4);
    expect(budgetSchema.safeParse(b).success).toBe(true);
    expect(budgetSchema.safeParse({ ...b, accounts: [{ id: "x", kind: "otro", name: "", bank: "", crc: 0, usd: 0 }] }).success).toBe(false);
  });

  it("solo dinero disponible también hace calculable el patrimonio y deja el colchón en 0", () => {
    const b = emptyBudget();
    b.essentials = [{ id: "e", name: "Vivienda", monthly: 100_000 }];
    b.accounts = [{ id: "c1", kind: "available", name: "Efectivo", bank: "", crc: 150_000, usd: 0 }];
    const n = netWorth(b);
    expect(hasAssets(n)).toBe(true);
    expect(n.total).toBe(150_000);
    expect(emergencyCoverage(b)).toBe(0);
  });
});

describe("conversión de visualización", () => {
  it("ida y vuelta es consistente", () => {
    const shown = toDisplay(600_000, "biweekly", "USD", 500);
    expect(shown).toBe(600);
    expect(fromDisplay(shown, "biweekly", "USD", 500)).toBe(600_000);
  });
});

describe("pagos de deudas", () => {
  const card = (): Debt => ({ id: "d", name: "Tarjeta", payment: 50_000, rate: 36, balance: 500_000 });

  it("primero cubre los intereses del mes y el resto baja el saldo", () => {
    const pv = previewPayment(card(), 100_000, "2026-12-05");
    expect(pv.interest).toBe(15_000);
    expect(pv.principal).toBe(85_000);
    expect(pv.balance).toBe(415_000);
  });

  it("registra el pago, guarda el saldo original y el reparto", () => {
    const d = applyPayment(card(), 100_000, "2026-12-05", "p1");
    expect(d.balance).toBe(415_000);
    expect(d.original).toBe(500_000);
    expect(d.payments).toEqual([{ id: "p1", date: "2026-12-05", amount: 100_000, interest: 15_000, principal: 85_000 }]);
  });

  it("un segundo abono en el mismo mes va completo al saldo", () => {
    let d = applyPayment(card(), 100_000, "2026-12-05", "p1");
    d = applyPayment(d, 50_000, "2026-12-20", "p2");
    expect(d.balance).toBe(365_000);
    expect(d.payments?.[0]).toMatchObject({ id: "p2", interest: 0, principal: 50_000 });
    // al mes siguiente vuelve a cobrar intereses sobre el saldo nuevo
    expect(previewPayment(d, 50_000, "2027-01-05").interest).toBe(10_950);
  });

  it("no deja pagar más de lo adeudado y la deuda queda en cero", () => {
    const pv = previewPayment(card(), 900_000, "2026-12-05");
    expect(pv.capped).toBe(true);
    expect(pv.amount).toBe(515_000);
    expect(applyPayment(card(), 900_000, "2026-12-05", "p").balance).toBe(0);
  });

  it("si el pago no cubre los intereses, el saldo sube", () => {
    const d = applyPayment(card(), 10_000, "2026-12-05", "p");
    expect(d.payments?.[0]?.principal).toBe(-5_000);
    expect(d.balance).toBe(505_000);
  });

  it("sin tasa todo el pago va al saldo; monto cero no registra nada", () => {
    const d = { ...card(), rate: 0 };
    expect(applyPayment(d, 100_000, "2026-12-05", "p").balance).toBe(400_000);
    expect(applyPayment(d, 0, "2026-12-05", "p")).toBe(d);
  });

  it("borrar un pago devuelve su parte al saldo", () => {
    const d = applyPayment(card(), 100_000, "2026-12-05", "p1");
    const back = removePayment(d, "p1");
    expect(back.balance).toBe(500_000);
    expect(back.payments).toEqual([]);
  });

  it("calcula el avance, lo pagado y los intereses", () => {
    let d = applyPayment(card(), 100_000, "2026-12-05", "p1");
    d = applyPayment(d, 115_000, "2027-01-05", "p2");
    const pr = debtProgress(d);
    expect(pr.count).toBe(2);
    expect(pr.paid).toBe(215_000);
    expect(pr.interest).toBe(15_000 + 12_450);
    expect(pr.ratio).toBeCloseTo((500_000 - d.balance) / 500_000);
    expect(debtProgress(card()).ratio).toBeNull();
  });
});

describe("esquema de pagos", () => {
  it("acepta deudas antiguas sin pagos y rechaza fechas inválidas", async () => {
    const { budgetSchema } = await import("./schema");
    const b = emptyBudget();
    b.debts = [{ id: "d", name: "", payment: 0, rate: 0, balance: 1 }];
    expect(budgetSchema.safeParse(b).success).toBe(true);
    b.debts[0]!.payments = [{ id: "p", date: "5/12/2026", amount: 1, interest: 0, principal: 1 }];
    expect(budgetSchema.safeParse(b).success).toBe(false);
  });
});

describe("casos borde de pagos (revisión)", () => {
  const card = (): Debt => ({ id: "d", name: "Tarjeta", payment: 50_000, rate: 36, balance: 500_000 });

  it("borrar el pago que llevó los intereses los pasa al otro pago del mes", () => {
    let d = applyPayment(card(), 100_000, "2026-12-05", "p1"); // 15.000 int + 85.000
    d = applyPayment(d, 50_000, "2026-12-20", "p2"); // 0 int + 50.000 → 365.000
    d = removePayment(d, "p1");
    // como si solo se hubiera pagado 50.000 el 20/12: 500.000 + 15.000 − 50.000
    expect(d.balance).toBe(465_000);
    expect(d.payments).toEqual([{ id: "p2", date: "2026-12-20", amount: 50_000, interest: 15_000, principal: 35_000 }]);
  });

  it("borrar un pago que no cubrió intereses baja el saldo de vuelta", () => {
    const d = applyPayment(card(), 10_000, "2026-12-05", "p");
    expect(removePayment(d, "p").balance).toBe(500_000);
  });

  it("a menos de ₡1 del total se toma como pago total", () => {
    const pv = previewPayment(card(), 514_999.4, "2026-12-05");
    expect(pv.amount).toBe(515_000);
    expect(pv.balance).toBe(0);
    expect(pv.capped).toBe(false);
  });

  it("el saldo nunca supera el máximo permitido", () => {
    const d: Debt = { id: "x", name: "", payment: 0, rate: 1000, balance: 9.9e11 };
    expect(applyPayment(d, 1, "2026-12-05", "p").balance).toBeLessThanOrEqual(1e12);
  });

  it("con el historial lleno no registra un pago más antiguo que todos", () => {
    let d: Debt = { ...card(), rate: 0, balance: 1e9 };
    for (let i = 0; i < 60; i++) d = applyPayment(d, 1, `2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`, `p${i}`);
    expect(d.payments).toHaveLength(60);
    expect(applyPayment(d, 1, "2020-01-01", "old")).toBe(d);
  });

  it("sin pagos no hay avance aunque exista saldo original", () => {
    const d = removePayment(applyPayment(card(), 100_000, "2026-12-05", "p"), "p");
    expect(debtProgress(d).ratio).toBeNull();
    expect(totalPayments({ ...emptyBudget(), debts: [d] })).toBe(0);
  });

  it("el esquema rechaza fechas que no existen", async () => {
    const { budgetSchema, isValidIsoDate } = await import("./schema");
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("2026-02-31")).toBe(false);
    expect(isValidIsoDate("0000-00-00")).toBe(false);
    expect(isValidIsoDate("2026-02-28")).toBe(true);
    const b = emptyBudget();
    b.debts = [{ id: "d", name: "", payment: 0, rate: 0, balance: 1, payments: [{ id: "p", date: "2026-13-01", amount: 1, interest: 0, principal: 1 }] }];
    expect(budgetSchema.safeParse(b).success).toBe(false);
  });
});

describe("días de cobro (nextPayday)", () => {
  it("sin días configurados devuelve null", () => {
    expect(nextPayday(undefined, "2026-12-15")).toBeNull();
    expect(nextPayday([], "2026-12-15")).toBeNull();
  });

  it("calcula hoy, mañana, siguiente fecha y cambio de mes/año", () => {
    expect(nextPayday([15, 31], "2026-12-15")).toEqual({ date: "2026-12-15", daysUntil: 0 });
    expect(nextPayday([15, 31], "2026-12-14")).toEqual({ date: "2026-12-15", daysUntil: 1 });
    expect(nextPayday([15, 31], "2026-12-16")).toEqual({ date: "2026-12-31", daysUntil: 15 });
    expect(nextPayday([10], "2026-12-20")).toEqual({ date: "2027-01-10", daysUntil: 21 });
  });

  it("ajusta el día 31 al último día de febrero (normal y bisiesto) y meses de 30 días", () => {
    expect(nextPayday([15, 31], "2026-02-16")).toEqual({ date: "2026-02-28", daysUntil: 12 });
    expect(nextPayday([15, 31], "2028-02-16")).toEqual({ date: "2028-02-29", daysUntil: 13 });
    expect(nextPayday([31], "2026-04-01")).toEqual({ date: "2026-04-30", daysUntil: 29 });
  });

  it("el esquema valida payDays entre 1 y 31 (máx 2) y mantiene retrocompatibilidad", async () => {
    const { budgetSchema } = await import("./schema");
    const b = emptyBudget();
    expect(budgetSchema.safeParse(b).success).toBe(true);
    expect(budgetSchema.safeParse({ ...b, income: { ...b.income, payDays: [15, 31] } }).success).toBe(true);
    expect(budgetSchema.safeParse({ ...b, income: { ...b.income, payDays: [0] } }).success).toBe(false);
    expect(budgetSchema.safeParse({ ...b, income: { ...b.income, payDays: [32] } }).success).toBe(false);
    expect(budgetSchema.safeParse({ ...b, income: { ...b.income, payDays: [1, 15, 30] } }).success).toBe(false);
  });
});

describe("tarjetas de crédito", () => {
  it("calcula saldo bimoneda, límite, disponible y uso", async () => {
    const { budgetSchema } = await import("./schema");
    const b = emptyBudget();
    b.exchangeRate = 500;
    b.accounts = [{ id: "a1", kind: "available", name: "Banco", bank: "", crc: 1_000_000, usd: 0 }];
    b.debts = [
      { id: "tc", kind: "card", name: "Visa BAC", balance: 150_000, balanceUsd: 100, creditLimit: 1_000_000, cutoffDay: 10, dueDay: 25, payInFull: true, payment: 50_000, rate: 36 },
    ];
    expect(debtBalance(b.debts[0]!, 500)).toBe(200_000);
    const cm = cardMetrics(b.debts[0]!, 500);
    expect(cm.used).toBe(200_000);
    expect(cm.available).toBe(800_000);
    expect(cm.utilization).toBeCloseTo(0.2);
    // Pago de contado: resta del patrimonio, no suma a cuotas mensuales y no dispara aviso de sin pago
    expect(netWorth(b).debts).toBe(200_000);
    expect(netWorth(b).total).toBe(800_000);
    expect(totals(b).debts).toBe(0);
    expect(debtsWithoutPayment(b)).toEqual([]);
    expect(budgetSchema.safeParse(b).success).toBe(true);
  });

  it("una tarjeta rotativa (no de contado) sí entra en cuotas y en aviso si falta pago mensual", () => {
    const b = emptyBudget();
    b.exchangeRate = 500;
    b.debts = [{ id: "tc", kind: "card", name: "Mastercard", balance: 0, balanceUsd: 200, creditLimit: 500_000, payInFull: false, payment: 0, rate: 30 }];
    expect(debtsWithoutPayment(b).map((d) => d.id)).toEqual(["tc"]);
    b.debts[0]!.payment = 25_000;
    expect(totals(b).debts).toBe(25_000);
    expect(debtsWithoutPayment(b)).toEqual([]);
  });

  it("monthSpending excluye tarjetas de contado y applyPayment descuenta también saldo en dólares", () => {
    const b = emptyBudget();
    b.exchangeRate = 500;
    b.debts = [
      { id: "tc1", kind: "card", name: "De contado", balance: 100_000, balanceUsd: 0, payInFull: true, payment: 40_000, rate: 0 },
      { id: "tc2", kind: "card", name: "Rotativa USD", balance: 20_000, balanceUsd: 100, payInFull: false, payment: 30_000, rate: 0 },
    ];
    expect(monthSpending(b, "2026-12").debtBudget).toBe(30_000);
    // Pago de ₡45.000 sobre ₡20.000 + US$100 (₡70.000 total) → ₡0 y US$50
    const updated = applyPayment(b.debts[1]!, 45_000, "2026-12-15", "p1", 500);
    expect(updated.balance).toBe(0);
    expect(updated.balanceUsd).toBe(50);
  });
});

describe("tolerancia de pago total según moneda", () => {
  const debt = { id: "d1", name: "Préstamo", payment: 100, rate: 0, balance: 1000 };
  it("en colones, quedar a ₡1 o menos del total cuenta como pago completo", () => {
    expect(previewPayment(debt, 999.5, "2026-12-01", 1, payoffTolerance("CRC")).amount).toBe(1000);
  });
  it("en dólares, quedar a $0.50 del total no salda la deuda", () => {
    const pv = previewPayment(debt, 999.5, "2026-12-01", 1, payoffTolerance("USD"));
    expect(pv.amount).toBe(999.5);
    expect(pv.balance).toBe(0.5);
  });
});

describe("resolveViewCurrency", () => {
  it("sin vista guardada usa la moneda principal (CRC no arranca en dólares)", () => {
    expect(resolveViewCurrency(null, "CRC")).toBe("CRC");
    expect(resolveViewCurrency(null, "USD")).toBe("USD");
  });
  it("respeta la vista guardada si es la principal o la secundaria", () => {
    expect(resolveViewCurrency("USD", "CRC")).toBe("USD");
    expect(resolveViewCurrency("EUR", "USD")).toBe("EUR");
  });
  it("si la vista guardada ya no aplica, vuelve a la principal", () => {
    expect(resolveViewCurrency("CRC", "USD")).toBe("USD");
    expect(resolveViewCurrency("MXN", "CRC")).toBe("CRC");
  });
});

/* ───────────── Spec login-y-mejoras-presupuesto: Donaciones, cuentas y edición ───────────── */

// Generador simple con semilla fija (sin dependencias nuevas).
const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

const withAccounts = () => {
  const b = emptyBudget("USD");
  b.accounts = [
    { id: "a1", name: "Banco", bank: "", crc: 1000, usd: 0, kind: "available" },
    { id: "a2", name: "Ahorro", bank: "", crc: 500, usd: 20, kind: "savings" },
  ];
  b.essentials = [{ id: "e1", name: "Comida", monthly: 300 }];
  return b;
};
const bal = (b: ReturnType<typeof emptyBudget>, id: string) => b.accounts.find((a) => a.id === id)!.crc;
const exp = (id: string, amount: number, account?: string, date = "2026-12-10") => ({ id, date, cat: "e1", amount, note: "", ...(account ? { account } : {}) });

describe("Donaciones y Regalos", () => {
  it("suma en el total asignado, el balance y el porcentaje", () => {
    const b = emptyBudget("USD");
    b.income.fixed = 1000;
    b.luxuries = [{ id: "l1", name: "Salidas", monthly: 100 }];
    b.giving = [{ id: "g1", name: "Iglesia", monthly: 100 }];
    const t = totals(b);
    expect(t.giving).toBe(100);
    expect(t.spent).toBe(200);
    expect(t.balance).toBe(800);
    expect(t.pct.giving).toBeCloseTo(0.1);
  });

  it("cuenta dentro de Gustos en la guía 50/30/20", () => {
    const b = emptyBudget("USD");
    b.income.fixed = 1000;
    b.luxuries = [{ id: "l1", name: "Salidas", monthly: 200 }];
    b.giving = [{ id: "g1", name: "Regalos", monthly: 150 }];
    const wants = budgetRule(totals(b)).find((l) => l.key === "wants")!;
    expect(wants.actual).toBeCloseTo(0.35);
    expect(wants.ok).toBe(false);
    expect(wants.detail).toBe("Lujos y donaciones");
  });

  it("aparece en el gastado por rubro del mes", () => {
    const b = emptyBudget("USD");
    b.giving = [{ id: "g1", name: "Iglesia", monthly: 50 }];
    const sp = monthSpending(addExpense(b, { id: "x", date: "2026-12-05", cat: "g1", amount: 20, note: "" }), "2026-12");
    expect(sp.rows.find((r) => r.id === "g1")).toMatchObject({ section: "giving", spent: 20, remaining: 30 });
    expect(sp.uncategorized).toBe(0);
  });

  it("un presupuesto sin la sección da los mismos totales (propiedad 4)", () => {
    const b = withAccounts();
    b.income.fixed = 2000;
    const t = totals(b);
    expect(t.giving).toBe(0);
    expect(t.spent).toBe(300);
    expect(needsOnboarding(emptyBudget())).toBe(true);
  });

  it("los porcentajes suman lo asignado (propiedad 5)", () => {
    const r = rng(7);
    for (let i = 0; i < 100; i++) {
      const b = emptyBudget("USD");
      b.income.fixed = 1000 + Math.round(r() * 5000);
      for (const s of ["essentials", "savings", "luxuries", "giving"] as const) b[s] = [{ id: s, name: s, monthly: Math.round(r() * 800) }];
      const t = totals(b);
      const sumPct = t.pct.essentials + t.pct.debts + t.pct.savings + t.pct.luxuries + t.pct.giving;
      expect(sumPct).toBeCloseTo(t.spent / t.net, 10);
    }
  });
});

describe("Cuenta de origen de un gasto", () => {
  it("anotar descuenta y borrar devuelve", () => {
    let b = addExpense(withAccounts(), exp("x1", 120.5, "a1"));
    expect(bal(b, "a1")).toBe(879.5);
    b = removeExpense(b, "x1");
    expect(bal(b, "a1")).toBe(1000);
  });

  it("sin cuenta o con una cuenta que no existe no toca saldos", () => {
    const b0 = withAccounts();
    const b1 = addExpense(b0, exp("x1", 50));
    const b2 = addExpense(b0, exp("x2", 50, "zz"));
    expect(b1.accounts).toEqual(b0.accounts);
    expect(b2.accounts).toEqual(b0.accounts);
    expect(b2.expenses![0]!.account).toBeUndefined();
  });

  it("solo toca el saldo en la moneda principal (crc), no el campo usd", () => {
    const b = addExpense(withAccounts(), exp("x1", 100, "a2"));
    expect(b.accounts.find((a) => a.id === "a2")).toMatchObject({ crc: 400, usd: 20 });
  });

  it("puede quedar en negativo", () => {
    const b = addExpense(withAccounts(), exp("x1", 1500, "a1"));
    expect(bal(b, "a1")).toBe(-500);
    expect(budgetSchema.safeParse(b).success).toBe(true);
  });

  it("editar cambia de cuenta y de monto", () => {
    let b = addExpense(withAccounts(), exp("x1", 100, "a1"));
    b = updateExpense(b, "x1", { amount: 40, account: "a2" });
    expect(bal(b, "a1")).toBe(1000);
    expect(bal(b, "a2")).toBe(460);
    b = updateExpense(b, "x1", { account: undefined });
    expect(bal(b, "a2")).toBe(500);
    expect(b.expenses![0]!.account).toBeUndefined();
  });

  it("borrar todos los gastos del mes no toca los saldos (propiedad 3b)", () => {
    let b = addExpense(withAccounts(), exp("x1", 100, "a1", "2026-11-03"));
    b = addExpense(b, exp("x2", 50, "a2", "2026-11-20"));
    const before = b.accounts;
    b = removeMonthExpenses(b, "2026-11");
    expect(b.expenses).toEqual([]);
    expect(b.accounts).toEqual(before);
  });

  it("quitar una cuenta deja sus gastos sin cuenta", () => {
    let b = addExpense(withAccounts(), exp("x1", 100, "a1"));
    b = addExpense(b, exp("x2", 10, "a1"));
    expect(expensesUsingAccount(b, "a1")).toBe(2);
    b = removeAccount(b, "a1");
    expect(b.accounts.map((a) => a.id)).toEqual(["a2"]);
    expect(b.expenses!.every((e) => e.account === undefined)).toBe(true);
  });

  it("sanitizeAccountRefs limpia referencias a cuentas que no existen", () => {
    const b = withAccounts();
    b.expenses = [exp("x1", 10, "a1"), exp("x2", 10, "fantasma")];
    const clean = sanitizeAccountRefs(b);
    expect(clean.expenses!.map((e) => e.account)).toEqual(["a1", undefined]);
    expect(sanitizeAccountRefs(clean)).toBe(clean);
  });

  it("propiedades 1, 2 y 3: los saldos siempre cuadran con los gastos vigentes", () => {
    const r = rng(2026);
    const accs = ["a1", "a2", undefined];
    for (let run = 0; run < 60; run++) {
      const start = withAccounts();
      let b = start;
      let n = 0;
      for (let step = 0; step < 40; step++) {
        const ids = (b.expenses ?? []).map((e) => e.id);
        const op = r();
        if (op < 0.45 || ids.length === 0) {
          const day = String(1 + Math.floor(r() * 28)).padStart(2, "0");
          b = addExpense(b, exp(`x${n++}`, Math.round(r() * 30000) / 100 + 0.01, accs[Math.floor(r() * 3)], `2026-12-${day}`));
        } else if (op < 0.75) {
          const id = ids[Math.floor(r() * ids.length)]!;
          const viaUpdate = updateExpense(b, id, { amount: Math.round(r() * 30000) / 100 + 0.01, account: accs[Math.floor(r() * 3)] });
          // Propiedad 2: editar equivale a borrar y volver a anotar con los datos nuevos.
          const e = viaUpdate.expenses!.find((x) => x.id === id)!;
          const viaDelete = addExpense(removeExpense(b, id), e);
          expect(viaUpdate.accounts).toEqual(viaDelete.accounts);
          b = viaUpdate;
        } else {
          const id = ids[Math.floor(r() * ids.length)]!;
          b = removeExpense(b, id);
        }
        // Propiedad 3: saldo = inicial − gastos vigentes de esa cuenta.
        for (const a of start.accounts) {
          const spent = (b.expenses ?? []).filter((e) => e.account === a.id).reduce((s, e) => s + e.amount, 0);
          expect(bal(b, a.id)).toBeCloseTo(a.crc - spent, 2);
        }
      }
      // Propiedad 1: borrar todo devuelve los saldos iniciales.
      for (const e of b.expenses ?? []) b = removeExpense(b, e.id);
      for (const a of start.accounts) expect(bal(b, a.id)).toBeCloseTo(a.crc, 2);
    }
  });
});

describe("Editar gastos e ingresos variables", () => {
  it("conserva el id, reordena por fecha y mueve de mes", () => {
    let b = addExpense(withAccounts(), exp("x1", 10, undefined, "2026-12-01"));
    b = addExpense(b, exp("x2", 20, undefined, "2026-12-15"));
    b = updateExpense(b, "x1", { date: "2026-12-20", note: "corregido" });
    expect(b.expenses!.map((e) => e.id)).toEqual(["x1", "x2"]);
    b = updateExpense(b, "x1", { date: "2026-11-30" });
    expect(monthSpending(b, "2026-12").spent).toBe(20);
    expect(monthSpending(b, "2026-11").spent).toBe(10);
  });

  it("rechaza ediciones inválidas sin cambiar nada", () => {
    const b = addExpense(withAccounts(), exp("x1", 10, "a1"));
    expect(updateExpense(b, "x1", { amount: 0 })).toBe(b);
    expect(updateExpense(b, "x1", { date: "2026-02-30" })).toBe(b);
    expect(updateExpense(b, "nope", { amount: 5 })).toBe(b);
  });

  it("edita un ingreso variable", () => {
    const b0 = emptyBudget("USD");
    b0.incomes = [
      { id: "i1", date: "2026-12-01", amount: 100, note: "" },
      { id: "i2", date: "2026-11-15", amount: 50, note: "" },
    ];
    const b = updateIncome(b0, "i2", { amount: 75.25, date: "2026-12-05", note: "venta" });
    expect(b.incomes!.map((i) => [i.id, i.amount])).toEqual([["i2", 75.25], ["i1", 100]]);
    expect(updateIncome(b0, "i1", { amount: -1 })).toBe(b0);
  });
});
