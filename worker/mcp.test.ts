import { beforeEach, describe, expect, it } from "vitest";
import app from "./index";
import { emptyBudget } from "../src/shared/defaults";

function fakeDB() {
  const budgets = new Map<string, { data: string; version: number; updated_at: string }>();
  const db = {
    prepare(sql: string) {
      return {
        bind(...a: any[]) {
          return {
            async first() {
              const r = budgets.get(a[0]);
              return r ? { ...r } : null;
            },
            async run() {
              if (sql.startsWith("INSERT INTO budget")) {
                if (budgets.has(a[0])) return { meta: { changes: 0 } };
                budgets.set(a[0], { data: a[1], version: 1, updated_at: a[2] });
                return { meta: { changes: 1 } };
              }
              if (sql.startsWith("UPDATE budget")) {
                const r = budgets.get(a[2]);
                if (!r || r.version !== a[3]) return { meta: { changes: 0 } };
                budgets.set(a[2], { data: a[0], version: r.version + 1, updated_at: a[1] });
                return { meta: { changes: 1 } };
              }
              throw new Error("run no esperado: " + sql);
            },
          };
        },
      };
    },
  };
  return { db, budgets };
}

const ORIGIN = "https://budget.example.com";
const TOKEN = "test-mcp-token-123456";
let fake: ReturnType<typeof fakeDB>;
const env = (overrides: Record<string, unknown> = {}) => ({ DB: fake.db, MCP_TOKEN: TOKEN, ASSETS: { fetch: async () => new Response("spa") }, ...overrides });

async function mcpCall(token: string | null, body: unknown, envOverrides: Record<string, unknown> = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await app.request(ORIGIN + "/mcp", { method: "POST", headers, body: JSON.stringify(body) }, env(envOverrides) as never);
  return { status: res.status, json: (await res.json()) as any };
}

beforeEach(() => {
  fake = fakeDB();
});

describe("Servidor MCP en modo self-hosted", () => {
  it("falla cerrado (503) sin MCP_TOKEN, rechaza token incorrecto (401) y rechaza lotes JSON-RPC (400)", async () => {
    expect((await mcpCall(null, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { MCP_TOKEN: undefined })).status).toBe(503);
    expect((await mcpCall("wrong", { jsonrpc: "2.0", id: 1, method: "tools/list" })).status).toBe(401);
    expect((await mcpCall(TOKEN, [{ jsonrpc: "2.0", id: 1, method: "tools/list" }])).status).toBe(400);
  });

  it("expone las 31 herramientas y permite CRUD completo", async () => {
    const listed = await mcpCall(TOKEN, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(listed.status).toBe(200);
    expect(listed.json.result.tools).toHaveLength(31);

    const created = await mcpCall(TOKEN, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "create_budget_item", arguments: { section: "essentials", name: "Comida", monthly: 200_000 } },
    });
    expect(created.json.result.isError).toBeUndefined();

    const exp = await mcpCall(TOKEN, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "add_expense", arguments: { amount: 15_000, category: "Comida", date: "2026-12-15", note: "Almuerzo" } },
    });
    expect(exp.json.result.isError).toBeUndefined();

    const sum = await mcpCall(TOKEN, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_summary", arguments: { month: "2026-12" } },
    });
    expect(JSON.parse(sum.json.result.content[0].text).monthSpending.spent).toBe(15_000);
  });

  it("editar o borrar por MCP un gasto con cuenta ajusta el saldo, igual que la app", async () => {
    const b = emptyBudget("USD");
    b.accounts = [
      { id: "a1", name: "Banco", bank: "", crc: 900, usd: 0, kind: "available" },
      { id: "a2", name: "Efectivo", bank: "", crc: 50, usd: 0, kind: "available" },
    ];
    b.expenses = [
      { id: "x1", date: "2026-12-10", cat: "", amount: 100, note: "", account: "a1" },
      { id: "x2", date: "2026-12-11", cat: "", amount: 30, note: "", account: "a2" },
    ];
    fake.budgets.set("default", { data: JSON.stringify(b), version: 1, updated_at: "2026-12-10T00:00:00Z" });
    const stored = () => JSON.parse(fake.budgets.get("default")!.data) as typeof b;
    const call = (id: number, name: string, args: Record<string, unknown>) =>
      mcpCall(TOKEN, { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

    expect((await call(1, "update_expense", { id: "x1", amount: 40 })).json.result.isError).toBeUndefined();
    expect(stored().accounts.find((a) => a.id === "a1")!.crc).toBe(960);

    expect((await call(2, "delete_expense", { id: "x1" })).json.result.isError).toBeUndefined();
    expect(stored().accounts.find((a) => a.id === "a1")!.crc).toBe(1000);

    expect((await call(3, "delete_account", { account: "Efectivo" })).json.result.isError).toBeUndefined();
    expect(stored().expenses!.find((e) => e.id === "x2")!.account).toBeUndefined();
  });
});
