/**
 * Login de un solo dueño: contraseña con PBKDF2, sesiones por cookie y límite de intentos.
 *
 * - La cuenta se crea una sola vez desde el asistente inicial (POST /setup). Después nadie más puede crearla.
 * - El dueño usa el id "default", el mismo que ya tienen los datos guardados y el MCP: no hay que migrar nada.
 * - Solo WebCrypto (sin node:crypto ni Buffer): el mismo código corre en workerd y en las pruebas de Node.
 */
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { needsOnboarding } from "../src/shared/calc";
import { emptyBudget } from "../src/shared/defaults";
import { CURRENCIES, budgetSchema, fitsBodyLimit, type Budget } from "../src/shared/schema";
import { constantTimeEqual, fromBase64, randomBytes, sha256Base64Url, toBase64, toBase64Url } from "./crypto";

export const OWNER_ID = "default";
export const SESSION_COOKIE = "fz_session";
export const SESSION_DAYS = 30;
/** Máximo que acepta PBKDF2 en workerd. */
export const PBKDF2_ITERATIONS = 100_000;
export const MAX_FAILURES = 5;
export const LOCK_MINUTES = 15;

export type AuthEnv = {
  Bindings: { DB: D1Database; SETUP_CODE?: string };
  Variables: { userId: string; sessionHash: string };
};

/** Sentencias SQL (exportadas para que las pruebas las reconozcan). */
export const SQL = {
  anyUser: "SELECT id FROM users LIMIT 1",
  insertOwner:
    "INSERT INTO users (id, email, password_hash, password_salt, password_iterations, created_at, password_changed_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)",
  userByEmail: "SELECT id, email, password_hash, password_salt, password_iterations FROM users WHERE email = ?",
  userById: "SELECT id, email, password_hash, password_salt, password_iterations FROM users WHERE id = ?",
  updatePassword: "UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, password_changed_at = ? WHERE id = ?",
  insertSession: "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
  sessionUser: "SELECT u.id AS id, u.email AS email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
  deleteSession: "DELETE FROM sessions WHERE token_hash = ?",
  deleteOtherSessions: "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?",
  deleteExpiredSessions: "DELETE FROM sessions WHERE expires_at <= ?",
  attempts: "SELECT failures, window_start FROM login_attempts WHERE ip = ?",
  /** Suma un fallo; si la ventana de 15 min ya pasó, la reinicia en 1. Una sola sentencia. Binds: ip, ahora, corte, corte. */
  recordFailure:
    "INSERT INTO login_attempts (ip, failures, window_start) VALUES (?, 1, ?) ON CONFLICT(ip) DO UPDATE SET failures = CASE WHEN login_attempts.window_start <= ? THEN 1 ELSE login_attempts.failures + 1 END, window_start = CASE WHEN login_attempts.window_start <= ? THEN excluded.window_start ELSE login_attempts.window_start END",
  clearAttempts: "DELETE FROM login_attempts WHERE ip = ?",
  budget: "SELECT data, version FROM budget WHERE user_id = ?",
  insertBudget: "INSERT INTO budget (user_id, data, version, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(user_id) DO NOTHING",
  updateBudget: "UPDATE budget SET data = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ?",
} as const;

/* ───────────── Contraseñas ───────────── */

export type StoredPassword = { hash: string; salt: string; iterations: number };

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return toBase64(new Uint8Array(bits));
}

export async function hashPassword(password: string, salt: Uint8Array<ArrayBuffer> = randomBytes(16), iterations = PBKDF2_ITERATIONS): Promise<StoredPassword> {
  return { hash: await pbkdf2(password, salt, iterations), salt: toBase64(salt), iterations };
}

export async function verifyPassword(password: string, stored: StoredPassword): Promise<boolean> {
  // Un valor fuera de rango (base dañada o editada a mano) no debe tumbar el Worker con un 500.
  if (!Number.isInteger(stored.iterations) || stored.iterations < 1 || stored.iterations > PBKDF2_ITERATIONS) return false;
  let salt: Uint8Array<ArrayBuffer>;
  try {
    salt = fromBase64(stored.salt);
  } catch {
    return false;
  }
  return constantTimeEqual(await pbkdf2(password, salt, stored.iterations), stored.hash);
}

/** Hash de relleno: si el correo no existe se verifica contra él, para que la respuesta tarde lo mismo. Se calcula en la primera petición. */
let fillerHash: Promise<StoredPassword> | null = null;
const filler = () => (fillerHash ??= hashPassword("relleno-sin-usuario", new Uint8Array(16)));

/* ───────────── Sesiones ───────────── */

type UserRow = { id: string; email: string; password_hash: string; password_salt: string; password_iterations: number };
const stored = (u: UserRow): StoredPassword => ({ hash: u.password_hash, salt: u.password_salt, iterations: u.password_iterations });

