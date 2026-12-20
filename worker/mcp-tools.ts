/**
 * Herramientas CRUD adicionales para el servidor MCP de Finanzas.
 * Cada herramienta opera exclusivamente sobre el `userId` autenticado,
 * valida con Zod y devuelve el registro resultante (o lo borrado).
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  accountKind,
  applyPayment,
  cardMetrics,
  debtBalance,
  debtKind,
  goalPlan,
  localToday,
  monthOf,
  monthsToPayoff,
  nextPayday,
  previewPayment,
  profileKind,
  removeAccount,
  removeExpense,
  updateExpense,
  removeIncome,
  removePayment,
} from "../src/shared/calc";
import { uid } from "../src/shared/defaults";
import {
  MAX_GOALS,
  accountKindSchema,
  debtKindSchema,
  isValidIsoDate,
  isValidMonth,
  type Budget,
  type Item,
  type ItemSection,
} from "../src/shared/schema";

const MAX_ROWS = 80;
/**
 * Secciones que manejan las herramientas MCP. Donaciones y Regalos (`giving`) aún no tiene herramientas
 * (fuera de alcance del spec login-y-mejoras-presupuesto); sus gastos aparecen «sin rubro» en MCP.
 */
type McpSection = Exclude<ItemSection, "giving">;
const SECTIONS: McpSection[] = ["essentials", "savings", "luxuries"];
const sectionSchema = z.enum(["essentials", "savings", "luxuries"]);

export interface McpHelpers {
  loadBudget: () => Promise<{ budget: Budget; version: number }>;
  mutateBudget: <T>(
    fn: (b: Budget) => { next: Budget; result: T } | { error: string },
  ) => Promise<{ ok: true; result: T } | { ok: false; error: string }>;
}

const jsonResult = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});

const errorResult = (message: string) => ({
  isError: true,
  content: [{ type: "text" as const, text: message }],
});

const round2 = (n: number) => Math.round(n * 100) / 100;

