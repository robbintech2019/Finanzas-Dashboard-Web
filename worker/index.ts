import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { MAX_BODY_BYTES, saveRequestSchema } from "../src/shared/schema";
import { emptyBudget } from "../src/shared/defaults";
import { getOfficialRate } from "./exchange";
import { handleMcpRequest } from "./mcp";
import { OWNER_ID, authRoutes, requireSession, type AuthEnv } from "./auth";
import { constantTimeEqual } from "./crypto";

type Env = {
  Bindings: {
    API_LIMITER?: RateLimit;
    MCP_TOKEN?: string;
    DEV_BYPASS_AUTH?: string;
    /** Opcional: si existe, el asistente inicial pide este código antes de crear la cuenta (útil al publicar). */
    SETUP_CODE?: string;
    DB: D1Database;
    ASSETS: Fetcher;
  };
  Variables: AuthEnv["Variables"];
};

/** Dueño único: el MCP y la cuenta creada en el asistente usan este id (los datos previos ya están con él). */
const USER_ID = OWNER_ID;

const app = new Hono<Env>();

async function limited(env: { API_LIMITER?: RateLimit }, key: string) {
  if (!env.API_LIMITER) return false;
  const { success } = await env.API_LIMITER.limit({ key });
  return !success;
}

const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

function applyMcpCors(c: Context<Env>) {
  for (const [k, v] of Object.entries(MCP_CORS_HEADERS)) c.header(k, v);
}

app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("X-Content-Type-Options", "nosniff");
  c.res.headers.set("X-Frame-Options", "DENY");
  c.res.headers.set("Referrer-Policy", "same-origin");
  c.res.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  c.res.headers.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  );
});

/* ───────────── Servidor MCP remoto (/mcp) ───────────── */

app.options("/mcp", (c) => {
  applyMcpCors(c);
  return c.body(null, 204);
});

app.all("/mcp", bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.json({ error: "Cuerpo demasiado grande" }, 413) }), async (c) => {
  applyMcpCors(c);
  c.header("Cache-Control", "no-store");
  if (await limited(c.env, `mcp_ip:${c.req.header("CF-Connecting-IP") ?? "x"}`)) {
    return c.json({ error: "Demasiadas solicitudes" }, 429);
  }

  const expected = c.env.MCP_TOKEN?.trim();
  const host = new URL(c.req.url).hostname;
  const localBypass = !expected && c.env.DEV_BYPASS_AUTH === "true" && (host === "localhost" || host === "127.0.0.1");

  if (!expected && !localBypass) {
    return c.json({ error: "MCP no configurado: define el secreto MCP_TOKEN" }, 503);
  }
  if (expected) {
    const header = c.req.header("Authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token || !constantTimeEqual(token, expected)) {
      return c.json({ error: "Autenticación requerida" }, 401);
    }
  }

  let parsedBody: unknown;
  if (c.req.method === "POST") {
    try {
      parsedBody = await c.req.json();
    } catch {
      return c.json({ error: "JSON inválido" }, 400);
    }
    if (Array.isArray(parsedBody)) {
      return c.json({ error: "No se permiten lotes JSON-RPC en /mcp" }, 400);
    }
  }

  const res = await handleMcpRequest(c.req.raw, c.env.DB, USER_ID, "budget:read budget:write", parsedBody);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(MCP_CORS_HEADERS)) headers.set(k, v);
  headers.set("Cache-Control", "no-store");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
});

/* ───────────── API de la aplicación web ───────────── */

app.use("/api/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  if (await limited(c.env, `ip:${c.req.header("CF-Connecting-IP") ?? "x"}`)) {
    return c.json({ error: "Demasiadas solicitudes. Espera un momento." }, 429);
  }
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = c.req.header("Origin");
    if (!origin || origin !== new URL(c.req.url).origin) return c.json({ error: "Origen no permitido" }, 403);
    if (!c.req.header("Content-Type")?.startsWith("application/json")) {
      return c.json({ error: "Content-Type debe ser application/json" }, 415);
    }
  }
  await next();
});

/* Login: después del middleware de /api/* (límite, Origin y Content-Type) y antes del 404. */
app.route("/api/auth", authRoutes);

app.get("/api/exchange-rate", requireSession, async (c) => {
  try {
    const rate = await getOfficialRate();
    c.header("Cache-Control", "private, max-age=900");
    return c.json(rate);
  } catch {
    c.header("Cache-Control", "no-store");
    return c.json({ error: "No se pudo consultar el tipo de cambio oficial" }, 502);
  }
});

app.get("/api/budget", requireSession, async (c) => {
  const row = await c.env.DB.prepare("SELECT data, version, updated_at FROM budget WHERE user_id = ?").bind(c.var.userId).first<{
    data: string;
    version: number;
    updated_at: string;
  }>();
  if (!row) return c.json({ budget: emptyBudget(), version: 0, updatedAt: null });
  return c.json({ budget: JSON.parse(row.data), version: row.version, updatedAt: row.updated_at });
});

app.put("/api/budget", requireSession, bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: "Cuerpo demasiado grande" }, 413) }), async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: "JSON inválido" }, 400);
  }
  const parsed = saveRequestSchema.safeParse(raw);
  if (!parsed.success) return c.json({ error: "Datos inválidos" }, 400);

  const { baseVersion, budget } = parsed.data;
  const data = JSON.stringify(budget);
  const now = new Date().toISOString();

  const stmt =
    baseVersion === 0
      ? c.env.DB.prepare("INSERT INTO budget (user_id, data, version, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(user_id) DO NOTHING").bind(c.var.userId, data, now)
      : c.env.DB.prepare("UPDATE budget SET data = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ?").bind(data, now, c.var.userId, baseVersion);

  const res = await stmt.run();
  if (!res.meta.changes) return c.json({ error: "Conflicto: hay una versión más reciente" }, 409);
  return c.json({ version: baseVersion + 1, updatedAt: now });
});

app.all("/api/*", (c) => c.json({ error: "No encontrado" }, 404));
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((err, c) => {
  console.error("error no controlado", err instanceof Error ? err.message : "desconocido");
  return c.json({ error: "Error interno" }, 500);
});

export default app;
