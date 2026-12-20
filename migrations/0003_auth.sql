-- Login de un solo dueño. El dueño usa id "default", el mismo user_id que ya tiene el presupuesto guardado.
CREATE TABLE users (
  id                  TEXT PRIMARY KEY,
  email               TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash       TEXT NOT NULL,             -- PBKDF2-SHA256 en base64
  password_salt       TEXT NOT NULL,             -- base64, 16 bytes
  password_iterations INTEGER NOT NULL,
  created_at          TEXT NOT NULL,
  password_changed_at TEXT NOT NULL
);

-- Solo se guarda el sha256 del token de la cookie, nunca el token.
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Fallos de login por IP: 5 en 15 minutos bloquean esa IP hasta que pase la ventana.
CREATE TABLE login_attempts (
  ip           TEXT PRIMARY KEY,
  failures     INTEGER NOT NULL,
  window_start TEXT NOT NULL
);
