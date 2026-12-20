import { beforeEach, describe, expect, it } from "vitest";
import { emptyBudget } from "../src/shared/defaults";
import { PBKDF2_ITERATIONS, hashPassword, verifyPassword } from "./auth";
import app from "./index";
import { testD1 } from "./test-d1";

const ORIGIN = "https://budget.example.com";
const PASSWORD = "contraseña-larga-1";
let fake: ReturnType<typeof testD1>;
let extraEnv: Record<string, unknown> = {};

const env = () => ({ DB: fake.db, MCP_TOKEN: "secret-mcp-token", ASSETS: { fetch: async () => new Response("spa") }, ...extraEnv });
const call = (path: string, init: RequestInit & { cookie?: string } = {}) =>
  app.request(
    ORIGIN + path,
    {
      ...init,
      headers: { Origin: ORIGIN, "Content-Type": "application/json", ...(init.cookie ? { Cookie: init.cookie } : {}), ...(init.headers as Record<string, string>) },
    },
    env() as never,
  );
const post = (path: string, body: unknown, cookie?: string) => call(path, { method: "POST", body: JSON.stringify(body), cookie });
const cookieOf = (res: Response) => (res.headers.get("Set-Cookie") ?? "").split(";")[0]!;
const setup = (over: Record<string, unknown> = {}) =>
  post("/api/auth/setup", { email: "Dueno@Example.com", password: PASSWORD, kind: "independent", baseCurrency: "USD", ...over });
const status = async (cookie?: string) => (await (await call("/api/auth/status", { cookie })).json()) as Record<string, unknown>;
const budgetRow = () => fake.sqlite.prepare("SELECT data, version FROM budget WHERE user_id = 'default'").get() as { data: string; version: number } | undefined;

beforeEach(() => {
  fake = testD1();
  extraEnv = {};
});

describe("contraseñas (propiedad 6)", () => {
  it("verifica la contraseña correcta y rechaza cualquier otra", async () => {
    for (const p of ["contraseña-larga", "x".repeat(200), "ñandú 🌴 12345", "  espacios  "]) {
      const h = await hashPassword(p);
      expect(h.iterations).toBe(PBKDF2_ITERATIONS);
      expect(await verifyPassword(p, h)).toBe(true);
      expect(await verifyPassword(p + "!", h)).toBe(false);
      expect(await verifyPassword(p.slice(1), h)).toBe(false);
    }
  });

  it("usa sal aleatoria y no revienta con datos guardados fuera de rango", async () => {
    const a = await hashPassword("misma-contraseña");
    const b = await hashPassword("misma-contraseña");
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(await verifyPassword("misma-contraseña", { ...a, iterations: 10_000_000 })).toBe(false);
    expect(await verifyPassword("misma-contraseña", { ...a, salt: "%%%" })).toBe(false);
  });
});

