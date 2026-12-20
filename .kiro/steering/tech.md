# Tech stack

- **Language**: TypeScript 5.9, ESM (`"type": "module"`), strict mode with `noUncheckedIndexedAccess`. Use `!` or explicit checks on indexed access.
- **Frontend**: React 19, Vite 8, Tailwind CSS 4 (`@tailwindcss/vite`, configured in CSS, no `tailwind.config`), Motion (`motion/react`), `lucide-react` icons, Fontsource variable fonts.
- **Backend**: Cloudflare Workers + Hono 4, D1 (SQLite), served through `@cloudflare/vite-plugin`.
- **Validation**: Zod 4. One shared schema (`src/shared/schema.ts`) validates on the client, the API, and MCP.
- **MCP**: `@modelcontextprotocol/sdk`, `WebStandardStreamableHTTPServerTransport`, stateless.
- **Tests**: Vitest 5 (separate `vitest.config.ts` so the Cloudflare plugin is not loaded in tests).
- Node.js 20+ for the app; 22.13+ for `npm test` (worker tests use `node:sqlite` via `worker/test-d1.ts`). Package manager is **npm** (`package-lock.json`).
- No ESLint or Prettier config. Match the existing style: double quotes, semicolons, 2-space indent, long lines are fine (~160 to 200 chars).

## Commands
```bash
npm install
cp .dev.vars.example .dev.vars   # local env (DEV_BYPASS_AUTH, optional MCP_TOKEN, optional SETUP_CODE)
npm run db:migrate:local         # apply D1 migrations to the local DB (.wrangler/)
npm run dev                      # Vite + Worker at http://localhost:5173
npm run typecheck                # tsc --noEmit
npm test                         # vitest run
npm run build                    # vite build
npm run auth:reset-password -- --local   # reset the owner's password (interactive)
npm run db:migrate:remote        # remote D1 (production; ask first)
npm run deploy                   # vite build && wrangler deploy (production; ask first)
```
Before considering a change done, run `npm run typecheck && npm test && npm run build`.

## Data and persistence model
- D1 table `budget(user_id PK, data TEXT, version INTEGER, updated_at TEXT)`. The **whole budget is one JSON document** per user. There are no per-entity tables.
- Auth tables (migration 0003): `users` (single owner, id `"default"`, PBKDF2-SHA256 hash/salt/iterations), `sessions` (only `sha256(token)` stored, 30-day expiry) and `login_attempts` (per IP, 5 failures in 15 min lock).
- Expenses may reference an account (`expense.account`, optional). Use the calc.ts mutations (`addExpense`, `updateExpense`, `removeExpense`, `removeAccount`, `sanitizeAccountRefs`) so balances stay consistent; never edit `expenses` or `accounts[].crc` directly.
- Writes use **optimistic concurrency**: `PUT /api/budget` with `{ baseVersion, budget }`. `INSERT ... ON CONFLICT DO NOTHING` when `baseVersion` is 0, otherwise `UPDATE ... WHERE version = ?`. Zero changes returns 409.
- The client store (`src/store.tsx`) debounces saves (700 ms), flushes with `keepalive` when the page is hidden, and resyncs on `visibilitychange`.
- Size limits: body ≤ 256 KB (`MAX_BODY_BYTES`, check with `fitsBodyLimit`). Row caps are `MAX_ROWS` 80, `MAX_EXPENSES` 800, `MAX_INCOMES` 400, `MAX_PAYMENTS` 60 per debt, `MAX_TOTAL_PAYMENTS` 1000, `MAX_GOALS` 20.
- Schema changes: add new fields as `.optional()` with a default in an accessor (e.g. `debtKind(d) => d.kind ?? "loan"`) so stored budgets stay valid. Add SQL migrations as new numbered files in `migrations/`. Never edit applied migrations.

## Security conventions (keep them intact)
- Every response gets security headers and a strict CSP (also in `public/_headers`). No inline scripts and no external origins.
- `/api/*`: `Cache-Control: no-store`, rate limit (`API_LIMITER`, 120 requests per 60 s), same-origin `Origin` check and `application/json` required on mutations.
- Login: `/api/auth/*` is mounted after the `/api/*` middleware (so it gets the Origin/Content-Type/rate-limit checks). `requireSession` guards `/api/budget` and `/api/exchange-rate` and sets `c.var.userId`. Cookie `fz_session` is `HttpOnly`, `SameSite=Strict`, `Secure` on https. PBKDF2 uses 100 000 iterations (workerd maximum); use WebCrypto only (no `node:crypto`/`Buffer`) in Worker code. Optional `SETUP_CODE` secret gates the setup wizard on public deployments.
- `/mcp`: 32 KB body limit, JSON-RPC batches rejected, Bearer `MCP_TOKEN` compared in constant time, fails closed with 503 when no token is set (except on localhost with `DEV_BYPASS_AUTH=true`).
- Errors returned to clients are short Spanish messages. Don't leak internals.
- Never commit `.dev.vars`, `.env`, real backups, or real D1 IDs in `wrangler.jsonc`.

## Formatting and dates
- Format money with `money(v, currency)` and parse typed input with `parseTyped`/`formatTyped` from `src/shared/format.ts`. The number locale follows the base currency (`setNumberLocale`).
- Dates are `AAAA-MM-DD` strings, months are `AAAA-MM`. Validate with `isValidIsoDate`/`isValidMonth`. Use `localToday()`, `monthOf()` and `shiftMonth()` instead of raw `Date` math. Format with `Intl` and `timeZone: "UTC"`.
- IDs come from `uid()` (12 chars from `crypto.randomUUID`).
