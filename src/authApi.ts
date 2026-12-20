import type { BaseCurrency, ProfileKind } from "./shared/schema";

/** Respuesta de GET /api/auth/status. */
export interface AuthStatus {
  hasOwner: boolean;
  authenticated: boolean;
  email?: string;
  setupCodeRequired: boolean;
  /** Solo antes de crear la cuenta: lo que el presupuesto guardado ya tiene definido. */
  legacy?: { kind: ProfileKind | null; currency: BaseCurrency | null };
}

/** POST a /api/auth/*. Devuelve el código y el mensaje de error del servidor, si lo hay. */
export async function authPost(path: string, body: unknown): Promise<{ status: number; error?: string; data?: Record<string, unknown> }> {
  try {
    const res = await fetch(`/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, data, ...(typeof data.error === "string" ? { error: data.error } : {}) };
  } catch {
    return { status: 0, error: "Sin conexión con el servidor." };
  }
}