describe("asistente inicial (setup)", () => {
  it("status sin dueño, crea la cuenta una sola vez y deja la sesión abierta", async () => {
    expect(await status()).toMatchObject({ hasOwner: false, authenticated: false, setupCodeRequired: false });

    const res = await setup();
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toMatch(/^fz_session=[A-Za-z0-9_-]{43};/);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Max-Age=2592000");
    expect(setCookie).toContain("Secure");

    expect(await status(cookieOf(res))).toMatchObject({ hasOwner: true, authenticated: true, email: "dueno@example.com" });
    expect((await setup({ email: "otro@example.com" })).status).toBe(409);

    // El token no se guarda; solo su hash.
    const token = cookieOf(res).split("=")[1]!;
    const stored = fake.sqlite.prepare("SELECT token_hash FROM sessions").all() as { token_hash: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.token_hash).not.toBe(token);

    // Presupuesto nuevo con lo elegido en el asistente.
    const b = JSON.parse(budgetRow()!.data);
    expect(b.baseCurrency).toBe("USD");
    expect(b.exchangeRate).toBe(1);
    expect(b.profile.kind).toBe("independent");
  });

  it("valida correo y contraseña (mínimo 10)", async () => {
    expect((await setup({ email: "no-es-correo" })).status).toBe(400);
    expect((await setup({ password: "corta" })).status).toBe(400);
    expect((await setup({ baseCurrency: "BTC" })).status).toBe(400);
    expect(await status()).toMatchObject({ hasOwner: false });
  });

  it("con SETUP_CODE exige el código correcto", async () => {
    extraEnv = { SETUP_CODE: "codigo-secreto" };
    expect(await status()).toMatchObject({ setupCodeRequired: true });
    const bad = await setup({ setupCode: "otro" });
    expect(bad.status).toBe(403);
    expect(await bad.json()).toEqual({ error: "Código de configuración incorrecto" });
    expect((await setup()).status).toBe(403);
    expect((await setup({ setupCode: "codigo-secreto" })).status).toBe(200);
  });

  it("conserva intacto un presupuesto previo que ya tiene tipo de ingreso y moneda", async () => {
    const prev = emptyBudget("USD");
    prev.profile.kind = "independent";
    prev.income.fixed = 3000;
    prev.expenses = [{ id: "g1", date: "2026-12-01", cat: "", amount: 25, note: "café" }];
    const data = JSON.stringify(prev);
    fake.sqlite.prepare("INSERT INTO budget (user_id, data, version, updated_at) VALUES ('default', ?, 200, 'antes')").run(data);

    expect(await status()).toMatchObject({ hasOwner: false, legacy: { kind: "independent", currency: "USD" } });
    // Aunque el asistente mande otros valores, no se pisan los existentes.
    expect((await setup({ kind: "salaried", baseCurrency: "CRC" })).status).toBe(200);
    expect(budgetRow()).toEqual({ data, version: 200 });
  });

  it("completa solo lo que falta en un presupuesto previo", async () => {
    const prev = emptyBudget("CRC") as Record<string, unknown> & ReturnType<typeof emptyBudget>;
    delete prev.baseCurrency;
    prev.income.fixed = 900_000;
    fake.sqlite.prepare("INSERT INTO budget (user_id, data, version, updated_at) VALUES ('default', ?, 7, 'antes')").run(JSON.stringify(prev));
    // Sin baseCurrency y con datos = presupuesto anterior en colones: no se vuelve a preguntar la moneda.
    expect(await status()).toMatchObject({ legacy: { kind: null, currency: "CRC" } });

    expect((await setup({ kind: "mixed", baseCurrency: "USD" })).status).toBe(200);
    const row = budgetRow()!;
    const b = JSON.parse(row.data);
    expect(row.version).toBe(8);
    expect(b.baseCurrency).toBeUndefined();
    expect(b).toMatchObject({ exchangeRate: 445, profile: { kind: "mixed" }, income: { fixed: 900_000 } });
  });

  it("un presupuesto anterior vacío y sin moneda sí toma la moneda elegida", async () => {
    const prev = emptyBudget("CRC") as Record<string, unknown> & ReturnType<typeof emptyBudget>;
    delete prev.baseCurrency;
    fake.sqlite.prepare("INSERT INTO budget (user_id, data, version, updated_at) VALUES ('default', ?, 2, 'antes')").run(JSON.stringify(prev));
    expect(await status()).toMatchObject({ legacy: { kind: null, currency: null } });
    expect((await setup({ baseCurrency: "USD" })).status).toBe(200);
    expect(JSON.parse(budgetRow()!.data)).toMatchObject({ baseCurrency: "USD", exchangeRate: 1, profile: { kind: "independent" } });
  });

  it("un presupuesto previo inválido no impide crear la cuenta y no se toca", async () => {
    fake.sqlite.prepare("INSERT INTO budget (user_id, data, version, updated_at) VALUES ('default', '{\"roto\":true}', 3, 'antes')").run();
    expect((await setup()).status).toBe(200);
    expect(budgetRow()).toEqual({ data: '{"roto":true}', version: 3 });
  });
});

