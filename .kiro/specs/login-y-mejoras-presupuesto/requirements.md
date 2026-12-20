# Documento de requisitos

## Introducción

Finanzas es una app de presupuesto personal para un solo usuario. Hoy no tiene login: cualquiera que llegue a la dirección ve y cambia los datos. Además, la moneda se elige después, en Perfil, y no al empezar.

Este spec cubre cuatro cosas:

1. **Configuración inicial con login.** La primera vez que se abre la app, un asistente pide tipo de ingreso, moneda y luego correo y contraseña. Con eso se crea la única cuenta (la del dueño) y la app queda cerrada para esa persona.
2. **Ajustes de moneda.** El presupuesto nuevo deja de quedar fijo en dólares, el dólar se muestra como `US$` y la vista arranca en la moneda principal.
3. **Mejoras al presupuesto:**
   - Editar gastos e ingresos variables.
   - Una sección nueva, «Donaciones y Regalos».
   - Elegir de qué cuenta sale un gasto.
4. **Compatibilidad.** Los datos y respaldos existentes siguen funcionando.

**Punto de partida.** Se trabaja sobre la rama `adapt-usd-puerto-rico`. Esa rama ya contiene la adaptación a dólares: formato de números según la moneda, corrección de conversiones y tolerancia de pago por moneda. Esa adaptación todavía no tiene commit.

**Convenciones del documento:**
- Los criterios usan EARS en español: CUANDO / MIENTRAS / SI… ENTONCES / DONDE / EL SISTEMA DEBERÁ.
- «El dueño» es la única cuenta de usuario.

### Fuera de alcance (backlog)

- **Guía de reparto configurable.** Que cada persona elija en Perfil qué guía usar y la app calcule en base a ella:
  - 50/30/20 (necesidades, gustos y ahorro). Es la actual y seguiría siendo la predeterminada.
  - 70/20/10 (vivir, ahorro o deudas, y dar o invertir).
  - 10/10/80 (dar, ahorrar y vivir).
  - Una guía propia, con porcentajes elegidos por el usuario para vivir, ahorro y donaciones.
  Con eso, Donaciones y Regalos podría tener su propio porcentaje en lugar de contar dentro de «Gustos». En este spec, la guía se calcula en una función de `calc.ts` (no dentro de la pantalla), para que sumar estas reglas después sea sencillo.
- **Transferencias entre cuentas.** Mover dinero de una cuenta a otra, por ejemplo al cobrar. Se decidió dejarlo para una fase futura. El historial de gastos con cuenta, que sí entra en este spec, no debe impedirlo.
- **Multi-cuenta pública.** Cualquiera podría registrarse y tener su propio presupuesto. Será una fase futura. El diseño de este spec no debe impedirla.
- **MCP.** No se agregan herramientas para Donaciones ni para elegir la cuenta de un gasto. Siguen en colones (`CRC`) y con su token aparte. La única excepción son los ajustes mínimos del criterio 7.9, para que editar o borrar un gasto desde MCP no descuadre los saldos.
- **Issue al repo original.** Se reporta por separado, en otro frente: el tipo de cambio de Hacienda devuelve 403, hay errores con monedas que no son colones y se sugiere login.
- **Recuperar contraseña por correo.** Requiere un servicio de correo.

## Requisitos

### Requisito 1: Asistente de configuración inicial

**Historia de usuario:** Como dueño que abre la app por primera vez, quiero elegir cómo recibo mis ingresos, mi moneda y crear mi cuenta en un solo recorrido, para que la app quede lista y cerrada para mí desde el inicio.

#### Criterios de aceptación

1. CUANDO se abre la app y no existe la cuenta del dueño, EL SISTEMA DEBERÁ mostrar el asistente de configuración en lugar de la app o de la pantalla de login.
2. EL SISTEMA DEBERÁ presentar el asistente en tres pasos, en este orden:
   - (a) tipo de ingreso (asalariado, independiente o mixto);
   - (b) moneda principal;
   - (c) correo y contraseña.
