# Mejora del panel del dueño (restaurante): velocidad, Ingredientes, Platos y Reservas — diseño

Fecha: 2026-12-13. Parte de la auditoría `2026-12-13-auditoria-panel-dueno.md`. Decidido con Arin en una conversación de brainstorming.

## Por qué

El panel tiene que **ahorrar tiempo** a un dueño de restaurante de unos 60 años que no quiere complicarse. Hoy:

- cada clic tarda 0,8–1,6 s mostrando «Cargando…»;
- para meter un plato hay que crear antes cada ingrediente en otra ventana;
- no hay una vista clara de ingredientes, inventario y qué comprar;
- en Reservas solo se va día a día con flechas y el formulario no tiene fecha.

**Éxito:** cada pantalla sale al instante; el dueño mete un plato escribiendo «cebolla 200 g»; ve en una tabla qué tiene y qué le falta, y sale al mercado con la lista en el móvil (o en PDF/WhatsApp); apunta una reserva para dentro de un mes en 3 toques.

**Regla de Arin:** resolver, no complicar. Cada botón del menú lleva directo a una pantalla, sin submenús ni ir hacia atrás. Palabras sencillas, sin términos técnicos («escandallo», «merma», «par» no aparecen en pantalla).

## Objetivos

1. Velocidad: lo más rápido posible (ver V).
2. Menú plano para restaurantes (ver M).
3. Pantalla nueva **Ingredientes**: tabla tipo Excel que es a la vez lista de ingredientes, inventario y lista de la compra (ver I).
4. **Platos** como tabla, con ingredientes escritos dentro del plato (ver P).
5. **Reservas** con semana, calendario, comida/cena y fecha en el formulario (ver R).

## No objetivos (para más adelante)

Aforo por turno, recordatorio por WhatsApp al cliente, aviso de «este ingrediente subió de precio», facturas por foto, recetas dentro de recetas (salsa base), selector de mes en Gastos/Resumen, validación al salir de la casilla en el resto de formularios. Las tiendas que no son restaurante **no cambian** (salvo la velocidad, que es para todos).

## Anti-objetivos (sería un fracaso aunque funcione)

- Que meter datos cueste más que hoy (más campos obligatorios, más ventanas).
- Que el dueño se pierda: pantallas que llevan a otras pantallas, botones que abren menús.
- Que el panel enseñe datos de otro negocio por la caché del móvil.
- Que un fallo de red haga perder lo marcado en la lista de la compra.

## Enfoques considerados

- **Inventario «Tengo»:** (A) calculado solo con compras − ventas, más «Contar lo que hay» para corregir; (B) escrito a mano. **Elegido A** (Arin): casi no da trabajo; contar arregla las desviaciones (mermas, raciones grandes, ventas sin anotar), que es como lo hacen las apps del sector.
- **Cómo se apunta una compra:** (A) desde la propia lista de la compra, marcando ✔ en el mercado y pulsando «Ya compré»; (B) quitar «Compré» y solo contar. **Elegido A** (Arin), con una casilla «+ Algo más que compré» para lo que no estaba en la lista.
- **Ingrediente nuevo dentro del plato:** (A) se crea ahí, el precio se puede dejar para luego y el plato sale ámbar «Falta el precio de X»; (B) precio obligatorio. **Elegido A** (Arin).
- **Dónde va la tabla de ingredientes:** (A) botón propio «Ingredientes»; (B) encima de los platos. **Elegido A** (Arin).
- **Lista de la compra:** (A) separada por «Dónde lo compro»; (B) una sola lista. **Elegido A** (Arin).
- **Velocidad:** solo arreglos rápidos del panel / + caché en el móvil / + cambios en el servidor. **Elegido todo**, de lo más barato a lo más caro (Arin: «lo más rápido posible»).

## V. Velocidad (para todo el panel)

Medido en la auditoría: salto `/platos`→`/platos/` (~250 ms), página (~150 ms), sesión + `/me` (200–800 ms), y solo después los datos (200–400 ms).

