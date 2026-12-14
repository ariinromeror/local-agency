# Mini horeca (rubro Restaurante completo) — diseño

Fecha: 2026-12-13. Sustituye las «No metas» de `2026-12-13-mi-cocina-design.md` (inventario, reservas y carta para clientes ahora SÍ entran). Lo ya hecho de Mi Cocina (ingredientes, platos, gastos) se conserva y se simplifica.

Estado: **pendiente de aprobación de Arin**.

## Para qué

El dueño de un restaurante (persona NO técnica) lleva su negocio en un solo panel: qué vende, cuánto gasta, cuánto gana y qué debe comprar. Es su **panel de negocio**, mes a mes. Si hay un gasto extra, lo anota y todo se recalcula solo.

**Regla de oro:** pocos toques, sin tecnicismos, gráfico. Cada pantalla se entiende en 10 segundos. Lo difícil (repartir gastos, descontar inventario, recalcular precios, mantener la web al día) lo hace el sistema.

## Metas

- Semáforo por plato (verde/amarillo/rojo) con precio sugerido, repartiendo gastos fijos.
- Reservas en lista simple.
- Inventario y compras; vender un plato descuenta sus ingredientes.
- Nóminas como un gasto más.
- Pedidos a domicilio y reservas desde la web.
- Resumen simple: vendí / gané / qué comprar.
- Todo conectado (ver «Regla de conexión»).

## No metas / anti-metas

- Nada de caja fiscal, Verifactu, mesas, camareros, pantalla de cocina, turnos, fichajes, cálculo de sueldos, predicciones, APPCC, lectura de facturas por foto ni proveedores. (Se pueden añadir luego, no ahora.)
- Anti-meta: que una pantalla necesite explicación. Si hace falta explicarla, está mal.
- El CRM de la agencia no recibe pantallas de restaurante.

## Regla de conexión (obligatoria)

**Todo debe estar conectado; el dueño escribe cada dato una sola vez.** Esto es requisito de cada fase, no un extra.

- Plato ↔ carta de la web: la carta sale de los Platos. Cambiar precio o quitar un plato en el panel lo cambia en la web sin tocar nada más. Misma idea que ya funcionaba en boutique (catálogo → web); el constructor debe **revisar ese mecanismo y reutilizarlo**, no inventar otro.
- Compra anotada → inventario → coste del plato → color del semáforo y precio sugerido: se recalculan solos.
- Venta (toque en «Vender», pedido web) → descuenta ingredientes → si un ingrediente se acaba, el plato sale «agotado» en la web.
- Gasto o nómina anotado → cambia el reparto de gastos fijos → cambia el semáforo y el resumen.
- Reserva desde la web → cae en la lista de Reservas del panel.
- Panel del dueño → ficha de solo lectura en el CRM.

Cada fase debe terminar con una prueba que demuestre su conexión (ej. «cambio un precio en el panel y la carta de la web lo refleja»).

## Dónde vive (decidido: A+)

- Todo el restaurante vive en el **panel del dueño** (rubro `restaurante`).
- El **CRM** (agencia) gana una **ficha de solo lectura** por restaurante: vendió, ganó, reservas del mes, última vez que entró. Más un acceso para entrar a ayudar. Sin pantallas de restaurante en el CRM.
- Motivo: el CRM crece hacia el lado de la agencia (cómo le va a cada cliente), sin duplicar trabajo ni llenarse de pantallas por rubro.

## Pantallas (el dueño toca poco)

| Pantalla                 | Qué ve / hace                                                                   |
| ------------------------ | ------------------------------------------------------------------------------- |
| **Hoy**                  | Vendí, gané, reservas de hoy, qué comprar. Máximo 3 avisos.                     |
| **Vender**               | Platos en botones grandes. Un toque = un plato vendido; descuenta ingredientes. |
| **Platos**               | Semáforo 🟢🟡🔴, «ganas X por plato», precio sugerido.                          |
| **Compras e inventario** | «Lo que tengo» y «qué comprar». «Compré» con precio actualiza costes.           |
| **Reservas**             | Lista: nombre, teléfono, día, hora, personas, estado. Sin mesas.                |
| **Gastos**               | Luz, agua, gas, nóminas, otros, por mes.                                        |
| **Resumen del mes**      | Vendí, gané, gasté.                                                             |

