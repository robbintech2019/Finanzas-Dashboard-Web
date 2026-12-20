/**
 * Solo para pruebas: una base D1 en memoria sobre node:sqlite con las migraciones reales.
 * Así las pruebas ejecutan el SQL de verdad (restricciones, upserts, NOT EXISTS) y no una imitación.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = join(import.meta.dirname, "..", "migrations");

export function testD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(MIGRATIONS, f), "utf8"));

  const statement = (sql: string, params: unknown[]) => ({
    bind: (...p: unknown[]) => statement(sql, p),
    async first<T>() {
      return (sqlite.prepare(sql).get(...(params as never[])) as T | undefined) ?? null;
    },
    async all<T>() {
      return { results: sqlite.prepare(sql).all(...(params as never[])) as T[] };
    },
    async run() {
      const r = sqlite.prepare(sql).run(...(params as never[]));
      return { meta: { changes: Number(r.changes) } };
    },
  });
  const db = { prepare: (sql: string) => statement(sql, []) } as unknown as D1Database;
  return { db, sqlite };
}