- **V1. Sin salto de dirección:** enlaces del menú y redirecciones internas apuntan a la dirección final (o se cambia el formato de salida de Astro para que `/platos` sirva directo). Llamada del constructor: lo que quite el 301 sin romper direcciones viejas.
- **V2. Datos a la vez que `/me`:** cada pantalla pide sus datos en paralelo con `/me`, no después.
- **V3. Lo último conocido, al instante:** las lecturas (`GET`) de owner-api se guardan en el móvil por negocio. La pantalla se pinta enseguida con lo guardado y se actualiza sola cuando llega lo nuevo (sin parpadeo ni «Cargando…» si hay algo guardado). Se borra al salir de la cuenta y se ignora si el negocio guardado no es el de la sesión.
- **V4. Precarga:** Astro precarga la página siguiente al pasar el dedo/ratón o al verse el enlace del menú.
- **V5. Páginas guardadas en el móvil:** el service worker (hoy solo avisos) guarda las páginas y archivos del panel para abrirlas sin esperar a la red. **Nunca** guarda respuestas de owner-api ni de Supabase. Una versión nueva del panel debe llegar sola (sin quedarse pegado en una vieja).
- **V6. Servidor:** owner-api con Smart Placement (cerca de la base, que está en Irlanda) y comprobar la sesión sin ir a Supabase cuando se pueda (claves públicas del proyecto); juntar «quién eres» y «qué negocio» si sigue haciendo falta ir. Llamada del constructor según cómo firme Supabase los tokens del proyecto.
- **V7. Guardar sin recargar todo:** tras guardar se actualiza solo la fila cambiada (aplica a Ingredientes, Platos y Reservas).
- **Meta:** visita repetida = pantalla visible en < 100 ms con lo guardado; datos frescos en < 500 ms; primera visita en frío < 1 s. Medir antes y después con el mismo método de la auditoría y anotarlo en la bitácora.

## M. Menú del restaurante

Lista plana, cada botón a una pantalla:

```
Hoy · Vender · Reservas · Platos · Ingredientes · Gastos · Resumen · Pedidos · Mi tienda · Ajustes
```

- Para restaurante se esconden Inicio (su inicio es Hoy), Catálogo, Ventas, Publicar y Compras. Los platos ya pasan solos a la web.
- `/compras` lleva a `/ingredientes` (direcciones guardadas siguen sirviendo).
- Si algún cambio de «Mi tienda» necesita «Publicar» para llegar a la web, el botón de publicar se pone dentro de «Mi tienda» (comprobarlo).
- Las tiendas que no son restaurante ven el menú de siempre.

## I. Ingredientes (pantalla nueva, sustituye a «Compras»)

### Datos nuevos de cada ingrediente

- **Aprovecho (%)**: de 1 a 100, empieza en 100. Ejemplo: compro 1 kg de cebolla a 5 $, aprovecho 700 g → 70 %.
- **Precio real** = precio ÷ (aprovecho/100). Cebolla: 5 ÷ 0,7 = 7,14 $/kg. No se guarda; se calcula.
- **Dónde lo compro**: texto corto opcional (mercado, Makro, carnicería…). Al escribir se sugieren los sitios ya usados.
- **Precio** puede quedar **vacío** («falta precio»).
- Ya existían: nombre, se compra por (kg/l/ud), precio, mínimo (`min_quantity`, sin pantalla hasta ahora).

### Reglas de cálculo (en todos los sitios donde hoy se usa cantidad × precio)

- En el plato se escribe lo que **va al plato** (neto). Ej.: «cebolla 200 g».
- **Coste** de esa línea = neto × precio real = 0,2 × 7,14 = 1,43 $.
- **Lo que se gasta del inventario al vender** = neto ÷ aprovecho = 0,2 ÷ 0,7 ≈ 0,286 kg (con cáscara), porque el inventario cuenta lo comprado.
- Esto afecta a: cálculo del coste en el panel (`platos-calc`), veredictos (owner-api `ingredientsCost` y core `kitchen-verdict`), `sell_kitchen_dish` (coste guardado y lotes gastados), «agotado» de la web (`kitchen_web`: comparar con la cantidad bruta), y avisos de Hoy («No alcanza X»). Ventas ya hechas no se recalculan.
- **Falta precio:** un plato con algún ingrediente sin precio sale en **ámbar** con «Falta el precio de X» (antes que cualquier otro veredicto); su coste cuenta ese ingrediente como 0 hasta que tenga precio.

