import { beforeEach, describe, expect, it } from "vitest";
import { emptyBudget } from "../src/shared/defaults";
import app from "./index";
import { testD1 } from "./test-d1";

const ORIGIN = "https://budget.example.com";
let fake: ReturnType<typeof testD1>;
let cookie = "";
const env = () => ({ DB: fake.db, MCP_TOKEN: "secret-mcp-token", ASSETS: { fetch: async () => new Response("spa") } });
const call = (path: string, init: RequestInit = {}) =>
  app.request(
    ORIGIN + path,
    { ...init, headers: { Origin: ORIGIN, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...(init.headers as Record<string, string>) } },
    env() as never,
  );

beforeEach(async () => {
  fake = testD1();
  cookie = "";
  // Crea el dueño y entra (el presupuesto ahora exige sesión).
  const res = await call("/api/auth/setup", {
    method: "POST",
    body: JSON.stringify({ email: "dueno@example.com", password: "contraseña-larga", kind: "salaried", baseCurrency: "CRC" }),
  });
  cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0]!;
  // El asistente crea el presupuesto; estas pruebas parten de cero.
  fake.sqlite.exec("DELETE FROM budget");
});

describe("API del presupuesto", () => {
  it("devuelve presupuesto vacío al inicio, guarda y detecta conflicto de versión (409)", async () => {
    const init = (await (await call("/api/budget")).json()) as { version: number };
    expect(init.version).toBe(0);

    const b = emptyBudget();
    b.income.fixed = 750_000;
    expect((await call("/api/budget", { method: "PUT", body: JSON.stringify({ baseVersion: 0, budget: b }) })).status).toBe(200);
    expect((await call("/api/budget", { method: "PUT", body: JSON.stringify({ baseVersion: 0, budget: b }) })).status).toBe(409);

    const saved = (await (await call("/api/budget")).json()) as { budget: { income: { fixed: number } }; version: number };
    expect(saved.version).toBe(1);
    expect(saved.budget.income.fixed).toBe(750_000);
  });

  it("sin sesión responde 401 (presupuesto y tipo de cambio)", async () => {
    cookie = "";
    expect((await call("/api/budget")).status).toBe(401);
    expect((await call("/api/budget", { method: "PUT", body: JSON.stringify({ baseVersion: 0, budget: emptyBudget() }) })).status).toBe(401);
    expect((await call("/api/exchange-rate")).status).toBe(401);
  });

  it("rechaza escrituras de otro origen (CSRF 403) y datos inválidos (400)", async () => {
    const res = await app.request(
      ORIGIN + "/api/budget",
      { method: "PUT", headers: { Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}" },
      env() as never,
    );
    expect(res.status).toBe(403);
    expect((await call("/api/budget", { method: "PUT", body: JSON.stringify({ baseVersion: 0, budget: {} }) })).status).toBe(400);
  });
});
