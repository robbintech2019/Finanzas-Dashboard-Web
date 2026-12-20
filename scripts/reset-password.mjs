#!/usr/bin/env node
/**
 * Restablece la contraseña del dueño cuando la olvidaste (no hay correo de recuperación).
 *
 *   npm run auth:reset-password -- --local     base de datos local (npm run dev)
 *   npm run auth:reset-password -- --remote    base de datos publicada en Cloudflare
 *
 * Pide la contraseña nueva dos veces sin mostrarla, calcula el hash igual que worker/auth.ts
 * (PBKDF2-SHA256, 100 000 iteraciones, sal de 16 bytes) y cierra todas las sesiones abiertas.
 * También borra los intentos fallidos, por si quedaste bloqueado.
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const ITERATIONS = 100_000;
const MIN_LENGTH = 10;
const MAX_LENGTH = 200;

const toBase64 = (bytes) => Buffer.from(bytes).toString("base64");

/** Mismo algoritmo que hashPassword en worker/auth.ts. */
export async function hashPassword(password, salt = globalThis.crypto.getRandomValues(new Uint8Array(16)), iterations = ITERATIONS) {
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return { hash: toBase64(new Uint8Array(bits)), salt: toBase64(salt), iterations };
}

/** Sentencias a ejecutar. Los valores son base64 y un número: no pueden romper las comillas. */
export function resetSql(stored, now = new Date().toISOString()) {
  for (const v of [stored.hash, stored.salt]) if (!/^[A-Za-z0-9+/=]+$/.test(v)) throw new Error("hash inesperado");
  return [
    `UPDATE users SET password_hash = '${stored.hash}', password_salt = '${stored.salt}', password_iterations = ${Number(stored.iterations)}, password_changed_at = '${now}' WHERE id = 'default';`,
    "DELETE FROM sessions;",
    "DELETE FROM login_attempts;",
  ].join(" ");
}

/** Lee una línea sin mostrar lo que se escribe. */
function askHidden(question) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    if (!stdin.isTTY) {
      reject(new Error("Ejecuta este comando en una terminal interactiva."));
      return;
    }
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

function wrangler(mode, args, capture = false) {
  return spawnSync("npx", ["wrangler", "d1", "execute", "DB", `--${mode}`, ...args], {
    stdio: capture ? ["inherit", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
  });
}

async function main() {
  const modes = process.argv.slice(2).filter((a) => a === "--local" || a === "--remote");
  if (modes.length !== 1) {
    console.error("Uso: npm run auth:reset-password -- --local   (o --remote para la base publicada)");
    process.exit(1);
  }
  const mode = modes[0].slice(2);

  const check = wrangler(mode, ["--json", "--command", "SELECT email FROM users WHERE id = 'default'"], true);
  if (check.status !== 0) {
    console.error("No se pudo leer la base de datos. ¿Aplicaste las migraciones (npm run db:migrate:" + mode + ")?");
    process.exit(1);
  }
  let email;
  try {
    email = JSON.parse(check.stdout)[0]?.results?.[0]?.email;
  } catch {
    /* salida inesperada de wrangler */
  }
  if (!email) {
    console.error("Todavía no hay cuenta creada: abre la app y completa el asistente inicial.");
    process.exit(1);
  }

  console.log(`Cuenta: ${email}`);
  const first = await askHidden(`Contraseña nueva (mínimo ${MIN_LENGTH} caracteres): `);
  if (first.length < MIN_LENGTH || first.length > MAX_LENGTH) {
    console.error(`La contraseña debe tener entre ${MIN_LENGTH} y ${MAX_LENGTH} caracteres.`);
    process.exit(1);
  }
  const second = await askHidden("Repite la contraseña: ");
  if (first !== second) {
    console.error("Las contraseñas no coinciden. No se cambió nada.");
    process.exit(1);
  }

  const result = wrangler(mode, ["--command", resetSql(await hashPassword(first))]);
  if (result.status !== 0) {
    console.error("No se pudo guardar la contraseña nueva.");
    process.exit(1);
  }
  console.log("Listo: contraseña cambiada y sesiones cerradas. Entra de nuevo en la app.");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