### La tabla

```
[Lista de la compra]  [Contar lo que hay]

Ingrediente  Se compra por  Precio  Aprovecho  Precio real  Tengo   Mínimo  Dónde lo compro  En platos
Cebolla      kg             5,00    70 %       7,14         0,5 kg  2 kg    Mercado          3
Arroz        kg             1,20    100 %      1,20         4 kg    2 kg    Makro            1
Huevos       ud             —       100 %      —            —       —       —                2   ⚠ falta precio
[+ Escribe un ingrediente nuevo]
```

- Cada casilla se cambia tocándola y **se guarda sola al salir de ella**, con un ✓ discreto; si falla, la casilla lo dice y conserva lo escrito.
- «Precio real» y «En platos» no se editan. «Tengo» solo se edita en modo «Contar lo que hay».
- En el móvil: primera columna fija y el resto se desplaza de lado, como en una hoja de cálculo.
- Fila nueva al final: escribir el nombre crea el ingrediente (unidad por defecto kg; se cambia en su casilla).
- Borrar: desde la fila, con «¿Borrar Cebolla?». Si un plato lo usa, se dice cuál (ya existe en el servidor).
- «Tengo» muestra «—» si nunca se ha comprado ni contado (no se lleva).

### Contar lo que hay

- Botón que pone la columna «Tengo» editable para todos. El dueño escribe lo que ve y pulsa «Guardar el conteo».
- Para cada ingrediente cambiado, el inventario pasa a ser exactamente eso. **No cuenta como compra** (no suma en «Compré» del Resumen) **ni cambia el precio**.
- Desde ese momento el ingrediente se lleva (si no se llevaba).

### Lista de la compra

- Entra un ingrediente cuando se lleva y **Tengo ≤ Mínimo** (regla actual `toBuy`).
- Cantidad sugerida = hasta tener el **doble del mínimo** (2 × mínimo − tengo), redondeada hacia arriba a algo razonable (llamada del constructor: p. ej. 0,1 kg / 0,1 l / 1 ud). Se puede cambiar.
- Se ve **separada por «Dónde lo compro»**; lo que no tiene sitio va en «Otros».
- Botones: **«Descargar PDF»** (página imprimible limpia, título con el nombre del negocio y la fecha) y **«Mandar por WhatsApp»** (la lista en texto, por sitios).
- **En el mercado:** cada fila tiene ✔ y, opcional, «Pagué». Lo marcado se guarda en el móvil al momento (no se pierde si se cierra o falla la red).
- **«+ Algo más que compré»:** caja al final; «tomate 2 kg» lo añade marcado. Si no existía, se crea.
- **«Ya compré»:** apunta todo lo marcado de una vez (todo o nada). Para cada uno: sube «Tengo»; si se escribió lo pagado, el precio pasa a ser pagado ÷ cantidad (como hoy). Sin «Pagué», el precio no cambia. Después la lista se vacía de lo comprado.

## P. Platos

### La tabla

```
3 platos dejan poca ganancia                         [Nuevo plato]

Plato              Cuesta   Vendo a   Gano    %
🔴 Hamburguesa     2,31     3,30      0,99    30 %
🟡 Flan            —        2,50      —       —     Falta el precio de Huevos
🟢 Tortilla        1,10     6,00      4,90    82 %
```

- Peores arriba (rojo, ámbar, verde; dentro, menor % primero). Se puede ordenar por columna.
- En el móvil solo Plato · Gano · % (con el color); tocar abre el plato.
- La tarjeta «¿Cuántos platos vendes al mes?» sigue igual.
- Los veredictos y precios sugeridos de hoy se mantienen.

### Dentro del plato (la ventana sigue, más simple)

- Nombre, precio de venta, «Se ve en la web».
- Ingredientes: cada línea = **una caja que busca mientras escribes** + **cantidad**. La unidad sale sola del ingrediente (kg → g, l → ml, ud → ud; se acepta «200 g», «0,2 kg», «2»).
- Si lo escrito no existe: «Crear "cebolla"» → mini-fila en la misma línea con «Se compra por» (deducido de la unidad escrita: g/kg → kg, ml/l → l, ud → ud) y «Precio (opcional)». Se crea al guardar el plato.
- Cuesta · Vendes a · Ganas se actualizan al escribir.
- Borrar: «¿Borrar Arroz con leche?».
- Al guardar se actualiza solo esa fila de la tabla.

