# Documento de diseño

## Resumen

El diseño se apoya en la arquitectura actual y no la reemplaza.

- **Login (requisitos 1 a 3).** Una capa de autenticación nueva en el Worker (`worker/auth.ts`) con tres tablas D1 (usuarios, sesiones e intentos). Antes de la app hay una "puerta" en el cliente (`AuthGate`) que decide qué mostrar: el asistente inicial, el login o la app. El presupuesto sigue siendo un solo documento JSON por usuario.
- **Cuenta del dueño.** El dueño se crea con el id `"default"`, el mismo que hoy usan `/api/budget` y MCP. Así sus datos actuales y el MCP siguen funcionando sin migrar nada. En la futura multi-cuenta, los usuarios nuevos tendrán ids `uid()` y la misma tabla `budget` ya los separa por `user_id`.
- **Mejoras al presupuesto (requisitos 4 a 7).** Son funciones puras e inmutables en `src/shared/calc.ts` y campos opcionales en `schema.ts`, como pide el steering. La interfaz reutiliza las piezas que ya existen: `Card`, `CardHead`, `AmountField`, `SelectField`, `IconButton`, la tarjeta del onboarding y los tokens `--fy-*`. No se crean estilos nuevos salvo un color para Donaciones.
- **Compatibilidad (requisito 8).** Todo campo nuevo es opcional y tiene un valor por defecto en una función de acceso. La base de datos solo recibe una migración nueva, `0003`.

## Arquitectura

```mermaid
graph TD
    subgraph Cliente[SPA React]
      AG[AuthGate] -->|sin dueño| SW[SetupWizard]
      AG -->|sin sesión| LS[LoginScreen]
      AG -->|sesión válida| SP[StoreProvider + Shell]
      SP -->|401 en guardar| LS2[LoginScreen superpuesta]
    end
    subgraph Worker[Cloudflare Worker - Hono]
      AUTH[/api/auth/*/] --> AM[worker/auth.ts]
      MW[middleware requireSession] --> BUD[/api/budget/]
      MW --> FX[/api/exchange-rate/]
      MCP[/mcp + MCP_TOKEN/] --> MB[mutateBudget userId=default]
    end
    AM --> D1[(D1: users, sessions, login_attempts, budget)]
    BUD --> D1
    MB --> D1
    SW --> AUTH
    LS --> AUTH
    SP --> BUD
```

### Primera vez: asistente con creación de la cuenta

```mermaid
sequenceDiagram
    participant U as Usuario
    participant G as AuthGate
    participant W as Worker
    participant DB as D1
    G->>W: GET /api/auth/status
    W->>DB: ¿existe algún usuario?
    W-->>G: { hasOwner:false, legacy:{kind,currency}, setupCode:bool }
    G->>U: SetupWizard (pasos omitidos si legacy ya los tiene)
    U->>G: tipo de ingreso → moneda → correo, contraseña (y código)
    G->>W: POST /api/auth/setup {email, password, kind, baseCurrency, setupCode?}
    W->>DB: INSERT users ... WHERE NOT EXISTS (SELECT 1 FROM users)
    W->>DB: crear o completar el presupuesto de "default" (validado con budgetSchema)
    W->>DB: INSERT sessions (hash del token)
    W-->>G: 200 + Set-Cookie fz_session
    G->>U: monta StoreProvider → Resumen
```

### Sesión vencida con cambios pendientes

```mermaid
sequenceDiagram
    participant S as store.flush
    participant W as Worker
    participant L as LoginScreen (superpuesta)
    S->>W: PUT /api/budget
    W-->>S: 401
    S->>S: dirty = true, status = "auth", conserva latest
    S->>L: muestra el login sobre la app (sin desmontar)
    L->>W: POST /api/auth/login
    W-->>L: 200 + cookie
    L->>S: retry() → flush() envía los cambios
```

## Componentes e interfaces

### `worker/auth.ts` (nuevo)

- **Responsabilidad.** Hash y verificación de contraseñas, sesiones, límite de intentos y las rutas `/api/auth/*`.
- **Interfaz:**
  - `hashPassword(password, salt?, iterations = 100_000): Promise<{ hash, salt, iterations }>`. Usa PBKDF2-SHA256 de WebCrypto y devuelve los bytes en base64. 100,000 es el máximo que acepta workerd.
  - `verifyPassword(password, stored): Promise<boolean>`. Compara en tiempo constante, con el mismo `constantTimeEqual` que ya usa `index.ts`.
  - `createSession(db, userId): Promise<string>`. Guarda en la base `sha256(token)`, nunca el token. Vence en 30 días.
  - `sessionUser(db, cookieToken): Promise<{ id, email } | null>`.
  - `authRoutes: Hono` con estas rutas:
    - `GET /status`
    - `POST /setup`
    - `POST /login`
    - `POST /logout`
    - `POST /password`
  - `requireSession` es un middleware de Hono. Pone `c.var.userId` o responde 401 `{ error: "Sesión requerida" }`.
