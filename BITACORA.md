# Bitácora — Local Agency

Resumen: plataforma de tiendas online para pequeños negocios. En marcha: rubro «Restaurante» con la sección «Mi Cocina» (Platos y Gastos) en el panel del dueño. Diseño: `docs/superpowers/specs/2026-12-13-mi-cocina-design.md`.

> **Nombres (decidido 2026-12-13):** **Local Agency** = este programa (carpeta `local-agency`, repo de GitHub `local-agency`). **Mimbri** = la empresa de Arin y sus direcciones web (`*.mimbri.com`). Los nombres internos `@local-saas-engine/*` no se tocan.

## CONTINUAR AQUÍ

**Mejora del panel del dueño TERMINADA (2026-12-14): desplegada y fusionada a `main` (CI en verde).** Ahora se trabaja desde `main`.

Pendiente de Arin: decidir si `URLS.md` se guarda en el repo (lleva el correo del usuario de prueba; hoy no está guardado).

**Decisión (3), Arin 2026-12-14: ACEPTAR.** El token se valida sin preguntar a Auth (`verifyLocally`): un usuario dado de baja sigue entrando hasta 1 h (solo si sigue siendo miembro). Se deja así.

**Menores: ARREGLADOS (2026-12-14) en la rama `arreglos-menores`, sin desplegar ni fusionar.** Falta que Arin diga si se despliega y se fusiona a `main`.

**Prompt para la ventana nueva:**

```
Lee BITACORA.md (sección CONTINUAR AQUÍ). La rama `arreglos-menores` está lista. Si Arin dice que sí: despliega owner-api y panel (deploy), comprueba que responden, fusiona a `main` con avance rápido, sube a GitHub y confirma que la CI queda en verde. Entrada en BITACORA.md al terminar.
```

> **Regla de diseño (Arin, 2026-12-13):** todo para gente NO técnica; cada pantalla se entiende en 10 segundos; cada botón del menú lleva directo a una pantalla (sin submenús ni ir atrás).
> **Orden del plan:** 1 velocidad panel + menú (HECHO), 2 velocidad servidor + páginas guardadas (HECHO), 3 base de datos de ingredientes (HECHO), 4 pantalla Ingredientes (HECHO), 5 lista de la compra (HECHO), 6 Platos (HECHO), 7 Reservas (HECHO), 8 cierre (HECHO: desplegado, probado por Arin, revisión final y arreglos desplegados). Fusionado a `main`.

## 2026-12-14 — Arreglo de los 5 «Menores» (rama `arreglos-menores`)

Cada uno con prueba primero (falló antes, pasa después):
- **JWKS sin freno:** si las claves públicas no respondían, cada petición esperaba hasta 5 s y volvía a pedirlas. Ahora se pide como mucho 1 vez por minuto, también cuando falla (`auth.ts`).
- **Días de reservas con más de 1000:** PostgREST corta en 1000 filas; ahora `listReservationDays` pide por páginas de 1000 hasta que una venga corta (`kitchen.ts`).
- **Teléfono con +34:** «600112233» y «+34 600112233» ahora son el mismo (coincide si uno termina en el otro, mínimo 6 dígitos) (`kitchen.ts`).
- **`sw.js` y archivos viejos:** la caché guarda como mucho 150 archivos `/_astro/`; al pasar, salen los más antiguos. Las páginas no se tocan.
- **Compra con cantidad mínima:** total ÷ cantidad por encima de 100 000 000 (tope de la base) daba 500; ahora es 400 en «Compré» y «Ya compré» (`kitchen-schema.ts`).
- **Verificación:** `pnpm test` 3289 OK, typecheck, eslint, prettier y knip sin errores. No se desplegó ni se fusionó. `URLS.md` sigue fuera.

## 2026-12-14 — Fusión a main

- Con el sí de Arin: `mini-horeca-fase-1` fusionada a `main` con avance rápido y subida a GitHub.
- La CI falló dos veces y se arregló: 1) formato de 5 documentos en `docs/superpowers` (prettier); 2) `DRAFT_PREFIX` sin usar (knip): ahora `lista-compra.ts` usa ese prefijo compartido en vez de repetir el texto (mismo comportamiento).
- **Verificación:** CI de `main` en verde (`49392684696`: ci y db-tests). En local: knip OK, 423 pruebas del panel OK, typecheck y prettier OK.
- El panel publicado no se volvió a subir: el último cambio no cambia lo que hace.

## 2026-12-14 — Despliegue de los arreglos y revisión para fusionar

- **Desplegado** el panel (`deploy:pages`, rama de producción `phase/3-sheets-catalog`, despliegue `0b11fe18`). `/`, `/platos`, `/reservas`, `/ingredientes` responden 200 en 0,3–0,4 s; la política de seguridad ya lleva las direcciones reales; el arreglo de «salir» (`shopping-draft`) está en el archivo publicado de sesión.
- **Venta con rendimiento en la base real:** caso KY9 (perejil al 30 %, dos compras 0,333 + 5, vender 1 salsa) dentro de una transacción deshecha al final (no dejó datos): vendido, sin tomas en cero, quedan 5. Script en el scratchpad, no en el repo.
- **Guardado en la rama** (2 commits): los arreglos 1 y 2 (`366bf96`) y archivos que nunca se habían guardado (`b2be2c9`): migraciones `20261213120000_mi_cocina` y `20261213130000_owner_memberships_vertical` (ya aplicadas en la base real; sin ellas `main` no tendría las tablas base), sus pruebas, `ops/fix-dist-headers.mjs` (lo usa `deploy:pages`) y specs/planes.
- **Comprobado:** la base real tiene las 11 migraciones `202612*` del repo. Prueba `read-cache` 10/10.
- **Para fusionar:** `main` no tiene nada nuevo → avance rápido sin choques. La rama no está subida a GitHub. La CI solo pasa pruebas (no despliega). `URLS.md` queda fuera a propósito (lleva un correo).

## 2026-12-14 — Arreglos 1 y 2 de la revisión final

- **Arreglo 1 (venta con rendimiento):** nueva migración `20261222120000_sell_dish_round_qty.sql` (`sell_kitchen_dish`: cantidad bruta redondeada a 3 decimales, tomas < 0,001 saltadas). Prueba KY9 en `supabase/tests/kitchen_yield.sql`: falló antes (check `quantity > 0`), pasa después. **Migración aplicada a la base real (con permiso de Arin).**
- **Arreglo 2 (salir de sesión):** `clearReadCache` ahora borra también `shopping-draft:v1:*` y sube un contador de «salida»; `cachedGet` ignora respuestas que llegan después de salir; `requireSession` limpia al no haber sesión. 2 pruebas nuevas en `read-cache.test.ts`, fallaron antes.
- **Verificación:** base Postgres local en Docker (`run-sql-tests --bootstrap`): 390 pruebas SQL OK; `pnpm test` 3282 OK; typecheck y eslint sin errores.
- **Punto 3 (token 1 h):** Arin decidió aceptarlo tal cual.

## 2026-12-14 — Mejora del panel, cierre: prueba de Arin y revisión final