export async function createSession(db: D1Database, userId: string): Promise<string> {
  const token = toBase64Url(randomBytes(32));
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  await db.prepare(SQL.insertSession).bind(await sha256Base64Url(token), userId, now.toISOString(), expires.toISOString()).run();
  return token;
}

export async function sessionUser(db: D1Database, token: string | undefined): Promise<{ id: string; email: string; tokenHash: string } | null> {
  if (!token || token.length > 100) return null;
  const tokenHash = await sha256Base64Url(token);
  const row = await db.prepare(SQL.sessionUser).bind(tokenHash, new Date().toISOString()).first<{ id: string; email: string }>();
  return row ? { ...row, tokenHash } : null;
}

function setSessionCookie(c: Context, token: string) {
  setCookie(c, SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "Strict",
    secure: new URL(c.req.url).protocol === "https:",
    maxAge: SESSION_DAYS * 86_400,
  });
}

/** Middleware: exige una sesión válida y pone c.var.userId. */
export const requireSession: MiddlewareHandler<AuthEnv> = async (c, next) => {
  const user = await sessionUser(c.env.DB, getCookie(c, SESSION_COOKIE));
  if (!user) return c.json({ error: "Sesión requerida" }, 401);
  c.set("userId", user.id);
  c.set("sessionHash", user.tokenHash);
  await next();
};

/* ───────────── Límite de intentos ───────────── */

const clientIp = (c: Context) => c.req.header("CF-Connecting-IP") ?? "local";
const windowCutoff = () => new Date(Date.now() - LOCK_MINUTES * 60_000).toISOString();

async function isLocked(db: D1Database, ip: string): Promise<boolean> {
  const row = await db.prepare(SQL.attempts).bind(ip).first<{ failures: number; window_start: string }>();
  return !!row && row.failures >= MAX_FAILURES && row.window_start > windowCutoff();
}

async function recordFailure(db: D1Database, ip: string) {
  const cutoff = windowCutoff();
  await db.prepare(SQL.recordFailure).bind(ip, new Date().toISOString(), cutoff, cutoff).run();
}

const TOO_MANY = { error: `Demasiados intentos. Espera ${LOCK_MINUTES} minutos.` };

/* ───────────── Rutas /api/auth ───────────── */

const email = z
  .string()
  .trim()
  .max(120)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)
  .transform((s) => s.toLowerCase());
const newPassword = z.string().min(10).max(200);

const setupSchema = z.object({
  email,
  password: newPassword,
  kind: z.enum(["salaried", "independent", "mixed"]),
  baseCurrency: z.enum(CURRENCIES),
  setupCode: z.string().max(200).optional(),
});
const loginSchema = z.object({ email: z.string().max(200), password: z.string().max(200) });
const passwordSchema = z.object({ current: z.string().max(200), next: newPassword });

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

/**
 * Moneda que ya tiene un presupuesto guardado. Sin `baseCurrency` y con datos, es un presupuesto anterior en colones:
 * se respeta CRC (si no, el asistente dejaría montos en colones marcados como otra moneda). null = aún vacío, se puede elegir.
 */
export const storedCurrency = (b: Budget) => b.baseCurrency ?? (needsOnboarding(b) ? null : "CRC");

/**
 * Completa el presupuesto del dueño con lo elegido en el asistente, sin tocar lo que ya existe.
 * Devuelve la sentencia a ejecutar, o null si no hay nada que cambiar (o el presupuesto previo no es válido: se deja intacto).
 */
async function budgetCompletion(db: D1Database, kind: "salaried" | "independent" | "mixed", cur: (typeof CURRENCIES)[number]): Promise<D1PreparedStatement | null> {
  const now = new Date().toISOString();
  const row = await db.prepare(SQL.budget).bind(OWNER_ID).first<{ data: string; version: number }>();
  if (!row) {
    const b = emptyBudget(cur);
    b.profile.kind = kind;
    return db.prepare(SQL.insertBudget).bind(OWNER_ID, JSON.stringify(b), now);
  }
  let parsed;
  try {
    parsed = budgetSchema.safeParse(JSON.parse(row.data));
  } catch {
    return null;
  }
  if (!parsed.success) return null;
  const b = parsed.data;
  const hasCurrency = storedCurrency(b) !== null;
  if (b.profile.kind && hasCurrency) return null;
  const next = {
    ...b,
    profile: { ...b.profile, kind: b.profile.kind ?? kind },
    ...(hasCurrency ? {} : { baseCurrency: cur, exchangeRate: cur === "CRC" ? b.exchangeRate : 1 }),
  };
  if (!fitsBodyLimit(next)) return null;
  return db.prepare(SQL.updateBudget).bind(JSON.stringify(next), now, OWNER_ID, row.version);
}

export const authRoutes = new Hono<AuthEnv>();

