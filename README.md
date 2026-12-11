<a href="https://boutique-aurora.mimbri.com"><img src="docs/img/portada.png" alt="Local Agency, tiendas online para pequeños negocios, con su panel y los pedidos por WhatsApp" width="100%"></a>

<p align="center">
  <a href="https://boutique-aurora.mimbri.com"><b>Ver una tienda</b></a> ·
  <a href="https://mimbri.com">mimbri.com</a> ·
  <a href="supabase/migrations">Base de datos</a> ·
  <a href="supabase/tests">Pruebas de seguridad</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-estricto-3178C6?logo=typescript&logoColor=white" alt="TypeScript estricto">
  <img src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers">
  <img src="https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?logo=supabase&logoColor=white" alt="Supabase">
  <img src="https://img.shields.io/badge/Astro-BC52EE?logo=astro&logoColor=white" alt="Astro">
  <img src="https://img.shields.io/badge/pruebas-2.947-2e7d32" alt="2.947 pruebas">
</p>

## Vender por Instagram sin perder pedidos

Muchas tiendas pequeñas venden por mensajes: la clienta pregunta el precio, la talla y si queda. Local Agency les da una tienda de verdad. La clienta elige, pide y el negocio lo confirma por WhatsApp.

El dueño cambia fotos y precios desde su móvil. No toca código.

<img src="docs/img/recorrido.gif" alt="Recorrido por una tienda de ejemplo: portada, catálogo, vestidos y ficha de un producto" width="100%">

Boutique Aurora es una tienda de muestra. [Ábrela desde el móvil](https://boutique-aurora.mimbri.com).

## Tres piezas, una plataforma

```mermaid
flowchart LR
    C[Clienta] --> T[Tienda<br>Astro]
    T --> W[Pedidos<br>Worker]
    W --> DB[(Supabase<br>PostgreSQL)]
    W -.->|aviso al móvil| P[Panel del dueño]
    P <--> O[API del panel<br>Worker]
    O <--> DB
    CRM[CRM de la agencia] <--> A[API del CRM<br>Worker]
    A <--> DB
    O <--> R[(Fotos<br>en R2)]
```

|               | Para quién | Qué hace                                    |
| ------------- | ---------- | ------------------------------------------- |
| **La tienda** | La clienta | Catálogo, tallas, colores, carrito y pedido |
| **El panel**  | El dueño   | Productos, fotos, pedidos y ventas          |
| **El CRM**    | La agencia | Crear tiendas nuevas, cobrar y publicar     |

El panel del dueño es una **PWA**: se instala en el móvil como una app y avisa de cada pedido nuevo.

## Así se ve

| Elegir talla y color                                                | Crear una tienda y ver cómo queda                           |
| ------------------------------------------------------------------- | ----------------------------------------------------------- |
| ![Ficha de un producto con tallas y colores](docs/img/producto.png) | ![CRM con la vista previa de una tienda](docs/img/alta.png) |

## Lo difícil, por dentro

- **Ningún negocio ve los datos de otro.** La propia base de datos lo impide (RLS). [Hay pruebas que intentan colarse](supabase/tests/rls_isolation.sql).
- **El precio lo pone el servidor.** Si alguien lo cambia en su navegador, el total se calcula otra vez con los precios reales.
- **Primero se guarda, después se avisa.** Un fallo en el aviso no pierde el pedido.
- **Una sola base para todas las tiendas.** Abrir un negocio nuevo no necesita otro servidor.
- **Claves fuera del navegador.** Las del servidor viven solo en los Workers, y las fotos suben con un permiso firmado.

|                                     |                                |
| ----------------------------------- | ------------------------------ |
| **2.947** pruebas automáticas       | **39** archivos de pruebas SQL |
| **65** migraciones de base de datos | **7** aplicaciones             |

<details>
<summary><b>Cómo está ordenado</b></summary>

| Carpeta                                    | Qué hay                                          |
| ------------------------------------------ | ------------------------------------------------ |
| `apps/web`                                 | La tienda                                        |
| `apps/order-worker`                        | Recibe los pedidos                               |
| `apps/owner-panel`, `apps/owner-api`       | El panel del dueño y su API                      |
| `apps/agency-dashboard`, `apps/agency-api` | El CRM y su API                                  |
| `apps/wa-gateway`                          | WhatsApp directo: hueco preparado, aún sin hacer |
| `packages/core`                            | Reglas comunes: pedidos, precios, tallas         |
| `packages/templates`                       | Plantillas y temas de las tiendas                |
| `supabase`                                 | Migraciones y pruebas de la base de datos        |

</details>

<details>
<summary><b>Pasar las pruebas en tu ordenador</b></summary>

Necesitas Node 22.13 o más nuevo y pnpm 10.

```bash
pnpm install
pnpm typecheck
pnpm test
```

</details>

## Cómo está hoy

- **Funciona en internet**, con una tienda de muestra.
- **Todavía no tiene clientes de pago.** Es lo siguiente.
- Esta es una copia pública del código. Las direcciones y los nombres internos están cambiados por otros de ejemplo, y no incluye la publicación automática.

---

Hecho por **Arin Romero**, aprendiendo por su cuenta y con IA como herramienta · [GitHub](https://github.com/ariinromeror) · [Todos los derechos reservados](LICENSE)