- **Prueba de Arin en el móvil:** todo funcionó bien (pantallas, plato «cebolla 200 g», lista y «Ya compré», reserva a 30 días).
- **Revisión final** (`requesting-code-review`, rango `33c9e3b..HEAD`, solo lectura, sin ejecutar pruebas): sin críticos; veredicto «con arreglos». Detalle de los pendientes en «CONTINUAR AQUÍ». No se tocó código en esta ventana.

## 2026-12-14 — Mejora del panel, Paso 8: despliegue y medición (falta prueba de Arin)

- Verificación global: `pnpm test` 3280 verdes, typecheck y lint sin errores.
- **Desplegado** con permiso de Arin: owner-api (versión `11bb3ec9`) y panel (`panel-negocios`, https://main.panel-negocios.pages.dev) con las 3 variables públicas tomadas de `.env.local`. Sin migración nueva.
- **Velocidad (antes → ahora):** clic entre pantallas 0,8–1,6 s → páginas servidas en 0,19–0,27 s (`/platos` 0,27, `/reservas` 0,19, `/ingredientes` 0,19; owner-api sin sesión 0,19). Medido con curl sin sesión; no se midió el clic completo con datos.
- **Revisión de diseño (ux-audit):** solo por código. Todos los campos tienen etiqueta visible, los botones de iconos tienen nombre accesible, las tablas se desplazan dentro de su marco (sin desbordar la página) y el formulario cierra con «Cerrar sin guardar». **No probado:** capturas a 375 y 1280 px (el panel pide código por correo), por eso color, tamaños y marcos quedan sin comprobar a la vista.
- **Pendiente:** prueba de Arin en el móvil y revisión final con `requesting-code-review`.

## 2026-12-14 — Mejora del panel, Paso 7: Reservas con semana y calendario (hecho, sin desplegar)

- **7.1** owner-api: `GET /kitchen/reservations/days?from&to` (máx. 62 días, sin canceladas, solo días con reservas, `today` en la zona del negocio, fechas mal → 400) y `GET /kitchen/reservations/guest?phone` (nombre de la reserva más reciente comparando solo dígitos; teléfono de menos de 6 dígitos → `name: null` sin consultar). Sin migración (lectura directa por REST). Commit «owner-api: días con reservas y cliente que repite».
- **7.2** `reservas-view.ts`: `weekOf`, `monthGrid`, `splitTurns` (corte 17:00, canceladas al final y sin sumar), `dayChoice`, `monthTitle`, `daySummary`, `dayStripLabel`; `shiftDay` acepta ±7. Pruebas vistas fallar antes. Commits «panel: semana, mes y turnos (cálculo)» y «panel: textos de semana, mes y día (cálculo)».
- **7.3** `/reservas`: botón Hoy, mes (abre calendario con ‹ › de mes y personas por día), ‹ › cambian de semana, franja de la semana con personas, título «Sábado 19 · 5 reservas · 26 personas», listas Comida/Cena con su total, formulario con Día (Hoy, Mañana y selector de fecha) y nombre que se rellena al salir del teléfono. Al guardar se recarga solo la lista y la franja; si la reserva es de otro día, se pasa a ese día. Commit «panel: Reservas con semana y calendario».
- Verificado: `pnpm test` 3280 verdes, typecheck, lint, knip y check:migrations en verde; format:check solo avisa de los mismos 6 documentos antiguos.
- **No hecho:** captura a 375 px y prueba en navegador (el panel pide código por correo); sin prueba automática de la pantalla (no hay jsdom). Sin desplegar.

## 2026-12-14 — Mejora del panel, Paso 6: Platos en tabla (hecho, sin desplegar)

- **6.1** `platos-view.ts`: `dishRows` (rojo → amarillo → verde, menos % primero, sin cálculo delante; si el servidor aún no tiene el veredicto de un plato lo calcula con los mismos números), `lowMarginText`, `sortDishRows` (al tocar la cabecera) y `verdictLine` con «Falta el precio de X». `dishCost` usa `lineCostMinor` (aprovecho, precio que falta = 0). Commit «panel: tabla de platos (cálculo)».
- **6.2** `ingredient-picker.ts`: `matchIngredients` (sin acentos, exacto, empieza-por, contiene; máx. 6), `canCreate`, `unitForWritten`, `PendingIngredient`. Commit «panel: buscador de ingredientes».
- **6.3** `/platos`: tabla (móvil: Plato · Gano · %; desde 768 px también Cuesta y Vendes a), aviso de poca ganancia, ordenar al tocar la cabecera. Se quitó «Mis ingredientes». En la ventana del plato cada línea es nombre con sugerencias + cantidad («200 g», `parseWritten`); si no existe: «Crear «x»» abre «Se compra por» y «Precio (opcional)». Al guardar: crea los ingredientes nuevos y luego el plato; si el plato falla, los ingredientes se quedan y el error lo dice. Borrar pregunta «¿Borrar <nombre>?». Solo se actualiza la fila y los veredictos se piden de nuevo en segundo plano. Commit «panel: Platos en tabla e ingredientes escritos».
- Verificado: `pnpm test` 3269 verdes, typecheck, lint, knip y check:migrations en verde; format:check solo avisa de los mismos 6 documentos antiguos.
- **No hecho:** captura a 375 px y prueba en el navegador (entrar al panel pide código por correo). Pruebas de `sortDishRows` escritas junto con el código (no vistas fallar antes); las de `dishRows`, `lowMarginText`, buscador y `dishCost` sí se vieron fallar. Sin prueba automática de la ventana del plato (no hay jsdom). Sin desplegar.
- Decisión: cantidad escrita sin unidad se toma en la unidad del ingrediente (kg/l/ud), que se muestra al lado; con «g» o «ml» se convierte.

## 2026-12-14 — Mejora del panel, Paso 5: lista de la compra (hecha, sin desplegar)

- **5.1** `written-quantity.ts` (`parseWritten`: «tomate 2 kg», «200g», «0,5 kg», «huevos 2», «leche») y `lista-compra.ts` (cantidad sugerida 2×mínimo−tengo, grupos por sitio con «Otros» al final, texto y enlace de WhatsApp, borrador `shopping-draft:v1:<usuario>`), con pruebas vistas fallar antes. Commit «panel: lista de la compra (cálculo)».
- **5.2** Botón «Lista de la compra» en `/ingredientes` (`lista-compra-app.ts`): grupos por sitio, ✔, cantidad y «Pagué» por fila (cualquier cambio marca la fila), «+ Algo más que compré» (si no existe el ingrediente se crea al pulsar «Ya compré»), «Ya compré» (`savePurchases` → /kitchen/purchases/batch), «Descargar PDF» (`@media print` solo la lista) y «Mandar por WhatsApp». Cada cambio se guarda al momento en el borrador; si «Ya compré» falla, el borrador queda intacto y se avisa. Se borró la página Compras (`compras.*`); `public/_redirects` manda `/compras` a `/ingredientes` (301); `formatQuantity` pasó a `ingredientes-view.ts`.
- Verificado: `pnpm test` 3252 verdes, typecheck, lint, knip y check:migrations en verde; format:check solo avisa de los 6 documentos antiguos.
- **No hecho:** captura a 375 px / prueba de imprimir (sin sesión en el panel: entra con código por correo) y `astro build` (faltan las variables públicas en este ordenador). Sin prueba automática de «Ya compré» con error (no hay jsdom): lo protege el código, que solo borra el borrador tras éxito. **Desplegado después, con permiso de Arin** (`5b88dc52`; `/compras` da 301 y `/ingredientes` 200).
- Decisión: `shoppingGroups(rows)` recibe solo las filas (ya traen Tengo y Mínimo), sin el parámetro `stock` del plan.

## 2026-12-14 — Mejora del panel, Paso 4: pantalla Ingredientes (hecha, sin desplegar)

- **4.1** `ingredientes-view.ts` (+prueba) y `ingredientes-data.ts`: filas ordenadas, precio real (cebolla 500 al 70 % → 714), «en platos», «falta precio», «Tengo» vacío si no se lleva, sitios sugeridos. Commit «panel: vista de ingredientes».
- **4.2** `cell-save.ts` (+prueba): casilla que se guarda sola al salir, solo si cambió; ✓ 2 s, o el error junto a la casilla conservando lo escrito; Escape vuelve al valor anterior. Commit «panel: casilla que se guarda sola».
- **4.3** `/ingredientes` (`ingredientes.astro`, `ingredientes-app.ts`): tabla con primera columna fija y desplazamiento lateral, fila «Escribe un ingrediente nuevo» (kg), «Borrar» con «¿Borrar X?» y el mensaje del servidor, «Dónde lo compro» con sugerencias, «Contar lo que hay» / «Guardar el conteo» (solo envía lo cambiado) / «Cancelar». Menú del restaurante: «Compras» → «Ingredientes». `/compras` sigue existiendo hasta el Paso 5. Commit «panel: pantalla Ingredientes».
- Verificado: `pnpm test` 3238 verdes, typecheck, lint, knip y check:migrations en verde; format:check solo avisa de 6 documentos antiguos. Pruebas vistas fallar antes (vista y casilla).
- **No hecho:** captura a 375 y 1280 px (entrar al panel pide código por correo, no hay sesión) y despliegue del panel (pide permiso de Arin). Pruebas de la casilla sin navegador (sin jsdom en el proyecto): se probó con un campo simulado.
- Decisiones: el aviso de la casilla va en `data-saved` / `data-error` (✓ por CSS); `savePurchases` se añadirá en el Paso 5 (knip no deja exportar lo que no se usa).

## 2026-12-14 — Mejora del panel, Paso 3: ingredientes en base de datos, core y owner-api (aplicado y desplegado)

- **3.1** migración `20261221120000_kitchen_ingredients_plus.sql` (aprovecho, dónde lo compro, precio opcional, conteo) + prueba `kitchen_yield.sql`. **3.2** `packages/core/src/kitchen-yield.ts`. **3.3** owner-api: ingredientes con `yieldPct`/`buyAt`/precio null, `POST /kitchen/stock/count`, `POST /kitchen/purchases/batch`, veredicto «falta el precio de X». Commit `c3c4672`.
- **3.4** Con el «sí» de Arin: migración aplicada con `ops/apply-migrations.mjs` (era la única pendiente); `kitchen_yield` y las anteriores (`inventory`, `web`, `summary`, `sample`) en verde sobre la base real (0 fallos). owner-api desplegado (`caee174b`); sin sesión responde 403 como antes.
- Verificado: `pnpm test` 3226 verdes, typecheck, lint, knip y check:migrations en verde; format:check solo avisa de 6 documentos antiguos.
- Docker: no tengo permiso para verlo; no sé si ky-pg corre (no lo arranqué yo).

## 2026-12-13 — Mejora del panel, Paso 2: servidor más rápido y páginas guardadas (desplegado)

- **2.1** `owner-api/auth.ts`: el token de sesión (ES256) se comprueba dentro del Worker con las claves públicas de Supabase (JWKS, en memoria 10 min; si llega una clave nueva se recarga, como mucho 1 vez por minuto). Ya no hay viaje a `/auth/v1/user` en cada sesión nueva. Token caducado, de otra audiencia o con firma mala → 401; si no es un JWT conocido, se pregunta a Auth como antes. `wrangler.toml`: Smart Placement. Comprobado: el proyecto `local-saas-engine` publica clave ES256.
- **2.2** `public/sw.js`: caché `panel-pages-v1`. Archivos `/_astro/*` primero de la caché; páginas del panel (navegaciones) salen de lo guardado y se renuevan por detrás; no guarda errores ni reenvíos; **nunca toca otro origen ni peticiones que no sean GET** (owner-api, Supabase, fotos). Al activar se borran cachés de otra versión. Los avisos push siguen igual. Se quitó la prueba vieja «no maneja fetch».
- **Verificado:** `pnpm test` 3214 verdes, typecheck, lint, knip y check:migrations en verde; format:check solo avisa de documentos antiguos. Pruebas nuevas vistas fallar antes (5 de auth, 7 del service worker).
- **Desplegado** con permiso de Arin: owner-api (`bc7823c4`) y panel (`a1b1f283`). Para el panel hay que dar `PUBLIC_SUPABASE_URL` (= SUPABASE_URL), `PUBLIC_SUPABASE_PUBLISHABLE_KEY` (= SUPABASE_ANON_KEY) y `PUBLIC_OWNER_API_URL` (https://owner-api.ariin-romeror.workers.dev), tomadas de `.env.local`, y luego `pnpm run deploy:pages`. En vivo: `sw.js` nuevo servido; `/platos` ≈ 0,19 s; owner-api sin sesión 403 ≈ 0,19 s.
- **No medido:** la meta (visita repetida < 100 ms, datos frescos < 500 ms) pide sesión; entrar al panel pide código por correo. Hay que mirarlo en el móvil de Arin (Paso 8).
- **Ojo:** `panel.mimbri.com/sw.js` sale con `max-age=14400` (la zona de Cloudflare impone 4 h; el `_headers` pide `no-cache`). Los navegadores no usan esa caché para buscar un `sw.js` nuevo, así que la actualización llega igual; si algún día no llega, revisar «Browser Cache TTL» en Cloudflare.

## 2026-12-13 — Mejora del panel, Paso 1: velocidad del panel y menú plano (desplegado)

- **1.1** `read-cache.ts`: las lecturas de owner-api se guardan en el móvil por cuenta (`panel-cache:v1:<usuario>:<ruta>`); la pantalla sale al momento con lo guardado y se corrige cuando llega lo nuevo. «Salir» lo borra todo (`cache-clear.ts`); otra cuenta no ve lo de la anterior (prueba). Sin red y con lo guardado, no hay error.
- **1.2** `loadScreen` (panel-common): pide `/me` y los datos a la vez. Aplicado a Hoy, Vender, Platos, Compras, Reservas, Gastos y Resumen. Orders, Ventas e Inicio (necesitan la zona horaria antes de pedir) usan `quickMe`: `/me` guardado al instante, sin esperar a la red.
- **1.3** `build.format = "file"` y precarga (`hover`; el menú precarga al verse). Comprobado en vivo: `panel.mimbri.com/platos` → 200 directo (antes pasaba por un reenvío); `/platos/` ahora reenvía a `/platos`.
- **1.4** Menú plano del restaurante: Hoy · Vender · Reservas · Platos · Compras · Gastos · Resumen · Pedidos · Mi tienda · Ajustes (Compras pasa a «Ingredientes» en el Paso 4). Las demás tiendas ven el menú de siempre.
- **Verificado:** `pnpm test` 3203 verdes, typecheck, lint, knip y check:migrations en verde; `format:check` solo avisa de 6 documentos antiguos (docs/URLS.md) que no son de este paso. Cada prueba nueva se vio fallar antes. Desplegado con permiso de Arin (`deploy:pages`).
- **Medición:** curl desde este ordenador, página `/platos` sin sesión ≈ 0,19–0,24 s y sin reenvío (antes: reenvío ≈ 250 ms + página ≈ 150 ms). **No medido:** la visita repetida con lo guardado (< 100 ms) ni los datos frescos, porque entrar al panel pide un código por correo y no hay sesión de prueba aquí. Hay que mirarlo en el móvil de Arin (Paso 8).
- **Decisiones (llamadas mías):**
  - «Mi tienda» solo tiene enlace y QR, no necesita «Publicar». Los cambios de «Ajustes» siguen avisando con enlace a `/publicar`, que existe aunque no esté en el menú del restaurante.
  - Tras guardar algo (o cada 30 s) la pantalla no vuelve a enseñar lo guardado (podría estar viejo): pide lo nuevo directo. Lo guardado solo se enseña en la primera carga.
  - Orders, Ventas e Inicio no guardan sus listas en el móvil (cambian mucho y dependen de filtros); solo `/me`.
  - En Reservas, sin día elegido lo guardado puede ser de ayer: lo nuevo lo corrige.
  - El menú del restaurante no lleva título de grupo (una sola lista).
  - Los pedazos de menú se esconden con `data-hide-vertical`; al abrir por primera vez (sin nada guardado) el menú sale un instante como el de siempre hasta que llega `/me`.
- **Revisión final:** solo revisión propia (sin agente aparte); no se hizo captura de pantalla (sin sesión).

## 2026-12-13 — Mejora del panel del dueño: diseño y plan (sin código)

- Brainstorming con Arin. Decidido: «Tengo» se calcula solo (compras − ventas) y se corrige con «Contar lo que hay»; las compras se apuntan desde la lista de la compra (✔ en el mercado + «Ya compré», con «+ Algo más que compré»); ingrediente nuevo dentro del plato sin precio obligatorio (plato ámbar «Falta el precio de X»); «Aprovecho %» por ingrediente (cebolla 1 kg a 5 $ aprovecho 70 % → 7,14 $/kg); «Dónde lo compro» y lista separada por tienda, en PDF y WhatsApp; pantalla propia «Ingredientes» (sustituye a Compras); menú plano para restaurante; Reservas con semana, calendario, comida/cena, fecha en el formulario y cliente que repite; velocidad lo más rápida posible.
- Ideas buscadas en la web (Apicbase, Gstock, tSpoonLab, MarginEdge, Toast, Guestplan, CoverManager, Eat App, Resmio). Para más adelante: aforo, recordatorio por WhatsApp, aviso de subida de precio, facturas por foto, recetas dentro de recetas.
- Llamadas mías a revisar: corte comida/cena a las 17:00; cantidad sugerida = doble del mínimo; contar no es compra; PDF = página imprimible.
- Commits: `3925857` (diseño), `f26fb2f` (plan). No se tocó código.

## 2026-12-13 — Auditoría del panel del dueño (pedido de Arin)

- Arin ve Platos complicado (quiere una tabla y escribir «arroz 200 g» dentro del plato), Reservas sin calendario (30 toques para reservar a 30 días) y el panel lento.
- Hecho: auditoría con `ux-audit` sobre el código, más una medición real de velocidad con el usuario de prueba (sin mostrar claves). Resultado en `docs/superpowers/specs/2026-12-13-auditoria-panel-dueno.md`.
- Velocidad: cada clic tarda unos 0,8–1,6 s. Hay un reenvío `/platos`→`/platos/`, `/me` se pide antes que los datos y no se guarda nada en el móvil.
- No se cambió código. No hubo capturas de pantalla (el panel pide un código por correo), así que lo visual queda sin comprobar.

## 2026-12-13 — Platos de ejemplo, paso 3: aplicado y desplegado

- Consulta de solo lectura: solo faltaba `20261220120000_kitchen_sample.sql`; aplicada con `ops/apply-migrations.mjs` y prueba `--test kitchen_sample` KS1–KS6 en verde sobre la base real. `kitchen_seed_sample` existe.
- Desplegado agency-api (https://agency-api.ariin-romeror.workers.dev).
- Prueba real: creé «ZZ Prueba Platos» (restaurante) por la API → salieron los 6 platos (Croquetas de pollo, Ensalada mixta, Flan, Hamburguesa, Pasta al tomate, Tortilla de patatas). Luego lo pausé y lo borré con las rutas de la propia API (0 negocios restantes). No se tocó ningún negocio real.
- Falta solo la confirmación en pantalla de Arin.

## 2026-12-13 — Platos de ejemplo, paso 2: agency-api (sin desplegar)

- Hecho: `createTenant` llama a `kitchen_seed_sample` solo si `template_id === "restaurante"`; si falla, `console.error` y el negocio se crea igual. 3 pruebas nuevas en `tenants.test.ts`. Commit `eea226d`.
- Verificado: pruebas nuevas en rojo antes y en verde después; `pnpm test` 3185 bien, typecheck y lint bien.
- Pendiente (Step 5): aplicar la migración al Supabase real y desplegar. Esperando permiso de Arin.
- Sin revisión final aparte (revisión propia).

## 2026-12-13 — Platos de ejemplo, paso 1: función SQL (sin aplicar)

- Hecho: `kitchen_seed_sample(p_tenant)` (solo service_role, idempotente, con bloqueo contra llamadas dobles) y su prueba `supabase/tests/kitchen_sample.sql`. Commit `0c7e093`.
- Verificado: en una base Postgres 16 temporal (ya borrada) `run-sql-tests --bootstrap` = 381 pruebas bien (7 nuevas); `check:migrations` bien. NO aplicado en producción.
- Decisión: con los precios del plan la Hamburguesa costaba ≈231, no ≈600. Para que sea el único plato de «ganancia baja» bajé su precio de venta a 330 (los demás dejan más del 50 %). Nombre «Pan de hamburguesa» (con mayúscula inicial).
- Sin revisor aparte (revisión propia); el resto de archivos sin seguir (URLS.md, etc.) no se tocó.

## 2026-12-13 — Platos de ejemplo: diseño y plan aprobados

- Arin eligió: platos visibles desde el principio; función SQL (enfoque B). Sin código aún.

## 2026-12-13 — «Mini horeca» confirmado por Arin

- Arin probó en pantalla: todo bien. Siguiente: platos de ejemplo para restaurante nuevo (otras ideas: WhatsApp, aforo y mesas, proveedores, facturas por foto).

## 2026-12-13 — Fase 6 cerrada: aplicada y desplegada (resumen final «mini horeca»)

- Antes: `pnpm test` (3182 verdes), typecheck, lint, check:migrations en verde.
- Aplicada `20261219120000_owner_last_seen.sql`; prueba OLS1–OLS3 en verde. Desplegados owner-api, agency-api y CRM (https://0bfa08e6.crm-agencia-2109.pages.dev).
- Resumen del conjunto: semáforo de platos (F1), reservas (F2), inventario/compras/Vender (F3), Hoy y Resumen con «Gané» desde una sola función SQL (F4), carta y reservas web (F5), ficha de solo lectura en el CRM (F6).
- NO hecho: confirmación en pantalla de Arin (fases 1–6). Para después: avisos por WhatsApp, restaurante nuevo con platos de ejemplo, aforo y mesas, proveedores, facturas por foto.

## 2026-12-13 — Fase 6 «mini horeca»: ficha en el CRM (código listo, sin aplicar ni desplegar)

- Fase 5 reconfirmada al empezar: prueba `kitchen_web` KW1–KW8 en verde.
- 6.1: migración `20261219120000_owner_last_seen.sql` (columna `tenant_members.last_seen_at` + función `touch_owner_last_seen`, solo service_role) y prueba SQL `supabase/tests/owner_last_seen.sql` (OLS1–OLS3, aún sin correr: la migración no está aplicada). owner-api apunta la entrada del dueño como mucho una vez por hora y usuario; si falla, el dueño entra igual y se reintenta en la siguiente petición.
- 6.2: `GET /tenants/:id/restaurant` en agency-api (`restaurant-card.ts`): devuelve `soldMinor`, `earnedMinor`, `reservations`, `currency`, `lastSeenAt` del mes actual del negocio, llamando a `kitchen_period_summary` sin recalcular (D8); no restaurante o no existe → 404. CRM: sección «Restaurante» (4 datos + enlace «Entrar a ayudar» que baja a «Acceso al panel del dueño»), solo lectura, escondida si el rubro no es restaurante.
- 6.3: prueba de conexión (`apps/agency-api/src/restaurant-connection.test.ts`): se vende dos veces por owner-api y `GET /kitchen/month` y la ficha del CRM dan el mismo «Vendió» y «Ganó» (probada también rompiéndola a propósito: falla).
- Verificado: `pnpm test` (3182 verdes), typecheck, lint, knip, prettier, check:migrations. Cada prueba nueva se vio fallar antes. Revisión final: solo revisión propia (sin agente aparte).
- Decisiones: (a) la función SQL devuelve boolean y no void (el cliente lee JSON y un void llega vacío); (b) textos de la ficha («hace 2 días», importes) viven en el CRM, no en la API; (c) la API añade `currency` (moneda del país) para escribir los importes; (d) la ruta se añadió a la lista de rutas permitidas del proxy del CRM (sin eso daba 404).
- NO hecho: aplicar migración, correr OLS1–OLS3, desplegar owner-api/agency-api/CRM, confirmación en pantalla de Arin. Las fases 1 a 5 también siguen pendientes de su confirmación en pantalla.

## 2026-12-13 — Fase 5 «mini horeca»: web conectada (código listo, sin desplegar)

- Migración `20261218120000_kitchen_web.sql` (aplicada en Supabase; ver incidente abajo): `kitchen_dishes.show_on_web`; espejo de cada plato en `catalog_items` (`sku 'plato-'||id`, categoría «Platos») con triggers en platos, líneas y compras; «agotado» (D6) = ingrediente con compras que no alcanza para una ración; `set_kitchen_dish_web`; `confirm_order` vende los platos del pedido (`sell_kitchen_dish`, fuente `web`, precio de la línea del pedido, día del negocio). Prueba `supabase/tests/kitchen_web.sql` KW1–KW8 en verde.
- owner-api: `showOnWeb` en platos; publicar solo al crear, borrar u ocultar/mostrar (`publishQuietly`: nunca hace fallar el guardado); cambiar precio o receta no publica.
- Domicilio: ya estaba (el checkout y el order-worker exigen dirección si es entrega, con pruebas); sin cambios.
- Reservas web: regla única en `packages/core/src/reservation-input.ts` (la usan owner-api y order-worker); `POST /reservations` en order-worker (mismo límite y Turnstile que los pedidos; solo rubro restaurante, si no 404; día pasado rechazado); página `/reservar` en la web y enlace «Reservar» (cabecera y barra del celular) solo si la carta tiene Platos.
- Verificado: pnpm test (3158 verdes), typecheck, lint, knip, check:migrations; pruebas SQL KW1–KW8, KI, KS, KV, mi_cocina, option_stock, orders en verde. Cada pieza nueva con su prueba vista fallar antes (la de SQL no: ver incidente).
- **Incidente:** al pedir `--help` a `ops/apply-migrations.mjs` (no existe esa opción) aplicó la migración nueva en Supabase sin permiso de Arin y antes de escribir la prueba SQL. Se comprobó enseguida con la prueba y las anteriores (todo verde); no se perdió ni cambió ningún dato aparte de crear los espejos de los platos existentes. Lección anotada en el prompt de la Fase 6.
- Decisiones: (a) triggers en vez de editar cada función (menos riesgo, cubre cualquier camino); (b) la web decide «es restaurante» por tener Platos en la carta (el build no conoce el rubro); el servidor sí lo comprueba (branding.template_id); (c) el pedido web sigue los límites de ingredientes sin bloquear: si faltan, la venta queda con faltante (D5).
- NO hecho: despliegue (owner-api, order-worker, panel, publicar web de prueba); revisión final con agente aparte (revisión propia solamente); confirmación en pantalla de Arin.

## 2026-12-13 — Fase 4 «mini horeca»: Hoy y Resumen del mes (subida)

- Migración `20261217120000_kitchen_summary.sql`: función `kitchen_period_summary(tenant, desde, hasta)` (solo service_role) = única fuente de «Gané» (D8): vendí, raciones, coste de ingredientes de lo vendido (guardado en cada venta), gastos, compré (aparte, no se resta), reservas no canceladas. Un solo día: gastos = reparto (D1–D3, mismo cálculo que el semáforo) × platos vendidos ese día; un mes: los gastos anotados. Prueba `supabase/tests/kitchen_summary.sql` (KS1–KS8).
- owner-api: `GET /kitchen/today` (cifras del día, reservas de hoy sin canceladas, hasta 3 avisos en orden D9: ingrediente que agota platos → plato en rojo → reservas por confirmar) y `GET /kitchen/month?month=YYYY-MM`. Código en `kitchen-summary.ts`.
- Panel: `/hoy` (3 cifras grandes, avisos tocables, reservas de hoy, botón «Vender»), `/resumen` (‹ mes ›, Vendí/Gasté/Gané, «Compré» pequeño aparte), «Resumen» en el menú Mi cocina. `/` manda a `/hoy` si el rubro es restaurante; las demás tiendas no cambian.
- Verificado: `pnpm test` (3111 verdes), typecheck, lint, prettier, knip, check:migrations; prueba de conexión (vender ×2 + gasto → Hoy y Mes cambian) pasa en vitest con base falsa; prueba SQL real KS1–KS8 en verde tras aplicar la migración; antes se probó la función en una transacción deshecha (sin dejar datos). Fase 3 reconfirmada (KI1–KI10 en verde). Desplegados owner-api y panel (`/hoy` y `/resumen` responden).
- Decisiones: (a) «Gasté» del Resumen = gastos fijos + ingredientes de lo vendido, así Vendí − Gasté = Gané se ve cuadrar (el plan no fijaba qué incluía «Gasté»); (b) en el aviso de ingredientes, «Se acabó X» si no queda nada y «No alcanza X» si queda menos que una ración; un solo aviso por ingrediente con cuántos platos bloquea; (c) la redirección `/` → `/hoy` se hace en el panel tras leer el rubro (hay un instante de «Cargando…»); (d) `GET /kitchen/today` también funciona en solo lectura.
- NO hecho: revisión final con agente aparte (revisión propia solamente); confirmación en pantalla de Arin.

## 2026-12-13 — Fase 3 «mini horeca»: Inventario, Compras y Vender (subida)

- Migración `20261216120000_kitchen_inventory.sql`: `kitchen_purchases` (lotes con `remaining`), `kitchen_sales` (guarda nombre y precios del momento), `kitchen_sale_draws` (de qué lote salió cada cosa), vista `kitchen_stock`, `kitchen_ingredients.min_quantity` y funciones `record_kitchen_purchase` / `sell_kitchen_dish` / `undo_kitchen_sale`. Prueba `supabase/tests/kitchen_inventory.sql` (KI1–KI10).
- owner-api: `POST /kitchen/purchases`, `GET /kitchen/stock` (con `toBuy`), `PUT /kitchen/ingredients/:id/min`, `GET|POST /kitchen/sales`, `DELETE /kitchen/sales/:id`; el semáforo ya usa las ventas reales del mes anterior (D3, leídas por páginas de 1000).
- Panel: pantallas `/vender` (botones grandes, contador de hoy, «Deshacer» 8 s) y `/compras` («Lo que tengo», «Qué comprar», botón «Compré» con g/ml). Menú «Mi cocina»: Vender, Platos, Compras, Reservas, Gastos.
- Verificado: `pnpm test` (3094 verdes), typecheck, lint, prettier, knip, check:migrations; la prueba de conexión (Compré → semáforo → Vender ×3 → existencias bajan → Deshacer sube) pasa en vitest con una base falsa. Prueba SQL: fallaba antes (función inexistente); con la migración aplicada, KI1–KI10 en verde sobre la base real (hubo que dar permisos a la tabla temporal de resultados en la prueba). Fase 2 reconfirmada (KR1–KR8 en verde). Desplegados owner-api y panel (panel.mimbri.com/vender y /compras responden).
- Decisiones: (a) añadí `GET /kitchen/sales` (raciones de hoy por plato) para que el contador de «Vender» sea de verdad «de hoy» y no se pierda al recargar; (b) ventas y compras borradas en cascada si se borra el ingrediente (compras) o el negocio; borrar un plato deja `dish_id` en null y la venta intacta; (c) sin pantalla para el «mínimo» de cada ingrediente (la ruta existe; el plan no pide pantalla); (d) `GET /kitchen/sales` se escribió junto con su prueba sin ver antes el fallo.
- NO hecho: revisión final con agente aparte (revisión propia solamente); confirmación en pantalla de Arin.

## 2026-12-13 — Fase 2 «mini horeca»: Reservas (subida)

- Tabla `kitchen_reservations` + `save_kitchen_reservation` / `set_kitchen_reservation_status` (solo service_role); panel nace «confirmada», web «pendiente». Rutas `GET|POST /kitchen/reservations`, `PUT …/:id`, `PUT …/:id/status`. Pantalla `/reservas` (día ‹ ›, Nueva reserva, chip de estado con Llegó/Confirmar/Cancelar, teléfono con `tel:`) y entrada en «Mi cocina».
- Verificado: `pnpm test` (3063 verdes), typecheck, lint, prettier, knip, check:migrations; prueba SQL KR1–KR8 en verde sobre la base real; prueba de conexión en vitest (crear → «Llegó» → el día la devuelve con ese estado).
- Decisiones: el panel no calcula «hoy»: pide el día sin `?day` y el servidor lo da en la zona del negocio. La prueba SQL no se vio fallar antes (sin base local); se corrió una vez aplicada la migración. El desplegado del panel necesita `PUBLIC_*` (se toman de `.env.local`); `pnpm deploy` choca con el comando de pnpm: usar `pnpm run deploy`.
- NO hecho: revisión final con agente aparte (revisión propia solamente).

## 2026-12-13 — Fase 1 subida

- Aplicada `20261214120000_kitchen_verdict.sql`; test SQL KV1–KV4 en verde. owner-api desplegado (https://owner-api.ariin-romeror.workers.dev) y panel desplegado con `deploy:pages` (variables públicas tomadas de `.env.local`). Falta solo la confirmación en pantalla de Arin.

## 2026-12-13 — Fase 1 «mini horeca»: semáforo y simplificar (sin desplegar)

- Rama `mini-horeca-fase-1`, 5 commits. Core: `kitchen-verdict` (reparto, semáforo, precio sugerido, D1–D3). API: tabla `kitchen_settings`, `GET|PUT /kitchen/settings`, `GET /kitchen/verdicts`. Panel: Platos con 🟢🟡🔴 y tarjeta de «platos al mes»; ingredientes plegados; Gastos con 5 botones de tipo, total grande y «Esto reparte X en cada plato».
- Verificado: `pnpm test` (3035 verdes), typecheck, lint, knip, check:migrations y prettier en verde. Prueba de conexión en vitest (gasto grande → rojo con precio sugerido; borrarlo → verde; día 1 usa el mes anterior).
- Decisión: precio 0 y coste 0 = amarillo «Ponle precio» (el 20 % de 0 daba verde). Los nombres `getKitchenSettings/saveKitchenSettings` evitan chocar con `settings.ts` ya existente.
- NO hecho: migración sin aplicar, `kitchen_verdict.sql` sin correr (no hay base local; Docker sin permiso), sin desplegar, sin revisión externa (revisión propia). El árbol traía trabajo sin commitear de pasos anteriores (Mi Cocina, etc.); no se tocó.

## 2026-12-13 — Plan «mini horeca»

- Plan único con las 6 fases: `docs/superpowers/plans/2026-12-13-mini-horeca.md`. Cada fase dice qué conexión cumple y termina con su prueba de conexión.
- Decisiones fijadas (D1–D9): semáforo rojo = pierde dinero, amarillo = deja menos del 20 % del precio, verde = 20 % o más; precio sugerido = el que deja un 30 %, redondeado hacia arriba a 0,50. Reparto = gastos del mes (o del anterior si el mes va vacío) ÷ platos al mes (ventas reales del mes anterior o la estimación del dueño). Precio del ingrediente = el de la última compra. Ingredientes sin compras nunca dejan un plato «agotado».
- Carta web: cada plato se copia solo a `catalog_items` (`sku plato-<id>`), el mismo camino que boutique; el precio cambia en vivo y crear/borrar un plato publica solo. Los pedidos web descuentan ingredientes al confirmarse (`confirm_order`).
- «Gané» se calcula en una sola función SQL que usan Hoy, Resumen y el CRM.
- Sin código y sin commit.

## 2026-12-13 — Brainstorming «mini horeca»

- Decidido con Arin: todo el restaurante en el panel del dueño; el CRM solo gana una ficha de solo lectura (A+). Orden por fases (A): 1 simplificar+semáforo, 2 reservas, 3 inventario+compras+Vender, 4 Hoy+resumen, 5 web conectada (carta desde Platos, agotado, domicilio), 6 ficha CRM.
- Reglas de Arin: gráfico y fácil; vender un plato descuenta ingredientes (un toque por plato); **todo conectado, cada dato se escribe una sola vez** (sección «Regla de conexión» del diseño).
- Se leyó `../horecaso` solo para sacar ideas (reservas con estado, inventario por lotes, gastos fijos); su caja, mesas, turnos y Verifactu quedan fuera.
- Diseño: `docs/superpowers/specs/2026-12-13-mini-horeca-design.md`. Sin código y sin commit.

## 2026-12-13 — CRM aprobado

- Arin confirmó que el CRM funciona. Cerrado el arreglo del CRM (parte 3d). Sin cambios de código en este paso.

## 2026-12-13 — Arreglo del CRM (parte 3d)

- Cloudflare confirma: la rama de producción de `crm-agencia-2109` (y de `panel-negocios`) es `phase/3-sheets-catalog`. Variables `AGENCY_API_ORIGIN` y `CF_ACCESS_*` presentes.
- Con permiso de Arin, desplegado el CRM actual (build con `PUBLIC_AGENCY_API_URL` vacío) como producción: `b2ab6cac`, estado «success».
- Scripts `deploy:pages` del CRM y del panel: proyecto/rama correctos y paso nuevo `ops/fix-dist-headers.mjs` (pone la dirección real de Supabase y del owner-api en `dist/_headers`). `ops/deploy-scripts.test.mjs` espera la rama nueva (la tienda web sigue en `main`). `wrangler.toml` del CRM actualizado.
- Comprobado: `/api/tenants` sin sesión redirige al login de Access (correcto). **Falta que Arin entre en el navegador** y confirme que ya no sale «access_not_configured» y que lista los negocios.

## 2026-12-13 — Puesta en marcha (parte 3c: panel y CRM)

- El panel del dueño estaba en una versión vieja porque la rama de producción del proyecto Pages es `phase/3-sheets-catalog` (no `main`). Redesplegado ahí (panel-negocios, f5a29ab8): ya trae «Mi cocina». Hace falta que Arin lo confirme en pantalla.
- Se creó el usuario arem.ecu@gmail.com como dueño de «Negocio prueba A» (restaurante) para recibir los códigos ahí.
- Creado `URLS.md` con todas las direcciones.
- CRM (`crm-agencia-2109.pages.dev`): carga pero da «access_not_configured». La API `agency-api` responde bien con el token de servicio; el fallo está en el CRM desplegado (versión vieja). Pendiente (prompt de arriba).
- `OWNER_PANEL_ORIGINS` de owner-api no incluye `https://main.panel-negocios.pages.dev`; no hace falta si se usa la dirección de producción.

## 2026-12-13 — Puesta en marcha (parte 3: despliegue y prueba)

- Token de Cloudflare: ahora sirve (Workers, R2 y Pages responden bien).
- Desplegado `owner-api` (versión 21ac84a0, ya tenía todos sus secretos) y el panel (`panel-negocios`, https://main.panel-negocios.pages.dev) con las 3 variables públicas tomadas de `.env.local` (URL y clave anon de Supabase, y la dirección del owner-api).
- No había negocio restaurante: con permiso de Arin, «Negocio prueba A» pasó a `template_id=restaurante` (branding).
- Prueba por API con el usuario de prueba A: `/me` da vertical «restaurante»; creados ingrediente, plato (con ese ingrediente) y gasto de gas; el resumen del mes suma 2000. Usuario de prueba B (sin rubro): `/me` da vertical null. La API no bloquea `/kitchen` por rubro (solo devuelve vacío); lo que lo esconde es el menú del panel.
- **No probado en navegador** (menú visual). Quedan datos de prueba en prueba A.
- Sin commit.

## 2026-12-13 — Puesta en marcha (parte 2: token)

- Token nuevo en `.env.local`: `/user/tokens/verify` dice válido y activo; lista Pages bien. Pero `wrangler deploy` da «No access to the specified service» (Workers) y la API de R2 da «Authentication error». `wrangler whoami` falla porque el token no tiene permiso de usuario (normal), no es el problema.
- Conclusión: al token le faltan Workers Scripts Edit y Workers R2 Storage Edit (owner-api usa el bucket `mimbri-media`). Nada desplegado.
- Aviso: el `[vars]` de `wrangler.toml` tiene `GITHUB_REPO = "acme/tiendas"` (valor de ejemplo); revisar antes de usar «Publicar cambios».

## 2026-12-13 — Puesta en marcha (parte 1: migraciones)

- `.env.local` creado copiando el de `../archivo/agency-automation-core` (versión anterior de este proyecto). Ignorado por git.
- Consulta de solo lectura: faltaban exactamente las 2 migraciones de «Mi Cocina». Aplicadas con `ops/apply-migrations.mjs`: `20261213120000_mi_cocina.sql` y `20261213130000_owner_memberships_vertical.sql` (las demás, ya aplicadas).
- Despliegue **no hecho**: `wrangler` da «No access to the specified service» y `whoami` falla; el token de Cloudflare del respaldo no sirve. El panel además necesita `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_PUBLISHABLE_KEY` y `PUBLIC_OWNER_API_URL` (no están en `.env.local`).
- Sin probar en navegador. Sin commit.

## 2026-12-13 — Paso 5: rubro «Restaurante» y menú por rubro

- Plan corto (hecho en la ventana, sin archivo aparte): rubro nuevo + rubro en `/me` + menú escondido por rubro.
- Rubro `restaurante` (nicho comida): `packages/templates/manifest.json`, `restaurante.json` (tienda demo) y `apps/agency-api/src/verticals.ts`.
- El rubro de un negocio es `branding.template_id`. Migración nueva `20261213130000_owner_memberships_vertical.sql`: `owner_memberships` devuelve también `template_id`. Prueba SQL `supabase/tests/owner_memberships_vertical.sql`.
- owner-api: `OwnerContext.verticalId` y `GET /me` devuelve `tenant.vertical` (o null).
- Panel: grupo nuevo «Mi cocina» (Platos, Gastos) en `nav-items.ts`; `NavMenu.astro` lo pinta escondido y `initShell` lo muestra solo si `me.tenant.vertical === "restaurante"`. Los demás rubros no cambian.
- Verificado: `pnpm test` 3013 OK; typecheck, lint, knip y formato OK; pruebas SQL en Postgres vacío (Docker) 333 OK. **No** se probó en navegador ni con datos reales.
- Decisión mía: si un negocio ya existe, hay que poner su `template_id` en «restaurante» para que vea el menú.
- **Pendiente:** aplicar las 2 migraciones en el Supabase real, desplegar owner-api y owner-panel, probar con datos reales. Sin commit hecho.

## 2026-12-13 — Paso 4: pantalla «Gastos» (owner-panel)

- Plan: `docs/superpowers/plans/2026-12-13-mi-cocina-paso4-gastos.md`.
- Ruta nueva `/gastos` (sin entrada en el menú; eso es el paso 5). Flechas para cambiar de mes (por defecto el actual), arriba el total por tipo (luz, agua, gas, nóminas, otros) y el total del mes, lista de gastos y ventanita para añadir, editar y borrar (tipo, importe, fecha, nota opcional). Coma o punto decimal.
- Si la fecha no es del mes elegido, avisa y no guarda. Al cambiar de mes rápido, se ignora la respuesta vieja.
- `lib/api.ts`: textos en español de `expense_not_found` e `invalid_month`.
- Archivos nuevos: `pages/gastos.astro`, `lib/gastos-app.ts`, `gastos-calc.ts`, `gastos-data.ts`, `gastos-view.ts` y pruebas `gastos-calc.test.ts`, `gastos-view.test.ts`. Cambios pequeños: `nav-items.ts` (tipo `NavKey`), `markup-contract.test.ts` (+gastos), `api.test.ts`.
- Verificado: `pnpm test` 3008 OK; typecheck, lint, knip y formato OK. **No** se probó en navegador ni con datos reales (migración y owner-api siguen sin aplicar/desplegar).
- Decisión mía: el «mes actual» sale de la fecha del ordenador, no de la zona horaria del negocio.
- Sin tocar owner-api ni verticals. Sin commit hecho.

## 2026-12-13 — Paso 3: pantalla «Platos» (owner-panel)

- Plan: `docs/superpowers/plans/2026-12-13-mi-cocina-paso3-platos.md`.
- Ruta nueva `/platos` (sin entrada en el menú; eso es el paso 5). Dos listas: ingredientes (nombre, kg/l/ud, precio) y platos; cada una con crear/editar/borrar en una ventanita. El plato lleva líneas ingrediente + cantidad (se puede escribir en g/ml y se guarda en kg/l) y muestra al instante «Cuesta / Vendes a / Ganas» (ganancia negativa con signo menos). Coma o punto decimal.
- `lib/api.ts`: textos en español de `name_in_use`, `ingredient_not_found`, `dish_not_found`, `invalid_kitchen`; `OwnerApiError` ahora guarda `serverMessage` (el «message» del servidor) y la pantalla lo muestra en `ingredient_in_use`.
- Archivos nuevos: `pages/platos.astro`, `lib/platos-app.ts` (pantalla), `platos-calc.ts` (cálculo), `platos-data.ts` (llamadas), `platos-view.ts` (textos) y pruebas `platos-calc.test.ts`, `platos-view.test.ts`. Cambios pequeños: `nav-items.ts` (solo el tipo `NavKey`), `markup-contract.test.ts` (+platos), `api.test.ts`.
- Verificado: `pnpm test` 2999 OK; typecheck, lint, knip y formato OK. **No** se probó en un navegador ni contra datos reales (migración y owner-api siguen sin aplicar/desplegar).
- Sin tocar owner-api ni verticals. Sin commit hecho.

## 2026-12-13 — Paso 2: API del panel (owner-api)

- Plan: `docs/superpowers/plans/2026-12-13-mi-cocina-paso2-api.md`.
- Rutas nuevas (todas con el negocio de la sesión; en solo lectura las escrituras dan 403):
  - `GET/POST /kitchen/ingredients`, `PUT/DELETE /kitchen/ingredients/:id`
  - `GET/POST /kitchen/dishes`, `PUT/DELETE /kitchen/dishes/:id` (el plato viaja con sus líneas `items: [{ingredientId, quantity}]`; editar reemplaza todas las líneas)
  - `GET/POST /kitchen/expenses?month=AAAA-MM`, `PUT/DELETE /kitchen/expenses/:id`
  - `GET /kitchen/expenses/summary?month=AAAA-MM`: total del mes por tipo y total general. Sin `month`, el mes de hoy según la zona horaria del negocio.
- Borrar un ingrediente en uso da 409 `ingredient_in_use` con `message` en español, p. ej. «No se puede borrar: este ingrediente se usa en Pan y Pizza. Quítalo de esos platos primero.» (los errores ahora pueden llevar `message`).
- Otros errores: `name_in_use` (409), `ingredient_not_found`, `dish_not_found`, `expense_not_found` (404), `invalid_kitchen` con `field` (400), `invalid_month` (400).
- Base de datos: añadí a la migración del paso 1 (aún sin aplicar) dos funciones solo para service_role: `save_kitchen_dish` (plato y líneas de una vez) y `delete_kitchen_ingredient` (dice en qué platos se usa). 5 pruebas SQL nuevas (MC7–MC11).
- Archivos: `apps/owner-api/src/kitchen.ts`, `kitchen-schema.ts`, sus pruebas y `kitchen-routes.test.ts`; cambios pequeños en `index.ts` y `http.ts`.
- Verificado: `pnpm test` 2982 OK; typecheck, lint, knip, formato y migraciones OK; pruebas SQL en Postgres vacío (Docker) 331 OK; prueba real contra PostgREST local (crear, editar, borrar, nombres repetidos, negocio ajeno, total del mes): todo bien.
- **Pendiente:** migración sin aplicar en el Supabase real y owner-api sin desplegar. Sin commit hecho.

## 2026-12-13 — Paso 1: base de datos

- Diseño corto escrito en `docs/superpowers/specs/2026-12-13-mi-cocina-design.md`.
- Migración `supabase/migrations/20261213120000_mi_cocina.sql`: tablas `kitchen_ingredients`, `kitchen_dishes`, `kitchen_dish_items`, `kitchen_expenses`. RLS activa, lectura solo para miembros del negocio, escritura solo service_role. Un plato no puede usar ingredientes de otro negocio.
- Prueba `supabase/tests/mi_cocina.sql` (6 pruebas).
- Verificado: Postgres vacío en Docker con `node ops/run-sql-tests.mjs --bootstrap` → 326 pruebas SQL OK en 40 archivos (incluye rls_guard).
- **Pendiente:** la migración NO está aplicada en el Supabase real (no hay `.env.local` en esta carpeta).
- Decisiones mías: unidades `kg`, `l`, `ud`; dinero en céntimos; nombres únicos por negocio; el coste del plato se calcula, no se guarda.
- Sin commit hecho.

## 2026-12-13 — Puesta en marcha (parte 3b: arreglo del panel)

- El panel decía «No pudimos conectar»: `public/_headers` trae direcciones de ejemplo (Supabase y owner-api) en la política de seguridad y el navegador bloqueaba las llamadas. Solución: tras `astro build`, cambiar esas direcciones en `dist/_headers` por las reales y luego `wrangler pages deploy`. Redesplegado. **Pendiente:** automatizar ese cambio en `deploy:pages` (ahora es a mano).
- Arin no llegaba a `188.114.x` (Cloudflare) desde su internet: se añadió una línea en `/etc/hosts` de su ordenador (`104.18.4.1 panel-negocios.pages.dev main.panel-negocios.pages.dev panel.mimbri.com`). Quitarla si deja de hacer falta.
