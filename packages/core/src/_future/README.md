# `_future` — fase futura

Código que **no se usa en producción** ni se exporta desde `packages/core/src/index.ts`: espera a su
fase (intención con Groq, fase 5E). Se mantiene compilado y con sus pruebas para no perderlo, pero
nada del producto actual depende de él. No lo importes desde `apps/*` hasta que esa fase se active.
