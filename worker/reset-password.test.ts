import { describe, expect, it } from "vitest";
// @ts-expect-error: script en JavaScript plano, sin tipos.
import { hashPassword as scriptHash, resetSql } from "../scripts/reset-password.mjs";
import { verifyPassword } from "./auth";
import { testD1 } from "./test-d1";

describe("scripts/reset-password.mjs", () => {
  it("genera un hash que verifyPassword del Worker acepta", async () => {
    const stored = await scriptHash("contraseña-nueva-2026");
    expect(await verifyPassword("contraseña-nueva-2026", stored)).toBe(true);
    expect(await verifyPassword("otra-contraseña-2026", stored)).toBe(false);
  });

  it("su SQL cambia la contraseña, cierra sesiones y quita bloqueos", async () => {
    const { sqlite } = testD1();
    sqlite.exec("INSERT INTO users VALUES ('default', 'a@b.co', 'x', 'eA==', 1, 'antes', 'antes')");
    sqlite.exec("INSERT INTO sessions VALUES ('h', 'default', 'antes', '2999-01-01')");
    sqlite.exec("INSERT INTO login_attempts VALUES ('local', 5, '2999-01-01')");
    const stored = await scriptHash("contraseña-nueva-2026");
    sqlite.exec(resetSql(stored, "ahora"));
    const u = sqlite.prepare("SELECT password_hash, password_salt, password_iterations, password_changed_at FROM users").get() as Record<string, unknown>;
    expect(u).toEqual({ password_hash: stored.hash, password_salt: stored.salt, password_iterations: 100_000, password_changed_at: "ahora" });
    expect(sqlite.prepare("SELECT count(*) AS n FROM sessions").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT count(*) AS n FROM login_attempts").get()).toEqual({ n: 0 });
  });
});
