# Auditoría del panel del dueño (restaurante) — 2026-12-13

Pedido de Arin: el panel tiene que ahorrar tiempo. Hay que pensar en una persona de 60 años que no quiere complicarse. Este panel es para gestionar el restaurante, no para vender. Se revisó el código de Platos, Reservas, Compras y Gastos, y se midió la velocidad real con el usuario de prueba `prueba-a`. No hubo capturas de pantalla, así que lo visual queda sin comprobar.

## 1. Platos (lo más importante: de esto depende el coste)

| #   | Problema                                                                                                                        | Qué sufre el dueño                                                                         | Propuesta                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1  | Para meter un plato, cada ingrediente tiene que existir antes, en otra ventana (`pl-ing-dialog`).                               | Arroz con leche = salir del plato, crear «arroz», «leche» y «azúcar» uno por uno y volver. | Dentro del plato se escribe «arroz 200 g». Si el ingrediente no existe, se crea ahí mismo y solo se pide su precio.                                                                                          |
| P2  | Cada línea tiene 4 controles: una lista con todos los ingredientes, la cantidad, una lista de unidades y «Quitar».              | Mucho clic. La lista crece con cada ingrediente nuevo.                                     | Una sola caja que busca mientras escribes, más la cantidad. La unidad sale sola (g/ml/ud).                                                                                                                   |
| P3  | Los ingredientes están escondidos en «Mis ingredientes», un apartado plegado. Para cambiar un precio hay que abrir una ventana. | No ve todo de un vistazo. Cambiar 10 precios = 10 ventanas.                                | Una tabla con todo a la vista: Ingrediente · Se compra por · Precio · En cuántos platos. El precio se cambia en la misma casilla.                                                                            |
| P4  | La lista de platos solo muestra un texto con el veredicto. No hay columnas de números.                                          | No compara platos ni ve qué plato deja poco.                                               | Tabla de platos: Plato · Cuesta · Vendo a · Gano · % ganancia, con color (verde, ámbar, rojo). Ordenable, con los peores arriba. Arriba del todo, un resumen grande del tipo «3 platos dejan poca ganancia». |
| P5  | Después de cada guardado se vuelve a cargar toda la pantalla.                                                                   | Unos 0,5 s de espera en cada cambio.                                                       | Actualizar solo la fila cambiada.                                                                                                                                                                            |
| P6  | Al borrar, la pregunta no dice qué se borra («¿Borrar este plato?»).                                                            | Puede borrar el plato equivocado.                                                          | «¿Borrar Arroz con leche?».                                                                                                                                                                                  |

## 2. Reservas

| #   | Problema                                                                                                                                                                                    | Propuesta                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Solo hay flechas de un día en un día. La reserva nueva se guarda en el día que estás mirando, y el formulario no tiene campo de fecha. Hoy 20 → reserva para dentro de 30 días = 30 toques. | Un calendario del mes, con los días que tienen reservas marcados, y un botón «Hoy». En el formulario, la fecha con selector y atajos «Hoy», «Mañana», «Elegir día». |
| R2  | No se ve la semana ni cuántas personas vienen cada día.                                                                                                                                     | En el calendario, el número de reservas y de personas de cada día.                                                                                                  |

## 3. Resto del panel

- Gastos y Resumen: solo se cambia de mes con flechas. Mejor un selector de mes, con flechas como extra.
- Los errores de los formularios solo salen al pulsar Guardar. Mejor avisar al salir de la casilla.
- El menú tiene 13 entradas. Para un restaurante conviene agrupar o esconder lo que no usa: Catálogo, Pedidos y Publicar son de tienda.
- Hay botones con nombre de cosa en vez de acción («Nuevo plato», «Compré»). Es un detalle menor.

## 4. Por qué va lento (medido)

| Paso al abrir una pantalla                                                                 | Tiempo medido                                    |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| El menú lleva a `/platos`, el servidor reenvía a `/platos/` (un salto de más en cada clic) | ~250 ms                                          |
| La página en sí                                                                            | ~150 ms                                          |
| Se comprueba la sesión y luego se pide `/me`                                               | 200 ms (hasta 800 ms en frío)                    |
| Solo **después** de `/me` se piden los datos (ingredientes, platos, veredictos)            | 200–400 ms                                       |
| **Total por clic**                                                                         | **≈ 0,8–1,6 s, mostrando «Cargando…» en blanco** |

Causas y arreglos (de más fácil a más trabajo):

1. Enlaces del menú con `/` al final, para quitar el reenvío (−250 ms por clic).
2. Pedir los datos **a la vez** que `/me`, no después (−200 ms).
3. Guardar `/me` y los últimos datos en el móvil. Así la pantalla sale **al instante** con lo último conocido y se actualiza sola.
4. owner-api: cuando su memoria está vacía, pregunta a Supabase dos veces seguidas («quién eres» y «qué negocio»). El Worker corre en Madrid y la base está en Irlanda. Se puede activar Smart Placement y comprobar el token sin llamar a Supabase.
5. Cargar la página siguiente al pasar el dedo o el ratón por el menú (prefetch de Astro).

## 5. Puertas del ux-audit (resumen)

- Ventana donde bastaba editar en la misma casilla: **falla** (precio de ingrediente, P3).
- Borrar sin decir qué se borra: **falla** (P6).
- Validación al salir de la casilla: **falla** (solo al guardar).
- Texto que no culpa al usuario: pasa. Textos que empiezan por verbo: casi siempre.
- Sin comprobar (no hubo navegador con sesión): vista a 375 px, aspecto visual, animaciones, foco del teclado.
- No hay `.ux-profile.md`: se usaron los valores por defecto.
