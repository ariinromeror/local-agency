/**
 * Holds the idempotency key of the payment form. The same key is sent on every submit
 * (a double click or a retry after a failure), so the server registers the payment once.
 * Call renew() after a payment is saved so the next one gets its own key.
 */
export function createPaymentKey(
  newId: () => string = () => crypto.randomUUID(),
) {
  let key = newId();
  return {
    get: (): string => key,
    renew: (): void => {
      key = newId();
    },
  };
}