Boceto del semáforo:

```
🟢 Paella       Te deja 3,10 por plato   → todo bien
🟡 Ensalada     Te deja 0,40 por plato   → ajustado, sube el precio
🔴 Lasaña       Pierdes 0,80 por plato   → súbelo a 9,50
```

## Reglas de negocio

- **Veredicto:** coste del plato = ingredientes + parte de gastos fijos del mes. Reparto = gastos fijos del mes ÷ platos vendidos al mes.
- **Platos al mes:** el dueño dice UNA vez «¿cuántos platos vendes al mes, más o menos?». Cuando hay ventas reales del mes, el sistema usa esas y deja de preguntar.
- **Umbrales de color y precio sugerido:** el constructor los propone (ej. verde = margen sano, rojo = pierde dinero) y los deja escritos en el plan; llevan prueba.
- **Inventario:** cada compra es un lote; las salidas consumen lo más antiguo primero (idea tomada de HorecaSO). Nunca stock negativo: si falta, se avisa y se deja vender marcando el faltante (decisión mía: no bloquear al dueño en pleno servicio).
- **Vender:** un toque por plato. Pedidos web y a domicilio entran solos por el mismo camino.
- **Nóminas:** un gasto mensual de tipo `nominas`; no se calculan sueldos.
- **Dinero:** céntimos enteros, como el resto del proyecto.
- **Reservas:** sin mesas ni límite de aforo al inicio; estados simples (pendiente, confirmada, llegó, cancelada).

## Enfoques considerados (elegido: A)

- **A. Por valor, de a poco** — cada fase queda usable. Elegido por Arin.
- B. Primero la web conectada — se ve bonito pronto, pero sin costes ni inventario la carta no tiene nada inteligente. Descartado.
- C. Todo de golpe — mucho tiempo sin nada usable, fácil de salir confuso. Descartado.

Cómo se construye (mi decisión): sobre lo que ya hay. Mismo Supabase, tablas `kitchen_*` (más las nuevas), escritura por owner-api, lectura por miembro, panel Astro del dueño, rubro `restaurante`. Sin tecnología nueva.

## Fases (una por ventana)

1. **Simplificar y semáforo:** simplificar Ingredientes, Platos y Gastos; semáforo con precio sugerido; pregunta única «platos al mes».
2. **Reservas** (panel).
3. **Inventario, compras y Vender** (van juntos: vender descuenta).
4. **Hoy y resumen del mes.**
5. **Web conectada:** carta desde Platos, «agotado», pedidos a domicilio y reservas desde la web.
6. **Ficha en el CRM** (solo lectura).

Las conexiones de la sección «Regla de conexión» se cumplen en la fase donde aparece cada pieza; la fase 5 cierra las que tocan la web.

## Ideas tomadas de HorecaSO (`../horecaso`, solo ideas, no código)

Reservas con estado; inventario por lotes con lo más antiguo primero; gastos fijos por mes; recetas con unidades; avisos de bajo stock y «qué comprar». Hecho ya señalado por ese proyecto: allí vender NO descuenta ingredientes; aquí sí es requisito.

## Para después (no ahora)

Avisos por WhatsApp (reserva o pedido nuevo); restaurante nuevo con platos e ingredientes de ejemplo; aforo y mesas en reservas; proveedores; facturas por foto.

## Lo que queda al constructor

- Umbrales exactos del semáforo y fórmula del precio sugerido (con pruebas).
- Revisar cómo boutique sincroniza precios con la web y reutilizarlo.
- Qué pasa con ingredientes/platos ya creados (migración sin perder datos).
- Textos en español sencillo, sin jerga, en cada pantalla.
- Zona horaria para «hoy» y «mes» (hoy se usa la del ordenador).
