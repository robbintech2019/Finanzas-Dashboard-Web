# Product

**Finanzas** is a self-hosted personal budget web app (MIT, v1.0.0) that runs locally or on the user's own Cloudflare Workers + D1 account. No external auth service, no subscriptions.

## Features (one page each)
- **Resumen**: monthly or biweekly balance, 50/30/20 guide, spent vs. budgeted for the month, current money (available today vs. saved), net worth, emergency cushion, countdown to next payday.
- **Presupuesto**: income profile (`salaried` / `independent` / `mixed`), pay days, variable income based on the last 3 full months, budget lines for essentials, monthly savings and luxuries, exchange rate.
- **Gastos**: actual expenses by budget line and month, compared against the budget.
- **Deudas**: loans and dual-currency credit cards (`₡` and `$`) with credit limit, cutoff/due days, pay-in-full option, and payment history with interest split.
- **Ahorros**: accounts (`available` vs `savings`; only savings count toward the emergency cushion), savings goals with deadlines, assets.
- **Perfil**: theme (auto/light/dark), accent color, JSON backup export/import.
- **MCP server (`/mcp`)**: 31 tools (read, create, edit, batch-move expenses, delete) over Streamable HTTP so Claude or other MCP clients can query or record data.

## Key product rules
- **Single-user**: the open source edition has no login. The Worker uses a fixed `USER_ID = "default"`. Public deployments are expected to sit behind Cloudflare Access.
- **Multi-currency**: base currency is one of `CRC, USD, EUR, MXN, COP, CLP, PEN, ARS`. The secondary currency is USD, or EUR when the base is USD. With base `CRC`, the official BCCR rate is fetched automatically (via the Hacienda API). Other currencies use a manually entered rate.
- New budgets start empty (`emptyBudget()`, base `USD`). Budgets without `baseCurrency` are legacy and default to `CRC`.
- **Language**: everything user-facing is in **Spanish** (UI copy, error messages, MCP tool descriptions). Code comments and test names are also in Spanish. Keep that convention.
