# Product

**Finanzas** is a self-hosted personal budget web app (MIT, v1.0.0) that runs locally or on the user's own Cloudflare Workers + D1 account. No external auth service, no subscriptions.

## Features (one page each)
- **Resumen**: monthly or biweekly balance, 50/30/20 guide, spent vs. budgeted for the month, current money (available today vs. saved), net worth, emergency cushion, countdown to next payday.
- **Presupuesto**: income profile (`salaried` / `independent` / `mixed`), pay days, variable income based on the last 3 full months (each entry editable with a pencil), budget lines for essentials, monthly savings, luxuries and **Donaciones y Regalos** (`giving`, optional), exchange rate.
- **Gastos**: actual expenses by budget line and month, compared against the budget. Each expense can be edited inline (pencil) and can optionally come from an account in «Tu dinero actual» (`expense.account`), which deducts it from that account's balance.
- **Deudas**: loans and dual-currency credit cards (`₡` and `$`) with credit limit, cutoff/due days, pay-in-full option, and payment history with interest split.
- **Ahorros**: accounts (`available` vs `savings`; only savings count toward the emergency cushion), savings goals with deadlines, assets.
- **Perfil**: «Cuenta y seguridad» (email, change password, log out), theme (auto/light/dark), accent color, JSON backup export/import.
- **MCP server (`/mcp`)**: 31 tools (read, create, edit, batch-move expenses, delete) over Streamable HTTP so Claude or other MCP clients can query or record data.

## Key product rules
- **Single owner with login**: the first run shows a setup wizard (income kind → base currency → email + password, plus `SETUP_CODE` if configured) that creates the **only** account, with id `"default"` (the same `user_id` the budget and MCP already use). After that the app requires login; nobody can create a second account. Forgotten password: `npm run auth:reset-password -- --local|--remote`. Multi-account is a future phase (see the spec backlog).
- **Multi-currency**: base currency is one of `CRC, USD, EUR, MXN, COP, CLP, PEN, ARS`. The secondary currency is USD, or EUR when the base is USD. With base `CRC`, the official BCCR rate is fetched automatically (via the Hacienda API). Other currencies use a manually entered rate.
- The base currency is chosen in the setup wizard (preselected from the browser region). `emptyBudget(base = "CRC")`; budgets without `baseCurrency` are legacy and mean `CRC`. USD is shown as `$` (not `US$`; the owner asked for the plain sign).
- **50/30/20 guide**: «Gustos» = luxuries + giving (`budgetRule` in calc.ts). A configurable rule (70/20/10, 10/10/80, custom) is in the backlog.
- **Account balances** may go negative when expenses exceed them (a warning, not an error). Deleting one expense refunds its account; «borrar todos los gastos del mes» does not.
- **Language**: everything user-facing is in **Spanish** (UI copy, error messages, MCP tool descriptions). Code comments and test names are also in Spanish. Keep that convention.
