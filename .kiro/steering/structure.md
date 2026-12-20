# Project structure

```
src/                     React SPA (entry: index.html → src/main.tsx)
  App.tsx                AuthGate > StoreProvider > Shell: hash routing (#/resumen, #/gastos…), save badge, theme toggle, expired-session overlay
  auth.tsx               AuthGate (setup wizard / login / app from GET /api/auth/status) and useAuth (email, logout, changePassword)
  authApi.ts             authPost() and the AuthStatus type
  store.tsx              StoreProvider/useStore/useBudget: load, debounced save, conflicts, 401 → status "auth" + retry(), view (period/currency), FX rate
  theme.ts               Theme preference hook (localStorage "pf-theme"; accent in "pf-accent")
  styles.css             Tailwind 4 import + design tokens (CSS vars --fy-*, --background…), dark via [data-theme=dark]
  pages/                 One component per tab: Resumen, Presupuesto, Gastos, Deudas, Ahorros, Perfil
  components/            Feature components (Shell nav/NAV list, DebtPayments, SavingsGoals, VariableIncomes, SetupWizard + CurrencyPicker, LoginScreen, onboarding, guide)
  components/ui/         fy.tsx (motion variants/easings, ViewHead, MCard, Seg, Chip…), decorative background
  ui/                    primitives.tsx (Card, CardHead, TextField, NumberField, AmountField, SelectField, Stat, Add/DeleteButton, Empty), Logo
  shared/                Pure isomorphic logic, imported by BOTH the SPA and the Worker
    schema.ts            Zod budget schema, types, limits, date validators
    calc.ts              All financial calculations and immutable budget mutations (totals, netWorth, applyPayment, addExpense…)
    defaults.ts          emptyBudget(), uid()
    format.ts            Currency metadata, money/number formatting and parsing
    *.test.ts            Vitest unit tests next to the code
worker/                  Cloudflare Worker (wrangler main: worker/index.ts)
  index.ts               Hono app: security headers, /mcp auth + limits, /api/* guards, /api/auth routes, requireSession on /api/budget and /api/exchange-rate, SPA assets fallback
  auth.ts                Owner login: PBKDF2 hashPassword/verifyPassword, sessions, attempt lockout, authRoutes (status/setup/login/logout/password), requireSession, SQL constants
  crypto.ts              WebCrypto helpers shared by index.ts and auth.ts (constantTimeEqual, base64, sha256)
  mcp.ts                 MCP server factory, loadBudget/mutateBudget (validated, versioned writes), summary/read/quick-entry tools
  mcp-tools.ts           registerCrudTools: CRUD tools per entity, resolveByIdOrName
  exchange.ts            BCCR rate via api.hacienda.go.cr with in-isolate cache
  test-d1.ts             Test-only D1 over node:sqlite with the real migrations (used by index/auth tests)
  *.test.ts              Tests with app.request()/fetch (mcp.test.ts keeps its own fake D1)
migrations/              D1 SQL migrations (numbered, append-only; 0003_auth adds users, sessions, login_attempts)
scripts/                 reset-password.mjs (npm run auth:reset-password -- --local|--remote)
public/                  Static assets, _headers (CSP), theme.js (pre-paint theme), PWA manifest/icons
docs/screenshots/        README images
```

## Architecture rules
- **Business logic lives in `src/shared/`** and must stay pure: no React, DOM, or Worker APIs. Pages and MCP tools call into `calc.ts` instead of re-implementing math. Put new calculations there and test them.
- Budget mutations are **immutable functions** `(b: Budget, …) => Budget`. In the UI, apply them via `update((b) => …)` from `useStore()`. In MCP, apply them via `mutateBudget(fn)`, which revalidates with `budgetSchema` and `fitsBodyLimit` before writing.
- All amounts are stored as **monthly values in the base currency**. Convert for display with `toDisplay`/`fromDisplay` according to `view.period` and `view.currency`. Never store converted values.
- The Worker imports shared code by relative path (`../src/shared/...`). The SPA uses both the `@/` alias (→ `src/`) and relative imports, so either is fine inside `src/`.
- Reuse the UI primitives (`ui/primitives.tsx`, `components/ui/fy.tsx`) and the CSS tokens (`var(--fy-*)`, `bg-card`, `text-muted-foreground`, `fy-focus`, `fy-primary`) instead of hard-coded colors. Keep accessibility attributes (`aria-*`, `role="status"`, `sr-only`) and 44 px touch targets (`min-h-11`/`h-11`).
- Routing is hash-based. To add a page, add it to `NAV` in `components/Shell.tsx`, render it in `App.tsx`, and create it under `pages/`.

## MCP tools
- Register with `server.registerTool(name, { description (Spanish), inputSchema (Zod), annotations }, handler)`. Read tools use `readOnlyHint: true` and delete tools use `destructiveHint: true`.
- Return results through `jsonResult(data)` / `errorResult(message)`. Validate dates and months, and resolve entities with `resolveByIdOrName`.
- The tool count is asserted in `worker/mcp.test.ts` (currently 31) and mentioned in README.md and CHANGELOG.md. Update all three when adding or removing tools.

## Tests
- Add or extend tests whenever you change calculations, validation, the API, or MCP tools (per CONTRIBUTING.md).
- Use `emptyBudget()` as the fixture base and mutate fields. Write `describe`/`it` names in Spanish.