describe("login, logout y sesión", () => {
  beforeEach(async () => {
    expect((await setup()).status).toBe(200);
  });

  it("login correcto abre sesión; correo o contraseña errados dan el mismo mensaje", async () => {
    const ok = await post("/api/auth/login", { email: " DUENO@example.com ", password: PASSWORD });
    expect(ok.status).toBe(200);
    expect((await call("/api/budget", { cookie: cookieOf(ok) })).status).toBe(200);

    const wrongPass = await post("/api/auth/login", { email: "dueno@example.com", password: "otra-contraseña" });
    const wrongMail = await post("/api/auth/login", { email: "nadie@example.com", password: PASSWORD });
    expect(wrongPass.status).toBe(401);
    expect(wrongMail.status).toBe(401);
    expect(await wrongPass.json()).toEqual(await wrongMail.json());
  });

  it("el sexto intento fallido en 15 minutos responde 429, incluso con la contraseña correcta", async () => {
    const ip = { "CF-Connecting-IP": "203.0.113.9" };
    for (let i = 0; i < 5; i++) {
      expect((await call("/api/auth/login", { method: "POST", headers: ip, body: JSON.stringify({ email: "dueno@example.com", password: "mala-mala-mala" }) })).status).toBe(401);
    }
    const locked = await call("/api/auth/login", { method: "POST", headers: ip, body: JSON.stringify({ email: "dueno@example.com", password: PASSWORD }) });
    expect(locked.status).toBe(429);
    // Otra IP no queda bloqueada.
    expect((await call("/api/auth/login", { method: "POST", headers: { "CF-Connecting-IP": "198.51.100.1" }, body: JSON.stringify({ email: "dueno@example.com", password: PASSWORD }) })).status).toBe(200);
    // Pasada la ventana, se puede volver a entrar.
    fake.sqlite.prepare("UPDATE login_attempts SET window_start = '2000-01-01T00:00:00.000Z'").run();
    expect((await call("/api/auth/login", { method: "POST", headers: ip, body: JSON.stringify({ email: "dueno@example.com", password: PASSWORD }) })).status).toBe(200);
  });

  it("logout cierra la sesión y expira la cookie", async () => {
    const c = cookieOf(await post("/api/auth/login", { email: "dueno@example.com", password: PASSWORD }));
    const out = await post("/api/auth/logout", {}, c);
    expect(out.status).toBe(200);
    expect(out.headers.get("Set-Cookie")).toMatch(/fz_session=;.*Max-Age=0/);
    expect((await call("/api/budget", { cookie: c })).status).toBe(401);
  });

  it("una sesión vencida ya no sirve", async () => {
    const c = cookieOf(await post("/api/auth/login", { email: "dueno@example.com", password: PASSWORD }));
    fake.sqlite.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    expect((await call("/api/budget", { cookie: c })).status).toBe(401);
  });

  it("sin Origin, el login responde 403 (pasa por las protecciones de /api/*)", async () => {
    const res = await app.request(
      ORIGIN + "/api/auth/login",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "dueno@example.com", password: PASSWORD }) },
      env() as never,
    );
    expect(res.status).toBe(403);
  });

  it("cambiar la contraseña cierra las demás sesiones y mantiene la actual", async () => {
    const a = cookieOf(await post("/api/auth/login", { email: "dueno@example.com", password: PASSWORD }));
    const b = cookieOf(await post("/api/auth/login", { email: "dueno@example.com", password: PASSWORD }));

    const wrong = await post("/api/auth/password", { current: "no-es-esta-clave", next: "nueva-contraseña-1" }, a);
    expect(wrong.status).toBe(400);
    expect((await post("/api/auth/password", { current: PASSWORD, next: "corta" }, a)).status).toBe(400);
    expect((await post("/api/auth/password", { current: PASSWORD, next: "nueva-contraseña-1" })).status).toBe(401);

    expect((await post("/api/auth/password", { current: PASSWORD, next: "nueva-contraseña-1" }, a)).status).toBe(200);
    expect((await call("/api/budget", { cookie: a })).status).toBe(200);
    expect((await call("/api/budget", { cookie: b })).status).toBe(401);
    expect((await post("/api/auth/login", { email: "dueno@example.com", password: PASSWORD })).status).toBe(401);
    expect((await post("/api/auth/login", { email: "dueno@example.com", password: "nueva-contraseña-1" })).status).toBe(200);
  });

  it("/mcp sigue funcionando con MCP_TOKEN, sin sesión web", async () => {
    const res = await app.request(
      ORIGIN + "/mcp",
      {
        method: "POST",
        headers: { Authorization: "Bearer secret-mcp-token", "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      },
      env() as never,
    );
    expect(res.status).toBe(200);
  });
});