3. CUANDO se muestra el paso de moneda, EL SISTEMA DEBERÁ preseleccionar la moneda según la región del navegador (por ejemplo `es-PR` o `en-US` → USD, `es-CR` → CRC). SI la región no corresponde a ninguna moneda disponible, ENTONCES EL SISTEMA DEBERÁ preseleccionar USD.
4. EL SISTEMA DEBERÁ permitir volver al paso anterior del asistente sin perder lo ya elegido.
5. CUANDO se envía el último paso con datos válidos, EL SISTEMA DEBERÁ:
   - crear la cuenta del dueño;
   - guardar en el presupuesto el tipo de ingreso y la moneda elegidos;
   - iniciar la sesión;
   - mostrar el Resumen.
6. SI ya existe un presupuesto con datos guardados de antes del login, ENTONCES EL SISTEMA DEBERÁ:
   - conservarlo y asociarlo a la cuenta creada;
   - omitir los pasos de tipo de ingreso y moneda si el presupuesto ya los tiene definidos.
7. CUANDO la cuenta del dueño ya existe, EL SISTEMA DEBERÁ rechazar cualquier intento de crear otra cuenta, tanto desde la interfaz como llamando al API directamente.
8. EL SISTEMA DEBERÁ exigir:
   - un correo con formato válido;
   - una contraseña de al menos 10 caracteres;
   - una confirmación de la contraseña que coincida.
   EL SISTEMA DEBERÁ mostrar el error junto al campo correspondiente.
9. DONDE el servidor tenga definido el secreto `SETUP_CODE` (recomendado al publicar en internet), EL SISTEMA DEBERÁ pedir ese código en el paso de cuenta y rechazar la creación si no coincide. Así nadie más puede reclamar la cuenta entre el despliegue y la primera configuración.

### Requisito 2: Inicio y cierre de sesión

**Historia de usuario:** Como dueño, quiero entrar con mi correo y contraseña y poder cerrar sesión, para que nadie más vea ni cambie mis finanzas.

#### Criterios de aceptación

1. MIENTRAS no haya una sesión válida y la cuenta del dueño exista, EL SISTEMA DEBERÁ mostrar la pantalla de login y no mostrar datos del presupuesto.
2. MIENTRAS no haya una sesión válida, CUANDO se pide `GET` o `PUT /api/budget`, EL SISTEMA DEBERÁ responder 401 sin datos.
3. CUANDO se envían un correo y una contraseña correctos, EL SISTEMA DEBERÁ:
   - crear una sesión en una cookie `HttpOnly`, `SameSite=Strict` y `Secure` (salvo en `localhost`);
   - mostrar la app.
4. SI el correo o la contraseña son incorrectos, ENTONCES EL SISTEMA DEBERÁ:
   - mostrar un único mensaje genérico («Correo o contraseña incorrectos»), sin revelar cuál de los dos falló;
   - tardar lo mismo en responder en ambos casos.
5. SI hay 5 intentos fallidos en 15 minutos desde la misma IP, ENTONCES EL SISTEMA DEBERÁ rechazar nuevos intentos desde esa IP hasta que pasen los 15 minutos.
6. EL SISTEMA DEBERÁ guardar la contraseña solo como hash con sal, usando PBKDF2-SHA256 de WebCrypto con al menos 100.000 iteraciones. No DEBERÁ guardarla ni registrarla en texto plano.
7. EL SISTEMA DEBERÁ:
   - expirar la sesión a los 30 días;
   - guardar en la base de datos solo un hash del token de sesión.
8. CUANDO el dueño pulsa «Cerrar sesión», EL SISTEMA DEBERÁ:
   - invalidar la sesión en el servidor;
   - borrar la cookie;
   - volver a la pantalla de login.
9. CUANDO una petición al API responde 401 con la app abierta (por ejemplo, porque la sesión expiró), EL SISTEMA DEBERÁ:
   - llevar al dueño a la pantalla de login;
   - conservar sin perder los cambios que aún no se guardaron, para enviarlos después de volver a entrar.
10. EL SISTEMA DEBERÁ mantener las protecciones actuales de `/api/*`:
    - límite de peticiones;
    - verificación de `Origin`;
    - `Content-Type: application/json` en las mutaciones;
    - CSP estricta.
11. EL SISTEMA DEBERÁ mantener `/mcp` protegido por `MCP_TOKEN` e independiente de la sesión web. Las escrituras por MCP DEBERÁN aplicarse al presupuesto del dueño.

### Requisito 3: Cambiar y recuperar la contraseña

