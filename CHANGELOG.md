# Changelog

## [Sin publicar]

- **Login de un solo dueño.** La primera vez, un asistente pide tipo de ingreso, moneda principal y correo con contraseña, y crea la única cuenta. Después la app pide entrar. Contraseña con PBKDF2, sesión de 30 días en cookie `HttpOnly`, bloqueo de 15 minutos tras 5 intentos fallidos. Los datos que ya existían se conservan.
- `SETUP_CODE` opcional para que solo quien lo tenga pueda crear la cuenta en una URL pública.
- `npm run auth:reset-password -- --local|--remote` para restablecer la contraseña; cambio de contraseña y cierre de sesión en Perfil.
- Si la sesión vence con la app abierta, aparece el login encima y los cambios pendientes se guardan al volver a entrar.
- La moneda principal se elige al empezar (ya no hay una fija). El dólar se muestra como `US$`, los números siguen el formato de la moneda (`1,234.56` en USD) y la vista arranca en la moneda principal.
- Nueva sección **Donaciones y Regalos** en Presupuesto, Gastos y Resumen; cuenta dentro de «Gustos» en la guía 50/30/20.
- Editar gastos e ingresos variables con el lápiz.
- Elegir de qué cuenta sale un gasto: se descuenta del saldo, se devuelve al borrarlo y avisa si la cuenta queda en negativo.
- Correcciones para monedas distintas de colones: metas de ahorro, ingresos variables y abonos ya no convierten como si fueran colones; un abono a menos de 1 centavo salda la deuda.
- MCP: editar o borrar un gasto con cuenta ajusta el saldo; borrar una cuenta deja sus gastos sin cuenta. Sigue con 31 herramientas.

## [1.0.0] — 2026-12-15

- Primera publicación open source bajo licencia MIT.
- Presupuesto personal con perfiles de ingreso (asalariado, independiente, mixto), días de cobro, gastos reales, deudas y tarjetas bimoneda (`₡`/`$`) con límite y corte/pago, dinero actual (disponible y ahorro), metas de ahorro, patrimonio y respaldo/restauración en JSON.
- Tema automático, claro y oscuro con color de acento configurable.
- Servidor MCP (`/mcp`) con 31 herramientas CRUD, límite de cuerpo de 32 KB, bloqueo de lotes JSON-RPC y autenticación por `MCP_TOKEN`.