- **Dependencias:** `DB`, `SETUP_CODE` (secreto opcional), `budgetSchema`, `emptyBudget` y `fitsBodyLimit`.
- **Requisitos:** 1.1, 1.5 a 1.9, 2.2 a 2.8, 2.10, 3.1 y 3.2.

Detalle de cada ruta:

- **`GET /api/auth/status`.** Responde `{ hasOwner, authenticated, email?, setupCodeRequired, legacy? }`. `legacy` solo aparece cuando `!hasOwner`: dice si el presupuesto `"default"` ya tiene `profile.kind` y `baseCurrency`. Sirve para saltar los pasos que ya están definidos (1.6).
- **`POST /api/auth/setup`:**
  - Valida con Zod: correo con formato válido (hasta 120 caracteres), contraseña de 10 a 200, `kind` entre los tipos de ingreso, `baseCurrency` entre las `CURRENCIES` y `setupCode` opcional.
  - Si hay `SETUP_CODE`, lo compara en tiempo constante.
  - Inserta el usuario con `INSERT … SELECT … WHERE NOT EXISTS (SELECT 1 FROM users)`. Si `changes = 0`, responde 409 `{ error: "La cuenta ya existe" }` (1.7). Una sola sentencia evita que dos configuraciones simultáneas creen dos dueños.
  - Lee el presupuesto `"default"`. Si no existe, crea `emptyBudget(baseCurrency)` con `profile.kind`. Si existe, solo completa `kind` y `baseCurrency` cuando faltan. Valida con `budgetSchema` y escribe con la misma concurrencia optimista de `PUT /api/budget`.
  - Crea la sesión y la cookie.
- **`POST /api/auth/login`:**
  - Primero revisa `login_attempts`. Si hay 5 o más fallos en la ventana de 15 minutos, responde 429 `{ error: "Demasiados intentos. Espera 15 minutos." }`.
  - Si el correo no existe, igual verifica contra un hash de relleno, para que tarde lo mismo (2.4).
  - Si falla, suma un intento. Si acierta, borra los intentos de esa IP y las sesiones vencidas.
- **`POST /api/auth/logout`.** Borra la sesión de la cookie y responde con la cookie expirada (`Max-Age=0`).
- **`POST /api/auth/password`:**
  - Pide sesión, la contraseña actual y la nueva.
  - Un error en la contraseña actual cuenta como intento fallido.
  - Si acierta, actualiza el hash y borra las demás sesiones (`DELETE … WHERE user_id = ? AND token_hash <> ?`).
- **Cookie.** `fz_session=<token>; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`, y `Secure` cuando el esquema es `https:` (2.3). El token son 32 bytes aleatorios en base64url.

### `worker/index.ts` (cambios)

- Monta `app.route("/api/auth", authRoutes)` **después** de `app.use("/api/*", …)` y antes del `app.all("/api/*")` que devuelve 404. Hono ejecuta en el orden en que se registran las rutas, así que solo en esa posición pasan por el límite de peticiones, la revisión de `Origin`, `Content-Type` y las cabeceras (2.10). Una prueba confirma que `POST /api/auth/login` sin `Origin` responde 403.
- Aplica `requireSession` a `/api/budget` y `/api/exchange-rate`. `GET` y `PUT /api/budget` usan `c.var.userId` en lugar de la constante `USER_ID`. Con un solo dueño el valor es el mismo, `"default"`.
- `/mcp` no cambia: sigue con `MCP_TOKEN` y `userId = "default"` (2.11).

### `scripts/reset-password.mjs` (nuevo)

- **Uso:** `npm run auth:reset-password -- --local` o `-- --remote`.
- **Pasos:**
  1. Pide la contraseña nueva dos veces por la terminal, sin mostrarla.
  2. Calcula el hash con el mismo algoritmo, usando `globalThis.crypto.subtle`, que existe en Node 20 o más.
  3. Ejecuta `wrangler d1 execute DB --local|--remote --command "UPDATE users SET …; DELETE FROM sessions;"`.