**Historia de usuario:** Como dueño, quiero cambiar mi contraseña y tener una forma de recuperarla si la olvido, para no perder acceso a mis datos.

#### Criterios de aceptación

1. CUANDO el dueño, con sesión iniciada, envía en Perfil su contraseña actual correcta y una nueva válida, EL SISTEMA DEBERÁ:
   - cambiar la contraseña;
   - cerrar todas las demás sesiones;
   - mantener abierta la sesión actual.
2. SI la contraseña actual es incorrecta, ENTONCES EL SISTEMA DEBERÁ rechazar el cambio con un mensaje claro.
3. EL SISTEMA DEBERÁ ofrecer un comando para restablecer la contraseña del dueño sin necesitar la contraseña actual. Debe funcionar contra la base local y contra la remota, y estar documentado en el README.
4. CUANDO se restablece la contraseña con ese comando, EL SISTEMA DEBERÁ invalidar todas las sesiones existentes.

### Requisito 4: Ajustes de moneda

**Historia de usuario:** Como dueño, quiero que la moneda la decida yo al empezar y que el dólar se vea como `US$`, para que la app sirva tanto en Puerto Rico como en Costa Rica u otro país.

#### Criterios de aceptación

1. EL SISTEMA DEBERÁ tomar la moneda principal de un presupuesto nuevo de lo elegido en el asistente (1.2b), no de un valor fijo.
2. EL SISTEMA DEBERÁ mostrar el dólar como `US$`, tanto en los montos como en el símbolo que aparece dentro de los campos.
3. EL SISTEMA DEBERÁ mostrar el símbolo de moneda dentro de los campos numéricos sin que se monte encima del número escrito, para cualquier moneda disponible (por ejemplo `US$`, `MX$` o `COP`).
4. CUANDO se carga un presupuesto y la moneda de vista guardada en el navegador no es la principal ni la secundaria, EL SISTEMA DEBERÁ mostrar los montos en la moneda principal.
5. CUANDO se completa el asistente, o se cambia la moneda principal en Perfil, EL SISTEMA DEBERÁ dejar la vista en la moneda principal. Por ejemplo, un usuario nuevo de colones no debe arrancar viendo dólares.
6. MIENTRAS la moneda principal sea CRC, EL SISTEMA DEBERÁ seguir comportándose como antes de la adaptación:
   - formato `1.234,56`;
   - campos de saldo en colones y en dólares en tarjetas y cuentas;
   - tolerancia de pago de ₡1;
   - tipo de cambio automático.

### Requisito 5: Editar gastos e ingresos variables

**Historia de usuario:** Como dueño, quiero corregir un gasto o un ingreso variable cuando me equivoco, sin tener que borrarlo y crearlo de nuevo.

#### Criterios de aceptación

1. EL SISTEMA DEBERÁ mostrar un botón «Editar» (ícono de lápiz) junto al de borrar en cada gasto de la página Gastos y en cada ingreso variable del historial.
2. CUANDO se pulsa «Editar», EL SISTEMA DEBERÁ mostrar el registro como formulario con sus valores actuales:
   - en un gasto: monto, rubro, cuenta (Requisito 7), fecha y nota;
   - en un ingreso: monto, fecha y nota.
3. CUANDO se guarda una edición válida, EL SISTEMA DEBERÁ:
   - actualizar el registro conservando su id;
   - recalcular los totales del mes, el gastado frente a lo presupuestado y el ingreso variable estimado.
4. SI la edición tiene un monto de 0 o menos, una fecha no válida o un rubro que ya no existe, ENTONCES EL SISTEMA DEBERÁ:
   - no guardarla;
   - mostrar el error, con las mismas reglas que al crear el registro.
5. CUANDO se pulsa «Cancelar», EL SISTEMA DEBERÁ descartar los cambios y dejar el registro como estaba.
6. CUANDO una edición cambia la fecha a otro mes, EL SISTEMA DEBERÁ mover el registro a ese mes, tanto en la lista como en los totales.
7. EL SISTEMA DEBERÁ permitir editar solo un registro a la vez.

### Requisito 6: Sección «Donaciones y Regalos»

**Historia de usuario:** Como dueño, quiero presupuestar y registrar mis donaciones y regalos en su propia sección, para ver cuánto destino a eso aparte de mis esenciales, ahorros y lujos.

