# `@local-saas-engine/wa-gateway`

> **Fase futura.** Hoy es un stub que responde 501 y no se despliega. Se mantiene en el
> monorepo para la Fase 5A (WhatsApp Cloud API); no forma parte del producto actual.

## Qué es

Cloudflare Worker que recibe el webhook de WhatsApp Cloud API, valida la firma
y enruta por `phone_number_id`. Depende de `@local-saas-engine/core`. La
implementación llega en la Fase 5A; ahora es un stub de workspace.

## Cómo ejecutar

Sin comando todavía (fase 5A).

## Cómo probar

Desde la raíz del monorepo:

```bash
pnpm --filter @local-saas-engine/wa-gateway typecheck
```

Sin comando de test todavía (fase 5A). Este paquete no define script `test`.

## Qué no hace

No procesa lógica pesada de pedidos (eso va a n8n). No usa la service role de
Supabase en el cliente. No envía mensajes proactivos sin plantilla, consentimiento
y control de coste. No decide precios con IA.