- Es JavaScript plano para no depender de `tsx`. Una prueba confirma que `verifyPassword` acepta lo que genera el script.
- **Requisitos:** 3.3 y 3.4.

### Cliente: `src/auth.tsx` (nuevo) y `AuthGate`

- **Responsabilidad.** Consultar `/api/auth/status` y mostrar una de tres cosas:
  - `SetupWizard`;
  - `LoginScreen`;
  - `StoreProvider` con `Shell`.
- **`AuthGate`** envuelve el `StoreProvider` en `App.tsx`. Mientras consulta muestra el mismo `LoaderCircle` que hoy.
- **`useAuth()`** expone `{ email, logout(), changePassword() }` para Perfil.
- **Requisitos:** 1.1, 2.1, 2.8 y 2.9.

### `src/components/SetupWizard.tsx` (nuevo, reemplaza el primer arranque)

- **Base visual.** Reutiliza la tarjeta de `ProfileOnboarding`: `max-w-md rounded-[24px] bg-card p-5 shadow-[var(--fy-shadow)]` con `Logo`, `h1` y un subtítulo `text-muted-foreground`. Agrega el indicador «Paso N de 3» en `text-xs text-[var(--fy-faint)]`.
- **Paso 1.** Usa `ProfileKindPicker`, el mismo componente de Perfil.
- **Paso 2.** Un `CurrencyPicker` nuevo, que es un `radiogroup` con el mismo estilo y teclado que `ProfileKindPicker`:
  - Muestra 8 opciones en una cuadrícula de 2 columnas, cada una con `símbolo + nombre` (por ejemplo «US$ · Dólares estadounidenses»).
  - La opción preseleccionada sale de `suggestCurrency(navigator.languages)`.
- **Paso 3.** Usa `TextField` para correo, contraseña y confirmación, y el código si `setupCodeRequired`. Los errores se muestran debajo de cada campo con `text-[var(--fy-rose)]` y `aria-describedby`.
- **Botones.** «Continuar» es el botón principal actual (`fy-primary … h-12 rounded-full`). «Atrás» usa el estilo `secondaryBtn` de Gastos.
- **Estado.** Lo elegido vive en el estado del componente, así que volver atrás no lo pierde (1.4).
- Los pasos que `legacy` ya tiene definidos se omiten (1.6).
- **Requisitos:** 1.2 a 1.6, 1.8, 1.9 y 4.1.

`suggestCurrency(langs)` es una función pura en `src/shared/format.ts`. Toma la región de la etiqueta de idioma:
- `PR` o `US` → USD
- `CR` → CRC
- `MX` → MXN
- `CO` → COP
- `CL` → CLP
- `PE` → PEN
- `AR` → ARS
- `ES` y la zona euro → EUR
- Cualquier otra → USD

### `src/components/LoginScreen.tsx` (nuevo)

- Usa la misma tarjeta del asistente, con correo, contraseña y el botón «Entrar».
- El mensaje de error es único y genérico, en una línea `role="alert"` con `fy-rose`.
- Tiene dos modos:
  - **Pantalla completa**, cuando no hay sesión.
  - **Superpuesta**, cuando la sesión vence con la app abierta: un fondo `bg-background/80` y la tarjeta centrada, sin desmontar el `StoreProvider`.
- **Requisitos:** 2.1, 2.3, 2.4 y 2.9.

### `src/store.tsx` (cambios)

- `load()` y `flush()`: si la respuesta es 401, ponen `status = "auth"` y no `"fatal"`. `flush` deja `dirty = true` y no descarta `latest`.
- Expone `retry()`. Después de volver a entrar desde la pantalla superpuesta, llama `flush()`. Si `status` era `"auth"` y no había cambios pendientes, llama `load()` (2.9).
- **Vista de moneda (4.4 y 4.5):**
  - `loadView()` devuelve `currency: null` si no hay nada guardado.
  - Al cargar el presupuesto, si `view.currency` es `null` o no es la moneda principal ni la secundaria, se usa la principal.
  - El asistente y Perfil llaman `setView({ currency: base })`.
- El tipo de cambio de Hacienda solo se consulta cuando la moneda principal es CRC. Así se evita el error 502 en las demás monedas.

### Perfil (cambios)