function norm(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function resolveByIdOrName<T extends { id: string; name: string }>(
  list: readonly T[],
  query: string,
  label: string,
  exactOnly: boolean,
): { ok: true; item: T } | { ok: false; error: string } {
  const qRaw = query.trim();
  const q = norm(query);
  if (!qRaw || !q) return { ok: false, error: `Indica un id o nombre válido para ${label}.` };

  const byId = list.find((x) => x.id === qRaw);
  if (byId) return { ok: true, item: byId };

  const exact = list.filter((x) => norm(x.name) === q);
  if (exact.length === 1) return { ok: true, item: exact[0]! };
  if (exact.length > 1) {
    return {
      ok: false,
      error: `Hay varios registros llamados «${query}». Usa el id exacto: ${exact.map((x) => `${x.name} (${x.id})`).join(", ")}.`,
    };
  }

  if (!exactOnly) {
    const partial = list.filter((x) => norm(x.name).includes(q));
    if (partial.length === 1) return { ok: true, item: partial[0]! };
    if (partial.length > 1) {
      return {
        ok: false,
        error: `«${query}» coincide con varios registros (${partial.map((x) => `${x.name} [${x.id}]`).join(", ")}). Especifica el nombre completo o el id.`,
      };
    }
  }

  return { ok: false, error: `No encontré ${label} «${query}».` };
}

function resolveCategory(
  b: Budget,
  query: string,
  exactOnly: boolean,
): { ok: true; section: McpSection; item: Item } | { ok: false; error: string } {
  const flat = SECTIONS.flatMap((section) => b[section].map((item) => ({ id: item.id, name: item.name, section, item })));
  const res = resolveByIdOrName(flat, query, "el rubro", exactOnly);
  if (!res.ok) return res;
  return { ok: true, section: res.item.section, item: res.item.item };
}

function formatDebtRecord(b: Budget, d: Budget["debts"][number], today: string) {
  const kind = debtKind(d);
  const totalBalanceCrc = debtBalance(d, b.exchangeRate);
  const cm = kind === "card" ? cardMetrics(d, b.exchangeRate) : null;
  return {
    ...d,
    kind,
    balanceUsd: d.balanceUsd ?? 0,
    totalBalanceCrc,
    creditLimit: cm ? cm.limit : (d.creditLimit ?? null),
    availableCredit: cm ? cm.available : null,
    utilizationPct: cm?.utilization !== null && cm?.utilization !== undefined ? Math.round(cm.utilization * 1000) / 10 : null,
    nextDue: d.dueDay ? nextPayday([d.dueDay], today) : null,
    payInFull: kind === "card" ? Boolean(d.payInFull) : false,
    monthsToPayoff: kind === "card" && d.payInFull ? null : monthsToPayoff({ ...d, balance: totalBalanceCrc }),
  };
}

export function registerCrudTools(server: McpServer, h: McpHelpers, perms: { canRead: boolean; canWrite: boolean } = { canRead: true, canWrite: true }): void {
  /* ───────────── 1. Rubros del presupuesto ───────────── */

  if (perms.canRead) {
  server.registerTool(
    "list_budget_items",
    {
      description: "Lista los rubros del presupuesto (esenciales, ahorro del mes y lujos). Opcionalmente filtra por sección.",
      inputSchema: {
        section: sectionSchema.optional().describe("Sección a filtrar: essentials (esenciales), savings (ahorro) o luxuries (lujos). Si se omite, devuelve todas."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ section }) => {
      const { budget: b } = await h.loadBudget();
      const targets = section ? [section] : SECTIONS;
      const items = targets.flatMap((s) => b[s].map((i) => ({ ...i, section: s })));
      return jsonResult({ currency: "CRC", items });
    },
  );

  }

  if (perms.canRead) {
  server.registerTool(
    "get_profile_and_settings",
    {
      description: "Devuelve el perfil del usuario (nombre, tipo de perfil de ingresos) y los ajustes de tipo de cambio y guía.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const { budget: b } = await h.loadBudget();
      return jsonResult({
        profile: { ...b.profile, kind: profileKind(b) },
        exchangeRate: b.exchangeRate,
        exchangeAuto: b.exchangeAuto !== false,
        exchangeDate: b.exchangeDate ?? null,
        incomeBasis: b.incomeBasis ?? "average",
        guide: b.guide ?? { skipped: [], hidden: false },
      });
    },
  );
  }

  if (!perms.canWrite) return;

  server.registerTool(
    "create_budget_item",
    {
      description: "Crea un nuevo rubro en el presupuesto dentro de esenciales (essentials), ahorro del mes (savings) o lujos (luxuries).",
      inputSchema: {
        section: sectionSchema.describe("Sección del presupuesto: essentials, savings o luxuries."),
        name: z.string().trim().min(1).max(80).describe("Nombre del rubro (máx. 80 caracteres)."),
        monthly: z.number().finite().min(0).max(1e12).describe("Monto mensual presupuestado en colones (CRC)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ section, name, monthly }) => {
      const res = await h.mutateBudget((b) => {
        if (b[section].length >= MAX_ROWS) return { error: `Ya alcanzaste el máximo de ${MAX_ROWS} rubros en esta sección.` };
        const item: Item = { id: uid(), name: name.trim(), monthly: round2(monthly) };
        return { next: { ...b, [section]: [...b[section], item] }, result: { section, item } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "update_budget_item",
    {
      description: "Edita un rubro existente del presupuesto por su id o nombre: permite cambiar el nombre, el monto mensual o moverlo a otra sección.",
      inputSchema: {
        item: z.string().trim().min(1).max(80).describe("Id o nombre actual del rubro a editar."),
        name: z.string().trim().min(1).max(80).optional().describe("Nuevo nombre del rubro."),
        monthly: z.number().finite().min(0).max(1e12).optional().describe("Nuevo monto mensual en colones (CRC)."),
        section: sectionSchema.optional().describe("Nueva sección (essentials, savings o luxuries) si deseas moverlo."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ item, name, monthly, section }) => {
      if (name === undefined && monthly === undefined && section === undefined) {
        return errorResult("Indica al menos un campo para modificar (name, monthly o section).");
      }
      const res = await h.mutateBudget((b) => {
        const found = resolveCategory(b, item, false);
        if (!found.ok) return { error: found.error };
        const targetSection = section ?? found.section;
        if (targetSection !== found.section && b[targetSection].length >= MAX_ROWS) {
          return { error: `La sección destino ya alcanzó el máximo de ${MAX_ROWS} rubros.` };
        }
        const updated: Item = {
          id: found.item.id,
          name: name !== undefined ? name.trim() : found.item.name,
          monthly: monthly !== undefined ? round2(monthly) : found.item.monthly,
        };
        let next: Budget;
        if (targetSection === found.section) {
          next = { ...b, [found.section]: b[found.section].map((i) => (i.id === updated.id ? updated : i)) };
        } else {
          next = {
            ...b,
            [found.section]: b[found.section].filter((i) => i.id !== updated.id),
            [targetSection]: [...b[targetSection], updated],
          };
        }
        return { next, result: { section: targetSection, item: updated } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "delete_budget_item",
    {
      description: "Borra un rubro del presupuesto por su id o nombre.",
      inputSchema: {
        item: z.string().trim().min(1).max(80).describe("Id o nombre del rubro a borrar."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ item }) => {
      const res = await h.mutateBudget((b) => {
        const found = resolveCategory(b, item, true);
        if (!found.ok) return { error: found.error };
        const next = { ...b, [found.section]: b[found.section].filter((i) => i.id !== found.item.id) };
        return { next, result: { deleted: found.item, section: found.section } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  /* ───────────── 2. Gastos ───────────── */

  server.registerTool(
    "update_expense",
    {
      description: "Edita un gasto registrado por su id: permite cambiar monto, fecha, nota o moverlo a otro rubro (usa cadena vacía \"\" para dejarlo sin rubro).",
      inputSchema: {
        id: z.string().trim().min(1).max(40).describe("Id del gasto a editar."),
        amount: z.number().finite().positive().max(1e12).optional().describe("Nuevo monto en colones (CRC)."),
        date: z.string().optional().describe("Nueva fecha en formato AAAA-MM-DD."),
        note: z.string().max(60).optional().describe("Nueva nota (máx. 60 caracteres)."),
        category: z.string().max(80).optional().describe("Nombre o id del nuevo rubro, o \"\" para dejarlo sin rubro."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ id, amount, date, note, category }) => {
      if (amount === undefined && date === undefined && note === undefined && category === undefined) {
        return errorResult("Indica al menos un campo para editar (amount, date, note o category).");
      }
      if (date !== undefined && !isValidIsoDate(date.trim())) {
        return errorResult("Fecha inválida; usa formato AAAA-MM-DD (ej. 2026-12-15).");
      }
      const res = await h.mutateBudget((b) => {
        const list = b.expenses ?? [];
        const existing = list.find((e) => e.id === id);
        if (!existing) return { error: `No encontré ningún gasto con id «${id}».` };

        let catId = existing.cat;
        let catName = "Sin rubro";
        if (category !== undefined) {
          if (category.trim() === "") {
            catId = "";
            catName = "Sin rubro";
          } else {
            const found = resolveCategory(b, category, false);
            if (!found.ok) return { error: found.error };
            catId = found.item.id;
            catName = found.item.name || "Sin nombre";
          }
        } else if (catId) {
          const cur = resolveCategory(b, catId, true);
          catName = cur.ok ? cur.item.name || "Sin nombre" : "Rubro borrado";
        }

        // updateExpense ajusta el saldo de la cuenta de origen si el gasto tiene una (misma regla que la app).
        const next = updateExpense(b, id, {
          amount: amount !== undefined ? round2(amount) : existing.amount,
          date: date !== undefined ? date.trim() : existing.date,
          note: note !== undefined ? note.trim().slice(0, 60) : existing.note,
          cat: catId,
        });
        if (next === b) return { error: "El gasto editado no es válido (monto o fecha)." };
        const updated = (next.expenses ?? []).find((e) => e.id === id)!;
        return { next, result: { expense: updated, categoryName: catName } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "move_expenses_category",
    {
      description:
        "Mueve uno o varios gastos a otro rubro en una sola llamada. Puedes indicar una lista de ids (`expenseIds`) o mover todos los de un rubro origen (`fromCategory`), opcionalmente limitados a un mes (`month`).",
      inputSchema: {
        expenseIds: z.array(z.string().min(1).max(40)).min(1).max(200).optional().describe("Lista de ids de gastos a mover."),
        fromCategory: z.string().max(80).optional().describe("Rubro origen (nombre, id o \"\" para sin rubro) si quieres mover todos sus gastos."),
        month: z.string().optional().describe("Filtra los gastos por mes AAAA-MM (opcional)."),
        toCategory: z.string().max(80).describe("Rubro destino (nombre o id), o \"\" para dejarlos sin rubro."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ expenseIds, fromCategory, month, toCategory }) => {
      if (!expenseIds && fromCategory === undefined) {
        return errorResult("Indica `expenseIds` o `fromCategory` para saber qué gastos mover.");
      }
      if (month !== undefined && !isValidMonth(month.trim())) {
        return errorResult("Mes inválido; usa formato AAAA-MM (ej. 2026-12).");
      }
      const res = await h.mutateBudget((b) => {
        let targetId = "";
        let targetName = "Sin rubro";
        if (toCategory.trim() !== "") {
          const found = resolveCategory(b, toCategory, false);
          if (!found.ok) return { error: found.error };
          targetId = found.item.id;
          targetName = found.item.name || "Sin nombre";
        }

        let sourceId: string | undefined;
        if (fromCategory !== undefined) {
          if (fromCategory.trim() === "") {
            sourceId = "";
          } else {
            const found = resolveCategory(b, fromCategory, false);
            if (!found.ok) return { error: found.error };
            sourceId = found.item.id;
          }
        }

        const idSet = expenseIds ? new Set(expenseIds) : null;
        const targetMonth = month?.trim();
        const moved: NonNullable<Budget["expenses"]> = [];
        const expenses = (b.expenses ?? []).map((e) => {
          const matchesId = idSet ? idSet.has(e.id) : true;
          const matchesSource = sourceId !== undefined ? e.cat === sourceId : true;
          const matchesMonth = targetMonth ? monthOf(e.date) === targetMonth : true;
          if (matchesId && matchesSource && matchesMonth) {
            const updated = { ...e, cat: targetId };
            moved.push(updated);
            return updated;
          }
          return e;
        });

        if (moved.length === 0) return { error: "No hubo ningún gasto que coincidiera con el criterio indicado." };
        return { next: { ...b, expenses }, result: { movedCount: moved.length, toCategoryId: targetId, toCategoryName: targetName, expenses: moved } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "delete_expense",
    {
      description: "Borra un gasto real registrado por su id.",
      inputSchema: {
        id: z.string().trim().min(1).max(40).describe("Id del gasto a borrar."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ id }) => {
      const res = await h.mutateBudget((b) => {
        const found = (b.expenses ?? []).find((e) => e.id === id);
        if (!found) return { error: `No encontré ningún gasto con id «${id}».` };
        return { next: removeExpense(b, id), result: { deleted: found } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  /* ───────────── 3. Deudas y tarjetas ───────────── */

  server.registerTool(
    "create_debt",
    {
      description:
        "Crea una nueva deuda/préstamo (`loan`) o tarjeta de crédito (`card`). Incluye soporte para saldo en colones y dólares, límite de crédito, días de corte y pago, tasa anual, cuota mensual y pago de contado.",
      inputSchema: {
        kind: debtKindSchema.optional().describe("Tipo: `loan` (préstamo/deuda, por defecto) o `card` (tarjeta de crédito)."),
        name: z.string().trim().min(1).max(80).describe("Nombre de la deuda o tarjeta (ej. «Tarjeta Visa BAC»)."),
        balance: z.number().finite().min(0).max(1e12).optional().describe("Saldo actual en colones (CRC). Por defecto 0."),
        balanceUsd: z.number().finite().min(0).max(1e12).optional().describe("Saldo actual en dólares (USD), útil para tarjetas bimoneda."),
        payment: z.number().finite().min(0).max(1e12).optional().describe("Cuota o abono mensual en colones (CRC). Por defecto 0."),
        rate: z.number().finite().min(0).max(1000).optional().describe("Tasa de interés anual en porcentaje (ej. 24). Por defecto 0."),
        creditLimit: z.number().finite().min(0).max(1e12).optional().describe("Límite de crédito en colones (CRC), para tarjetas."),
        cutoffDay: z.number().int().min(1).max(31).optional().describe("Día de corte al mes (1–31; 31 = último día)."),
        dueDay: z.number().int().min(1).max(31).optional().describe("Día límite de pago al mes (1–31; 31 = último día)."),
        payInFull: z.boolean().optional().describe("true si es tarjeta que se paga de contado cada mes (sin intereses ni cuota fija aparte)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => {
      const today = localToday();
      const res = await h.mutateBudget((b) => {
        if (b.debts.length >= MAX_ROWS) return { error: `Ya alcanzaste el máximo de ${MAX_ROWS} deudas y tarjetas.` };
        const kind = args.kind ?? "loan";
        const debt: Budget["debts"][number] = {
          id: uid(),
          kind,
          name: args.name.trim(),
          balance: round2(args.balance ?? 0),
          payment: round2(args.payment ?? 0),
          rate: args.rate ?? 0,
          ...(args.balanceUsd !== undefined ? { balanceUsd: round2(args.balanceUsd) } : {}),
          ...(args.creditLimit !== undefined ? { creditLimit: round2(args.creditLimit) } : {}),
          ...(args.cutoffDay !== undefined ? { cutoffDay: args.cutoffDay } : {}),
          ...(args.dueDay !== undefined ? { dueDay: args.dueDay } : {}),
          ...(kind === "card" ? { payInFull: args.payInFull ?? false } : {}),
        };
        const next = { ...b, debts: [...b.debts, debt] };
        return { next, result: { debt: formatDebtRecord(next, debt, today) } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "update_debt",
    {
      description:
        "Edita una deuda o tarjeta de crédito existente por su id o nombre. Permite actualizar saldo en colones/dólares, límite, días de corte y pago, tasa, cuota mensual, tipo o pago de contado.",
      inputSchema: {
        debt: z.string().trim().min(1).max(80).describe("Id o nombre actual de la deuda o tarjeta."),
        name: z.string().trim().min(1).max(80).optional().describe("Nuevo nombre."),
        kind: debtKindSchema.optional().describe("Cambiar tipo a `loan` o `card`."),
        balance: z.number().finite().min(0).max(1e12).optional().describe("Nuevo saldo en colones (CRC)."),
        balanceUsd: z.number().finite().min(0).max(1e12).optional().describe("Nuevo saldo en dólares (USD)."),
        payment: z.number().finite().min(0).max(1e12).optional().describe("Nueva cuota o abono mensual en colones (CRC)."),
        rate: z.number().finite().min(0).max(1000).optional().describe("Nueva tasa de interés anual (%)."),
        creditLimit: z.number().finite().min(0).max(1e12).optional().describe("Nuevo límite de crédito en colones (CRC)."),
        cutoffDay: z.number().int().min(1).max(31).nullable().optional().describe("Nuevo día de corte (1–31), o null para quitarlo."),
        dueDay: z.number().int().min(1).max(31).nullable().optional().describe("Nuevo día límite de pago (1–31), o null para quitarlo."),
        payInFull: z.boolean().optional().describe("true si se paga de contado cada mes, false si es rotativa/a cuotas."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => {
      const today = localToday();
      const res = await h.mutateBudget((b) => {
        const lookup = resolveByIdOrName(b.debts, args.debt, "la deuda o tarjeta", false);
        if (!lookup.ok) return { error: lookup.error };
        const found = lookup.item;
        const updated: Budget["debts"][number] = {
          ...found,
          ...(args.name !== undefined ? { name: args.name.trim() } : {}),
          ...(args.kind !== undefined ? { kind: args.kind } : {}),
          ...(args.balance !== undefined ? { balance: round2(args.balance) } : {}),
          ...(args.balanceUsd !== undefined ? { balanceUsd: round2(args.balanceUsd) } : {}),
          ...(args.payment !== undefined ? { payment: round2(args.payment) } : {}),
          ...(args.rate !== undefined ? { rate: args.rate } : {}),
          ...(args.creditLimit !== undefined ? { creditLimit: round2(args.creditLimit) } : {}),
          ...(args.payInFull !== undefined ? { payInFull: args.payInFull } : {}),
        };
        if (args.cutoffDay === null) delete updated.cutoffDay;
        else if (args.cutoffDay !== undefined) updated.cutoffDay = args.cutoffDay;
        if (args.dueDay === null) delete updated.dueDay;
        else if (args.dueDay !== undefined) updated.dueDay = args.dueDay;

        const next = { ...b, debts: b.debts.map((d) => (d.id === found.id ? updated : d)) };
        return { next, result: { debt: formatDebtRecord(next, updated, today) } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "delete_debt",
    {
      description: "Borra una deuda o tarjeta de crédito (y su historial de pagos) por su id o nombre.",
      inputSchema: {
        debt: z.string().trim().min(1).max(80).describe("Id o nombre de la deuda o tarjeta a borrar."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ debt }) => {
      const res = await h.mutateBudget((b) => {
        const lookup = resolveByIdOrName(b.debts, debt, "la deuda o tarjeta", true);
        if (!lookup.ok) return { error: lookup.error };
        const found = lookup.item;
        const next = { ...b, debts: b.debts.filter((d) => d.id !== found.id) };
        return { next, result: { deleted: found } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "update_debt_payment",
    {
      description: "Edita el monto o la fecha de un pago ya registrado en una deuda, recalculando intereses y saldo.",
      inputSchema: {
        debt: z.string().trim().min(1).max(80).describe("Id o nombre de la deuda."),
        paymentId: z.string().trim().min(1).max(40).describe("Id del pago a modificar."),
        amount: z.number().finite().positive().max(1e12).optional().describe("Nuevo monto pagado en colones (CRC)."),
        date: z.string().optional().describe("Nueva fecha del pago (AAAA-MM-DD)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ debt, paymentId, amount, date }) => {
      if (amount === undefined && date === undefined) {
        return errorResult("Indica al menos `amount` o `date` para editar el pago.");
      }
      if (date !== undefined && !isValidIsoDate(date.trim())) {
        return errorResult("Fecha inválida; usa formato AAAA-MM-DD.");
      }
      const res = await h.mutateBudget((b) => {
        const lookup = resolveByIdOrName(b.debts, debt, "la deuda", false);
        if (!lookup.ok) return { error: lookup.error };
        const found = lookup.item;
        const oldPay = (found.payments ?? []).find((p) => p.id === paymentId);
        if (!oldPay) return { error: `No encontré el pago «${paymentId}» en la deuda «${found.name}».` };

        const reverted = removePayment(found, paymentId);
        const nextAmount = amount !== undefined ? round2(amount) : oldPay.amount;
        const nextDate = date !== undefined ? date.trim() : oldPay.date;
        const pv = previewPayment(reverted, nextAmount, nextDate, b.exchangeRate);
        if (pv.amount <= 0) return { error: "El pago resultante no es válido para el saldo actual." };
        const updated = applyPayment(reverted, nextAmount, nextDate, paymentId, b.exchangeRate);
        const savedPayment = (updated.payments ?? []).find((p) => p.id === paymentId);
        const next = { ...b, debts: b.debts.map((d) => (d.id === found.id ? updated : d)) };
        return {
          next,
          result: {
            debtName: updated.name,
            payment: savedPayment,
            newBalanceCrc: updated.balance,
            newBalanceUsd: updated.balanceUsd ?? 0,
            newTotalBalanceCrc: debtBalance(updated, b.exchangeRate),
          },
        };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "delete_debt_payment",
    {
      description: "Borra un pago registrado de una deuda y revierte su efecto sobre el saldo y los intereses del mes.",
      inputSchema: {
        debt: z.string().trim().min(1).max(80).describe("Id o nombre de la deuda."),
        paymentId: z.string().trim().min(1).max(40).describe("Id del pago a borrar."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ debt, paymentId }) => {
      const res = await h.mutateBudget((b) => {
        const lookup = resolveByIdOrName(b.debts, debt, "la deuda", true);
        if (!lookup.ok) return { error: lookup.error };
        const found = lookup.item;
        const oldPay = (found.payments ?? []).find((p) => p.id === paymentId);
        if (!oldPay) return { error: `No encontré el pago «${paymentId}» en la deuda «${found.name}».` };
        const updated = removePayment(found, paymentId);
        const next = { ...b, debts: b.debts.map((d) => (d.id === found.id ? updated : d)) };
        return {
          next,
          result: {
            deleted: oldPay,
            debtName: updated.name,
            newBalanceCrc: updated.balance,
            newTotalBalanceCrc: debtBalance(updated, b.exchangeRate),
          },
        };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  /* ───────────── 4. Cuentas y metas de ahorro ───────────── */

  server.registerTool(
    "create_account",
    {
      description: "Crea una cuenta de dinero actual o ahorro con saldo en colones y/o dólares.",
      inputSchema: {
        kind: accountKindSchema.optional().describe("Tipo: `available` (disponible hoy: efectivo/día a día) o `savings` (ahorro/colchón, por defecto)."),
        name: z.string().trim().min(1).max(80).describe("Nombre de la cuenta (ej. «Cuenta planilla» o «Ahorro SOS»)."),
        bank: z.string().max(80).optional().describe("Banco o lugar (ej. BAC, BN, Efectivo)."),
        crc: z.number().finite().min(0).max(1e12).optional().describe("Saldo en colones (CRC). Por defecto 0."),
        usd: z.number().finite().min(0).max(1e12).optional().describe("Saldo en dólares (USD). Por defecto 0."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ kind, name, bank, crc, usd }) => {
      const res = await h.mutateBudget((b) => {
        if (b.accounts.length >= MAX_ROWS) return { error: `Ya alcanzaste el máximo de ${MAX_ROWS} cuentas.` };
        const account = {
          id: uid(),
          kind: kind ?? ("savings" as const),
          name: name.trim(),
          bank: (bank ?? "").trim().slice(0, 80),
          crc: round2(crc ?? 0),
          usd: round2(usd ?? 0),
        };
        const next = { ...b, accounts: [...b.accounts, account] };
        return {
          next,
          result: { account: { ...account, totalCrc: round2(account.crc + account.usd * b.exchangeRate) } },
        };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "update_account",
    {
      description: "Edita una cuenta existente por su id o nombre: tipo (disponible/ahorro), nombre, banco o saldos en colones y dólares.",
      inputSchema: {
        account: z.string().trim().min(1).max(80).describe("Id o nombre actual de la cuenta."),
        kind: accountKindSchema.optional().describe("Nuevo tipo: `available` o `savings`."),
        name: z.string().trim().min(1).max(80).optional().describe("Nuevo nombre."),
        bank: z.string().max(80).optional().describe("Nuevo banco o lugar."),
        crc: z.number().finite().min(0).max(1e12).optional().describe("Nuevo saldo en colones (CRC)."),
        usd: z.number().finite().min(0).max(1e12).optional().describe("Nuevo saldo en dólares (USD)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ account, kind, name, bank, crc, usd }) => {
      if (kind === undefined && name === undefined && bank === undefined && crc === undefined && usd === undefined) {
        return errorResult("Indica al menos un campo para editar (kind, name, bank, crc o usd).");
      }
      const res = await h.mutateBudget((b) => {
        const lookup = resolveByIdOrName(b.accounts, account, "la cuenta", false);
        if (!lookup.ok) return { error: lookup.error };
        const found = lookup.item;
        const updated = {
          ...found,
          kind: kind ?? accountKind(found),
          name: name !== undefined ? name.trim() : found.name,
          bank: bank !== undefined ? bank.trim().slice(0, 80) : found.bank,
          crc: crc !== undefined ? round2(crc) : found.crc,
          usd: usd !== undefined ? round2(usd) : found.usd,
        };
        const next = { ...b, accounts: b.accounts.map((a) => (a.id === found.id ? updated : a)) };
        return {
          next,
          result: { account: { ...updated, totalCrc: round2(updated.crc + updated.usd * b.exchangeRate) } },
        };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "delete_account",
    {
      description: "Borra una cuenta de dinero o ahorro por su id o nombre.",
      inputSchema: {
        account: z.string().trim().min(1).max(80).describe("Id o nombre de la cuenta a borrar."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ account }) => {
      const res = await h.mutateBudget((b) => {
        const lookup = resolveByIdOrName(b.accounts, account, "la cuenta", true);
        if (!lookup.ok) return { error: lookup.error };
        const found = lookup.item;
        // removeAccount conserva los gastos de esa cuenta, pero sin cuenta.
        const next = removeAccount(b, found.id);
        return { next, result: { deleted: found } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "create_goal",
    {
      description: "Crea una meta de ahorro con monto objetivo, lo ya ahorrado y fecha límite opcional (AAAA-MM).",
      inputSchema: {
        name: z.string().trim().min(1).max(80).describe("Nombre de la meta (ej. «Viaje» o «Fondo de emergencia»)."),
        target: z.number().finite().min(0).max(1e12).describe("Monto objetivo en colones (CRC)."),
        saved: z.number().finite().min(0).max(1e12).optional().describe("Monto ya ahorrado en colones (CRC). Por defecto 0."),
        due: z.string().max(7).optional().describe("Mes límite en formato AAAA-MM, o \"\" si no tiene fecha."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ name, target, saved, due }) => {
      const cleanDue = (due ?? "").trim();
      if (cleanDue !== "" && !isValidMonth(cleanDue)) {
        return errorResult("Fecha límite inválida; usa formato AAAA-MM (ej. 2027-06) o cadena vacía.");
      }
      const curMonth = monthOf(localToday());
      const res = await h.mutateBudget((b) => {
        const goals = b.goals ?? [];
        if (goals.length >= MAX_GOALS) return { error: `Ya alcanzaste el máximo de ${MAX_GOALS} metas de ahorro.` };
        const goal = { id: uid(), name: name.trim(), target: round2(target), saved: round2(saved ?? 0), due: cleanDue };
        return { next: { ...b, goals: [...goals, goal] }, result: { goal, plan: goalPlan(goal, curMonth) } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "update_goal",
    {
      description: "Edita una meta de ahorro por su id o nombre: nombre, objetivo, monto ahorrado (o `addSaved` para sumar un abono) y fecha límite.",
      inputSchema: {
        goal: z.string().trim().min(1).max(80).describe("Id o nombre actual de la meta."),
        name: z.string().trim().min(1).max(80).optional().describe("Nuevo nombre."),
        target: z.number().finite().min(0).max(1e12).optional().describe("Nuevo monto objetivo en colones (CRC)."),
        saved: z.number().finite().min(0).max(1e12).optional().describe("Nuevo monto total ahorrado en colones (CRC)."),
        addSaved: z.number().finite().positive().max(1e12).optional().describe("Abono en colones (CRC) a sumar al monto ya ahorrado."),
        due: z.string().max(7).optional().describe("Nuevo mes límite (AAAA-MM) o \"\" para quitar la fecha."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ goal, name, target, saved, addSaved, due }) => {
      if (name === undefined && target === undefined && saved === undefined && addSaved === undefined && due === undefined) {
        return errorResult("Indica al menos un campo para editar (name, target, saved, addSaved o due).");
      }
      if (due !== undefined && due.trim() !== "" && !isValidMonth(due.trim())) {
        return errorResult("Fecha límite inválida; usa formato AAAA-MM o cadena vacía.");
      }
      const curMonth = monthOf(localToday());
      const res = await h.mutateBudget((b) => {
        const goals = b.goals ?? [];
        const lookup = resolveByIdOrName(goals, goal, "la meta", false);
        if (!lookup.ok) return { error: lookup.error };
        const found = lookup.item;
        const baseSaved = saved !== undefined ? round2(saved) : found.saved;
        const nextSaved = addSaved !== undefined ? Math.min(round2(baseSaved + addSaved), 1e12) : baseSaved;
        const updated = {
          ...found,
          name: name !== undefined ? name.trim() : found.name,
          target: target !== undefined ? round2(target) : found.target,
          saved: nextSaved,
          due: due !== undefined ? due.trim() : found.due,
        };
        const next = { ...b, goals: goals.map((g) => (g.id === found.id ? updated : g)) };
        return { next, result: { goal: updated, plan: goalPlan(updated, curMonth) } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "delete_goal",
    {
      description: "Borra una meta de ahorro por su id o nombre.",
      inputSchema: {
        goal: z.string().trim().min(1).max(80).describe("Id o nombre de la meta a borrar."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ goal }) => {
      const res = await h.mutateBudget((b) => {
        const goals = b.goals ?? [];
        const lookup = resolveByIdOrName(goals, goal, "la meta", true);
        if (!lookup.ok) return { error: lookup.error };
        const found = lookup.item;
        const next = { ...b, goals: goals.filter((g) => g.id !== found.id) };
        return { next, result: { deleted: found } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  /* ───────────── 5. Ingresos ───────────── */

  server.registerTool(
    "update_income_settings",
    {
      description:
        "Edita la configuración de ingresos mensuales: salario/base fija, extras estimados, impuestos y cargas, días de cobro del mes (1–31; 31 = último día) y base de cálculo para ingresos variables.",
      inputSchema: {
        fixed: z.number().finite().min(0).max(1e12).optional().describe("Salario o base fija mensual en colones (CRC)."),
        extras: z.number().finite().min(0).max(1e12).optional().describe("Ingresos extras o estimado variable mensual en colones (CRC)."),
        taxes: z.number().finite().min(0).max(1e12).optional().describe("Impuestos y cargas mensuales en colones (CRC, se restan)."),
        payDays: z
          .array(z.number().int().min(1).max(31))
          .max(2)
          .nullable()
          .optional()
          .describe("Hasta 2 días del mes en que entra el ingreso (ej. [15, 31] para quincenal, [30] para mensual, o null/[] para quitar fechas)."),
        incomeBasis: z.enum(["average", "lowest"]).optional().describe("Cómo calcular el ingreso variable: `average` (promedio 3 meses) o `lowest` (mes más bajo)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ fixed, extras, taxes, payDays, incomeBasis }) => {
      if (fixed === undefined && extras === undefined && taxes === undefined && payDays === undefined && incomeBasis === undefined) {
        return errorResult("Indica al menos un campo para editar (fixed, extras, taxes, payDays o incomeBasis).");
      }
      const today = localToday();
      const res = await h.mutateBudget((b) => {
        const nextIncome: Budget["income"] = {
          fixed: fixed !== undefined ? round2(fixed) : b.income.fixed,
          extras: extras !== undefined ? round2(extras) : b.income.extras,
          taxes: taxes !== undefined ? round2(taxes) : b.income.taxes,
          ...(b.income.payDays ? { payDays: b.income.payDays } : {}),
        };
        if (payDays === null || (Array.isArray(payDays) && payDays.length === 0)) {
          delete nextIncome.payDays;
        } else if (Array.isArray(payDays)) {
          nextIncome.payDays = [...new Set(payDays)].sort((a, c) => a - c);
        }
        const next: Budget = {
          ...b,
          income: nextIncome,
          ...(incomeBasis !== undefined ? { incomeBasis } : {}),
        };
        return {
          next,
          result: {
            income: next.income,
            incomeBasis: next.incomeBasis ?? "average",
            nextPayday: nextPayday(next.income.payDays, today),
          },
        };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "update_variable_income",
    {
      description: "Edita un ingreso variable registrado por su id (monto en colones, fecha o nota).",
      inputSchema: {
        id: z.string().trim().min(1).max(40).describe("Id del ingreso variable a editar."),
        amount: z.number().finite().positive().max(1e12).optional().describe("Nuevo monto en colones (CRC)."),
        date: z.string().optional().describe("Nueva fecha en formato AAAA-MM-DD."),
        note: z.string().max(60).optional().describe("Nueva nota (máx. 60 caracteres)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ id, amount, date, note }) => {
      if (amount === undefined && date === undefined && note === undefined) {
        return errorResult("Indica al menos un campo para editar (amount, date o note).");
      }
      if (date !== undefined && !isValidIsoDate(date.trim())) {
        return errorResult("Fecha inválida; usa formato AAAA-MM-DD.");
      }
      const res = await h.mutateBudget((b) => {
        const list = b.incomes ?? [];
        const existing = list.find((i) => i.id === id);
        if (!existing) return { error: `No encontré ningún ingreso variable con id «${id}».` };
        const updated = {
          ...existing,
          amount: amount !== undefined ? round2(amount) : existing.amount,
          date: date !== undefined ? date.trim() : existing.date,
          note: note !== undefined ? note.trim().slice(0, 60) : existing.note,
        };
        const incomes = list.map((i) => (i.id === id ? updated : i)).sort((x, y) => y.date.localeCompare(x.date));
        return { next: { ...b, incomes }, result: { income: updated } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  server.registerTool(
    "delete_variable_income",
    {
      description: "Borra un ingreso variable registrado por su id.",
      inputSchema: {
        id: z.string().trim().min(1).max(40).describe("Id del ingreso variable a borrar."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ id }) => {
      const res = await h.mutateBudget((b) => {
        const found = (b.incomes ?? []).find((i) => i.id === id);
        if (!found) return { error: `No encontré ningún ingreso variable con id «${id}».` };
        return { next: removeIncome(b, id), result: { deleted: found } };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );

  /* ───────────── 6. Perfil y ajustes (escritura) ───────────── */

  server.registerTool(
    "update_profile_and_settings",
    {
      description:
        "Edita el perfil (nombre y tipo de perfil: salaried, independent o mixed) y los ajustes del tipo de cambio (manual o automático del BCCR).",
      inputSchema: {
        name: z.string().max(80).optional().describe("Nombre para el saludo en el Resumen."),
        profileKind: z.enum(["salaried", "independent", "mixed"]).optional().describe("Tipo de perfil: salaried (asalariado), independent (independiente) o mixed (mixto)."),
        exchangeRate: z.number().finite().min(1).max(100000).optional().describe("Tipo de cambio manual (₡ por US$1). Si se define sin `exchangeAuto: true`, cambia a modo manual."),
        exchangeAuto: z.boolean().optional().describe("true para sincronizar con el tipo de cambio oficial del Banco Central; false para usar el valor manual."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ name, profileKind: kind, exchangeRate, exchangeAuto }) => {
      if (name === undefined && kind === undefined && exchangeRate === undefined && exchangeAuto === undefined) {
        return errorResult("Indica al menos un campo para actualizar (name, profileKind, exchangeRate o exchangeAuto).");
      }
      const res = await h.mutateBudget((b) => {
        const nextAuto = exchangeAuto !== undefined ? exchangeAuto : exchangeRate !== undefined ? false : b.exchangeAuto;
        const next: Budget = {
          ...b,
          profile: {
            ...b.profile,
            ...(name !== undefined ? { name: name.trim().slice(0, 80) } : {}),
            ...(kind !== undefined ? { kind } : {}),
          },
          exchangeRate: exchangeRate !== undefined ? round2(exchangeRate) : b.exchangeRate,
          ...(nextAuto !== undefined ? { exchangeAuto: nextAuto } : {}),
        };
        return {
          next,
          result: {
            profile: { ...next.profile, kind: profileKind(next) },
            exchangeRate: next.exchangeRate,
            exchangeAuto: next.exchangeAuto !== false,
            exchangeDate: next.exchangeDate ?? null,
          },
        };
      });
      return res.ok ? jsonResult(res.result) : errorResult(res.error);
    },
  );
}