## R. Reservas

```
[Hoy]       ‹ Diciembre 2026 ›          ← tocar el mes abre el calendario
 L13  M14  X15  J16  V17  S18  D19
  8    —   12    4   20   26    6       ← personas de cada día
Sábado 18 · 5 reservas · 26 personas
COMIDA · 10 personas
  14:00  Ana López · 4      [Confirmada]
CENA · 16 personas
  21:00  Pedro Ruiz · 6     [Pendiente]
[ + Nueva reserva ]
```

- Arriba la **semana** (lunes a domingo) con personas por día; tocar un día lo abre. Flechas ‹ › cambian de semana. Botón «Hoy».
- **Calendario del mes** (al tocar el mes): cada día con su número de personas; tocar un día lo abre.
- Lista del día separada en **Comida** (antes de las 17:00) y **Cena** (desde las 17:00), cada una con su total de personas. Las canceladas no suman y van al final, atenuadas.
- Formulario: campo **Día** con «Hoy», «Mañana», «Elegir día» (empieza en el día que se está viendo); hora, personas, nombre, teléfono, nota.
- **Cliente que repite:** al escribir el teléfono, si ya reservó antes, el nombre se rellena solo (se puede cambiar).
- Se mantiene: chip de estado con Llegó / Confirmar / Cancelar, teléfono con `tel:`.
- El «hoy» lo sigue dando el servidor (zona del negocio).

## Lo que cambia por pieza (guía para el constructor)

- **Base de datos (una migración nueva):** en `kitchen_ingredients`: `yield_pct` (1–100, defecto 100), `buy_at` (texto ≤ 40, opcional), `price_minor` admite null. Función de conteo (fija el inventario sin contar como compra). Compra con precio pagado opcional y compra de varios a la vez (todo o nada). `sell_kitchen_dish` y el «agotado» de la web con cantidad bruta y precio real. Las funciones que lean `price_minor` deben tolerar null. Lectura de días con reservas (rango) y del último nombre por teléfono. Prueba SQL nueva.
- **core:** coste con aprovecho; veredicto «falta precio» (ámbar, primero).
- **owner-api:** ingredientes con los campos nuevos; conteo; compra por lotes; reservas por rango (`día → reservas, personas`) y búsqueda por teléfono; V6.
- **Panel:** V1–V5, V7, menú, `/ingredientes` (tabla, contar, lista, PDF, WhatsApp, «Ya compré»), `/compras` → `/ingredientes`, Platos (tabla y plato), Reservas.

## Restricciones

- Todo pasa por owner-api con la sesión del dueño; las funciones SQL solo para service_role, como las de Mi Cocina.
- Nada de secretos en el repo ni en el chat. Aplicar migraciones y desplegar **solo con permiso de Arin** (ver incidente de la Fase 5 en la bitácora).
- Cada pieza con su prueba vista fallar antes; `pnpm test`, typecheck, lint, knip, prettier y check:migrations en verde.
- Vista a 375 px sin desbordar la página (la tabla de Ingredientes se desplaza dentro de su caja).
- Tiendas que no son restaurante: sin cambios visibles salvo la velocidad.

## Llamadas mías (Claude), para que Arin las revise

- Comida hasta las 17:00, cena desde las 17:00.
- Cantidad sugerida de compra: hasta el doble del mínimo.
- Contar no es una compra y no cambia el precio.
- El PDF es una página imprimible («Guardar como PDF» del móvil); si en el móvil resulta confuso, se cambia por un PDF generado directamente.
- Ingrediente creado desde la fila nueva empieza en kg.
- Ventas antiguas no se recalculan con el aprovecho.

## Lo que queda al constructor

Nombres de rutas, columnas y funciones; cómo se guarda la caché del móvil; formato de salida de Astro (V1); detalle de V6 según los tokens del proyecto; redondeo exacto de la cantidad sugerida; diseño visual dentro de `DESIGN.md` del panel.