authRoutes.get("/status", async (c) => {
  const db = c.env.DB;
  const hasOwner = !!(await db.prepare(SQL.anyUser).first());
  const user = hasOwner ? await sessionUser(db, getCookie(c, SESSION_COOKIE)) : null;
  let legacy: { kind: string | null; currency: string | null } | undefined;
  if (!hasOwner) {
    // Antes de crear la cuenta: qué ya está definido en el presupuesto guardado, para saltar esos pasos del asistente.
    const row = await db.prepare(SQL.budget).bind(OWNER_ID).first<{ data: string }>();
    if (row) {
      try {
        const p = budgetSchema.safeParse(JSON.parse(row.data));
        if (p.success) legacy = { kind: p.data.profile.kind ?? null, currency: storedCurrency(p.data) };
      } catch {
        /* presupuesto ilegible: el asistente pregunta todo */
      }
    }
  }
  return c.json({
    hasOwner,
    authenticated: !!user,
    ...(user ? { email: user.email } : {}),
    setupCodeRequired: !hasOwner && !!c.env.SETUP_CODE?.trim(),
    ...(legacy ? { legacy } : {}),
  });
});

authRoutes.post("/setup", async (c) => {
  const db = c.env.DB;
  const ip = clientIp(c);
  const parsed = setupSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json({ error: "Datos inválidos" }, 400);
  const { email, password, kind, baseCurrency, setupCode } = parsed.data;

  if (await db.prepare(SQL.anyUser).first()) return c.json({ error: "La cuenta ya existe" }, 409);

  const expected = c.env.SETUP_CODE?.trim();
  if (expected) {
    if (await isLocked(db, ip)) return c.json(TOO_MANY, 429);
    if (!constantTimeEqual(setupCode?.trim() ?? "", expected)) {
      await recordFailure(db, ip);
      return c.json({ error: "Código de configuración incorrecto" }, 403);
    }
  }

  // Todo lo que puede fallar va antes de crear el dueño: si el dueño queda creado, el asistente ya no se puede repetir.
  const pw = await hashPassword(password);
  const budgetStmt = await budgetCompletion(db, kind, baseCurrency);
  const now = new Date().toISOString();
  const inserted = await db.prepare(SQL.insertOwner).bind(OWNER_ID, email, pw.hash, pw.salt, pw.iterations, now, now).run();
  if (!inserted.meta.changes) return c.json({ error: "La cuenta ya existe" }, 409);

  if (budgetStmt) {
    try {
      await budgetStmt.run(); // Si otro guardado ganó la carrera, el presupuesto queda como estaba; la cuenta igual se crea.
    } catch (err) {
      console.error("setup: no se pudo completar el presupuesto", err instanceof Error ? err.message : "desconocido");
    }
  }
  if (expected) await db.prepare(SQL.clearAttempts).bind(ip).run();
  setSessionCookie(c, await createSession(db, OWNER_ID));
  return c.json({ ok: true, email });
});

authRoutes.post("/login", async (c) => {
  const db = c.env.DB;
  const ip = clientIp(c);
  const parsed = loginSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json({ error: "Datos inválidos" }, 400);
  if (await isLocked(db, ip)) return c.json(TOO_MANY, 429);

  const user = await db.prepare(SQL.userByEmail).bind(parsed.data.email.trim().toLowerCase()).first<UserRow>();
  const ok = (await verifyPassword(parsed.data.password, user ? stored(user) : await filler())) && !!user;
  if (!ok || !user) {
    await recordFailure(db, ip);
    return c.json({ error: "Correo o contraseña incorrectos" }, 401);
  }
  await db.prepare(SQL.clearAttempts).bind(ip).run();
  await db.prepare(SQL.deleteExpiredSessions).bind(new Date().toISOString()).run();
  setSessionCookie(c, await createSession(db, user.id));
  return c.json({ ok: true, email: user.email });
});

authRoutes.post("/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token && token.length <= 100) await c.env.DB.prepare(SQL.deleteSession).bind(await sha256Base64Url(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: new URL(c.req.url).protocol === "https:" });
  return c.json({ ok: true });
});

authRoutes.post("/password", requireSession, async (c) => {
  const db = c.env.DB;
  const ip = clientIp(c);
  const parsed = passwordSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json({ error: "Datos inválidos" }, 400);
  if (await isLocked(db, ip)) return c.json(TOO_MANY, 429);

  const user = await db.prepare(SQL.userById).bind(c.var.userId).first<UserRow>();
  if (!user || !(await verifyPassword(parsed.data.current, stored(user)))) {
    await recordFailure(db, ip);
    // 400 y no 401: un 401 haría creer a la app que la sesión venció.
    return c.json({ error: "La contraseña actual no es correcta" }, 400);
  }
  const pw = await hashPassword(parsed.data.next);
  await db.prepare(SQL.updatePassword).bind(pw.hash, pw.salt, pw.iterations, new Date().toISOString(), user.id).run();
  await db.prepare(SQL.deleteOtherSessions).bind(user.id, c.var.sessionHash).run();
  await db.prepare(SQL.clearAttempts).bind(ip).run();
  return c.json({ ok: true });
});