- **Tarjeta nueva «Cuenta y seguridad»:**
  - Muestra el correo.
  - Tiene un formulario «Cambiar contraseña» (actual, nueva y confirmación) y el botón «Cerrar sesión», con estilo secundario e ícono `LogOut`.
  - Los mensajes van en `role="status"`, igual que en el respaldo (3.1, 3.2 y 2.8).
- Al restaurar un respaldo se aplica `sanitizeAccountRefs` (8.2).

### Moneda (`src/shared/format.ts`, `defaults.ts` y `ui/primitives.tsx`)

- `CURRENCY_META.USD.symbol = "US$"` (4.2).
- `emptyBudget(base: BaseCurrency = "CRC")` arma el presupuesto con esa moneda y con `exchangeRate = base === "CRC" ? 445 : 1`. Ya no queda fijo en dólares (4.1). El valor por defecto CRC mantiene las pruebas y los presupuestos antiguos.
- `NumberField`:
  - El espacio a la izquierda depende del largo del símbolo, con `style={{ paddingLeft: \`calc(${prefix.length}ch + 1.25rem)\` }}`, en lugar del `pl-8` fijo (4.3).
  - Prop nueva `allowNegative`: conserva un `-` al inicio al dar formato y al leer el número. Solo la usa el saldo de las cuentas (7.5).

### Editar movimientos (requisito 5)

- **`src/shared/calc.ts`:**
  - `updateExpense(b, id, patch: Partial<Omit<Expense,"id">>): Budget`. Devuelve la cantidad del gasto anterior a su cuenta, aplica el cambio, vuelve a ordenar por fecha y resta el monto nuevo de la cuenta nueva (7.4).
  - `updateIncome(b, id, patch): Budget`.
  - Si el monto es 0 o menos, o la fecha no es válida, las dos devuelven `b` sin cambios.
- **Primitivo nuevo `EditButton`** en `ui/primitives.tsx`. Es un `IconButton` con `Pencil` de lucide y tono normal, junto al `DeleteButton` (5.1).
- **Gastos (`src/pages/Gastos.tsx`):**
  - Los campos del formulario de alta (monto, rubro, cuenta, fecha y nota) se extraen a un componente `ExpenseFields`.
  - La fila en edición (`editingId`) muestra `ExpenseFields` en un bloque `rounded-[14px] bg-muted p-3`, con «Guardar» (botón principal pequeño, `h-11`) y «Cancelar» (secundario).
  - Solo se edita una fila a la vez (5.7).
  - Si la fecha cambia de mes, la fila deja la lista actual y se anuncia «Gasto movido a {mes}» en el `role="status"` que ya existe (5.6).
- **Ingresos variables (`src/components/VariableIncomes.tsx`).** El mismo patrón con `IncomeFields` (monto, fecha y nota) dentro del historial `<details>`.

### Donaciones y Regalos (requisito 6)

- **`schema.ts`:**
  - `giving: z.array(itemSchema).max(MAX_ROWS).optional()`.
  - `ItemSection` suma `"giving"`.
  - Función de acceso nueva `sectionItems(b, s) => b[s] ?? []`, en `calc.ts`. Todos los usos de `b[s]` pasan a usarla.
- **`calc.ts`:**
  - `Totals` suma `giving` y `pct.giving`, y `spent` lo incluye.
  - `SECTION_ORDER` suma `"giving"`.
  - `needsOnboarding` incluye la lista nueva.
- **Presupuesto:** una cuarta entrada en `SECTIONS`: `{ key: "giving", title: "Donaciones y Regalos", hint: "Lo que das a otros: donaciones, ofrendas y regalos" }`.
- **Gastos:** `SECTION_LABEL` y `SECTIONS` suman la sección.
- **Resumen:**
  - Segmento nuevo en el gráfico `{ key: "give", label: "Donaciones y Regalos", stroke: "var(--fy-give)" }` y `KIND_LABEL.give`.
  - En la regla 50/30/20, «Gustos» pasa a `actual = pct.luxuries + pct.giving` con el detalle «Lujos y donaciones» (6.3).
- **`styles.css`.** Token nuevo `--fy-give`, en el tema claro y en el oscuro, sacado de la misma familia de acento para que no desentone con la paleta. Se verifica a la vista que se distinga de `--fy-400` y del rayado de «Disponible».

### Cuenta de origen (requisito 7)

- **`schema.ts`:**
  - `expenseSchema.account: id.optional()`.
  - `accountSchema.crc` acepta negativos (`min(-1e12)`). Es un cambio que solo amplía lo permitido, así que los datos guardados siguen siendo válidos.
