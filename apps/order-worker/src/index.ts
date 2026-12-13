import { createHandler, type OrderWorkerEnv } from "./handler.js";
import { logOrderEvent, saveOrder } from "./orders-store.js";
import { createPanelCatalogService } from "./panel-catalog.js";
import { notifyOrderPush } from "./push-notify.js";
import { saveWebReservation } from "./reservation.js";
import {
  countNewOrders,
  listPushTargets,
  recordPushOutcomes,
} from "./push-store.js";
import { createStoreLookup } from "./store-lookup.js";
import { sendPush } from "./web-push.js";

// Un solo servicio para todas las tiendas: la tienda se busca por su web (Origin) y, con ella,
// su negocio y su chat de Telegram. Cachés por isolate.
const stores = createStoreLookup();
const panelCatalog = createPanelCatalogService();

const handle = createHandler({
  findStore: (env, origin) => stores.find(env, origin),
  getPanelCatalog: (env, tenantId) => panelCatalog.get(env, tenantId),
  saveOrder: (env, tenantId, order, totalMinor, lines) =>
    saveOrder(env, tenantId, order, totalMinor, lines),
  logOrderEvent: (env, tenantId, action, detail) =>
    logOrderEvent(env, tenantId, action, detail),
  saveReservation: (env, tenantId, fields) =>
    saveWebReservation(env, tenantId, fields),
  notifyPush: (env, input) =>
    notifyOrderPush(
      {
        listTargets: (e, tenantId) => listPushTargets(e, tenantId),
        countNew: (e, tenantId) => countNewOrders(e, tenantId),
        send: sendPush,
        record: (e, outcomes) => recordPushOutcomes(e, outcomes),
        logEvent: (e, tenantId, action, detail) =>
          logOrderEvent(e, tenantId, action, detail),
      },
      env,
      input,
    ),
});

export default {
  fetch(
    request: Request,
    env: OrderWorkerEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    return handle(request, env, (promise) => ctx.waitUntil(promise));
  },
};