#### Criterios de aceptación

1. EL SISTEMA DEBERÁ mostrar en Presupuesto una cuarta sección de rubros, «Donaciones y Regalos», con el mismo comportamiento que las demás:
   - añadir, renombrar y borrar rubros;
   - monto mensual;
   - porcentaje del ingreso.
2. EL SISTEMA DEBERÁ incluir los rubros de Donaciones y Regalos:
   - en el total asignado y en el balance;
   - en el selector de rubro de Gastos;
   - en el gastado frente a lo presupuestado;
   - en el gráfico y en la lista «Mayores rubros» del Resumen, con su propio color.
3. EL SISTEMA DEBERÁ contar Donaciones y Regalos dentro de «Gustos» en la guía 50/30/20, con un límite de hasta 30% junto con Lujos. El detalle de esa línea DEBERÁ decir «Lujos y donaciones». Así la guía sigue sumando todo lo asignado.
4. CUANDO se carga un presupuesto o respaldo sin esta sección, EL SISTEMA DEBERÁ tratarla como vacía, sin errores.

### Requisito 7: Cuenta de origen de un gasto (opcional)

**Historia de usuario:** Como dueño, quiero marcar de qué cuenta sale un gasto, para que el saldo de esa cuenta en «Tu dinero actual» refleje lo que gasté.

#### Criterios de aceptación

1. EL SISTEMA DEBERÁ mostrar, al anotar o editar un gasto, un selector «Cuenta» con:
   - las cuentas de «Tu dinero actual», agrupadas en «Disponible hoy» y «Ahorro»;
   - la opción «Ninguna», que es la predeterminada.
2. CUANDO se anota un gasto con una cuenta elegida, EL SISTEMA DEBERÁ:
   - guardar la cuenta en el gasto;
   - restar el monto del saldo de esa cuenta.
3. CUANDO se borra un gasto que tiene cuenta, EL SISTEMA DEBERÁ devolver el monto a esa cuenta.
4. CUANDO se edita un gasto que tiene cuenta, EL SISTEMA DEBERÁ:
   - devolver el monto anterior a la cuenta anterior;
   - restar el monto nuevo de la cuenta nueva (sea la misma o no).
5. SI un gasto dejaría la cuenta con saldo negativo, ENTONCES EL SISTEMA DEBERÁ:
   - permitirlo;
   - avisar que la cuenta queda en negativo;
   - mostrar el saldo negativo en Dinero y ahorros.
6. CUANDO se borra una cuenta que tiene gastos asociados, EL SISTEMA DEBERÁ:
   - conservar esos gastos sin cuenta;
   - avisar cuántos gastos quedan sin cuenta antes de confirmar el borrado.
7. EL SISTEMA DEBERÁ mostrar en la lista de gastos el nombre de la cuenta de origen cuando el gasto tenga una.
8. CUANDO se pulsa «Borrar todos los gastos del mes» (que existe para liberar espacio de meses pasados), EL SISTEMA DEBERÁ dejar los saldos de las cuentas sin cambios y DEBERÁ avisarlo en la confirmación.
9. CUANDO se edita o borra un gasto con cuenta desde las herramientas MCP, EL SISTEMA DEBERÁ ajustar el saldo de la cuenta igual que la interfaz.

### Requisito 8: Compatibilidad y calidad

**Historia de usuario:** Como dueño, quiero que mis datos y respaldos actuales sigan funcionando después de estos cambios.

#### Criterios de aceptación

1. EL SISTEMA DEBERÁ aceptar presupuestos y respaldos JSON creados antes de este spec. Todos los campos nuevos serán opcionales y tendrán un valor por defecto.
2. CUANDO se importa un respaldo, EL SISTEMA DEBERÁ:
   - validarlo con el esquema compartido;
   - conservar las cuentas de los gastos solo si esas cuentas existen en el respaldo.
3. EL SISTEMA DEBERÁ agregar los cambios de base de datos como migraciones nuevas y numeradas, sin editar las ya aplicadas.
4. EL SISTEMA DEBERÁ pasar `npm run typecheck`, `npm test` y `npm run build`, con pruebas nuevas para:
   - cálculos y mutaciones (editar, cuentas, Donaciones);
   - rutas de autenticación;
   - el límite de intentos.