- **`calc.ts`:**
  - `adjustAccount(b, accountId, delta)`. Si la cuenta no existe, no hace nada.
  - `addExpense` resta el monto si el gasto tiene cuenta y la cuenta existe. Si no existe, quita el campo `account`.
  - `removeExpense` devuelve el monto a la cuenta (7.3).
  - `removeMonthExpenses` **no** devuelve nada (7.8). Sirve para liberar espacio de meses pasados y no debe cambiar los saldos de hoy.
  - Si un gasto viejo se descarta por llegar al tope `MAX_EXPENSES`, tampoco se devuelve nada.
  - `adjustAccount` solo toca el campo de la moneda principal (`crc`). En las cuentas con colones como moneda principal, el campo `usd` no cambia.
  - `removeAccount(b, id)` quita la cuenta y el campo `account` de sus gastos (7.6).
  - `expensesUsingAccount(b, id): number`.
  - `sanitizeAccountRefs(b)` quita referencias a cuentas que no existen.
- **Interfaz:**
  - El selector «Cuenta» es un `SelectField` con las opciones `Ninguna`, `Disponible hoy · {nombre}` y `Ahorro · {nombre}`.
  - En la lista se lee «{fecha} · {rubro} · desde {cuenta}».
  - Si la cuenta queda en negativo, se anuncia «{cuenta} quedó en negativo» con `fy-rose`.
  - En Ahorros, el campo de monto usa `allowNegative`. Al borrar una cuenta con gastos, se confirma con `window.confirm` mostrando cuántos gastos quedan sin cuenta, como ya se hace al borrar gastos.

## Modelos de datos

### Migración `migrations/0003_auth.sql`

```sql
CREATE TABLE users (
  id                  TEXT PRIMARY KEY,          -- "default" para el dueño
  email               TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash       TEXT NOT NULL,             -- base64
  password_salt       TEXT NOT NULL,             -- base64, 16 bytes
  password_iterations INTEGER NOT NULL,
  created_at          TEXT NOT NULL,
  password_changed_at TEXT NOT NULL
);
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,                  -- sha256(token) en base64url
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE login_attempts (
  ip           TEXT PRIMARY KEY,
  failures     INTEGER NOT NULL,
  window_start TEXT NOT NULL                     -- se reinicia pasados 15 min
);
```

### Presupuesto: campos nuevos, todos opcionales

- `giving?: Item[]`
- `expenses[].account?: string`. Es el id de una cuenta de `accounts`.
- `accounts[].crc` pasa de `≥ 0` a `≥ -1e12`.

## Propiedades de correctitud

1. Para cualquier presupuesto y cualquier gasto con cuenta existente, `removeExpense(addExpense(b, e), e.id)` deja todas las cuentas con el saldo inicial. (Valida 7.2 y 7.3)
2. Para cualquier gasto `e` y cualquier cambio `p`, `updateExpense(b, e.id, p)` produce los mismos saldos que borrar `e` y agregar `{...e, ...p}`. (Valida 5.3 y 7.4)
3. Para cualquier secuencia de altas, ediciones y borrados individuales de gastos, el saldo final de cada cuenta es igual a su saldo inicial menos la suma de los gastos que siguen vigentes con esa cuenta. (Valida 7.2 a 7.4)
3b. Para cualquier mes, `removeMonthExpenses` deja todos los saldos de las cuentas sin cambios. (Valida 7.8)
4. Para cualquier presupuesto sin `giving`, `totals` da lo mismo que antes del cambio. (Valida 6.4 y 8.1)
5. Para cualquier presupuesto, `pct.essentials + pct.debts + pct.savings + pct.luxuries + pct.giving = spent / net` cuando `net > 0`. (Valida 6.2 y 6.3)
6. Para cualquier contraseña, `verifyPassword(p, hashPassword(p))` es verdadero, y es falso con cualquier `p' ≠ p`. (Valida 2.6)
7. Para cualquier texto que se escriba, `parseTyped(formatTyped(x, sep), sep)` coincide con el número escrito, con hasta 2 decimales y también con signo cuando se permite. (Valida 4.3 y 7.5)

## Manejo de errores

- **Mensajes del servidor.** Son cortos y en español, como los que ya existen:
  - 400 «Datos inválidos»
  - 401 «Sesión requerida»
  - 403 «Código de configuración incorrecto»
  - 409 «La cuenta ya existe»
  - 429 «Demasiados intentos…»
  - El login fallido responde «Correo o contraseña incorrectos».
  - Nunca se revela si un correo existe.
- **Validación en el cliente.** Los errores aparecen junto a cada campo, con `aria-describedby`. El botón principal no se deshabilita en silencio: un error siempre explica qué falta.
- **401 con la app abierta.** Aparece la pantalla de login superpuesta y no se pierde nada (2.9). El indicador de guardado muestra «Sesión vencida: vuelve a entrar».
- **Cuenta en negativo.** Es un aviso, no un error (7.5).
- **Respaldo con referencias a cuentas que no existen.** Esas referencias se limpian y el resto se importa (8.2).

## Estrategia de pruebas

- **Unitarias (`src/shared/*.test.ts`, Vitest):**
  - `updateExpense` y `updateIncome`, incluido el cambio de mes.
  - Cuentas: alta, edición, borrado y borrado del mes.
  - `removeAccount` y `sanitizeAccountRefs`.
  - `totals` con `giving` y la regla 50/30/20.
  - `suggestCurrency`.
  - `formatTyped` y `parseTyped` con signo.
  - `emptyBudget("USD")`.
- **Propiedades.** Las propiedades 1 a 5 y 7 se prueban con un generador aleatorio simple y una semilla fija, dentro de Vitest. No se agrega ninguna dependencia nueva.
- **Worker (`worker/*.test.ts`).** Se extiende el `fakeDB` con las sentencias de `auth.ts`, que se exportan como constantes. Casos:
  - `status`;
  - `setup` una sola vez (el segundo intento responde 409);
  - `setup` con `SETUP_CODE`;
  - `setup` con un presupuesto previo, que debe conservarse;
  - login bueno y malo;
  - bloqueo con 5 fallos;
  - logout;
  - `/api/budget` sin cookie responde 401;
  - cambio de contraseña, que cierra las demás sesiones;
  - `/mcp` sigue funcionando con su token.
- **Script.** Una prueba confirma que un hash de `scripts/reset-password.mjs` pasa `verifyPassword`.
- **Verificación manual en el navegador.** Sobre una base local de prueba, nunca sobre tus datos:
  - Asistente con USD y con CRC, revisando que la vista arranque en la moneda principal.
  - Login y logout.
  - Bloqueo por intentos.
  - Sesión vencida a mitad de una edición, borrando la sesión en D1. Los cambios deben guardarse al volver a entrar.
  - Editar un gasto y un ingreso.
  - Donaciones en el gráfico y en la guía 50/30/20.
  - Un gasto con cuenta: el saldo baja; al editarlo y borrarlo, vuelve.
  - Cuenta en negativo.
  - Restaurar un respaldo viejo.
  - `US$` en los campos sin montarse sobre el número.
- **Antes de dar por terminada cada tarea:** `npm run typecheck && npm test && npm run build`.

## Riesgos y notas

- **Configuración pendiente en un despliegue.** Mientras no exista el dueño, cualquiera que llegue a la dirección podría crearlo. Por eso existe `SETUP_CODE` (1.9), y el README dirá que conviene definirlo antes de publicar.
- **Tablas y migraciones.** `0003` crea tablas y no toca `budget`, así que no hay riesgo para tus datos. Se aplica con `npm run db:migrate:local`.
- **Steering.** Hay que actualizar `.kiro/steering/product.md`, que hoy dice «sin login» y «base USD», y `tech.md`, para agregar `auth`, `SETUP_CODE` y las tablas nuevas.
- **MCP: ajustes mínimos para no romper saldos ni la compilación.** Las herramientas nuevas para Donaciones o cuentas siguen fuera de alcance. Pero hay que tocar `worker/mcp-tools.ts`:
  - Su lista `SECTIONS` pasa a usar un tipo propio de tres secciones (`"essentials" | "savings" | "luxuries"`). Así `b[section]` sigue estando siempre definido y el typecheck no falla.
  - `edit_expense` pasa por `updateExpense` para que, si el gasto tiene cuenta, el saldo se ajuste.
  - `delete_expense` ya usa `removeExpense`, así que devuelve el monto solo.
  - `delete_account` pasa por `removeAccount` para limpiar las referencias de los gastos.
  - Un gasto de Donaciones aparece «sin rubro» en MCP.
- **Rendimiento en Cloudflare.** PBKDF2 con 100,000 iteraciones puede acercarse al límite de CPU del plan gratis de Workers. Se mide cuando se publique, en una fase futura.
