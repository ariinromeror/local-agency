-- ADR-011: buyer name + fulfillment method + delivery address on orders.
-- Existing rows: backfill safe defaults. New rows: NOT NULL name/method + address rules.

alter table public.orders
  add column if not exists buyer_name text,
  add column if not exists fulfillment_method text,
  add column if not exists delivery_address text;

-- Legacy rows: placeholder name; assume pickup (no address).
update public.orders
set buyer_name = 'Sin nombre'
where buyer_name is null
   or btrim(buyer_name) = '';

update public.orders
set fulfillment_method = 'pickup'
where fulfillment_method is null
   or fulfillment_method not in ('pickup', 'delivery');

update public.orders
set delivery_address = null
where fulfillment_method = 'pickup';

alter table public.orders
  alter column buyer_name set not null,
  alter column fulfillment_method set not null;

alter table public.orders
  drop constraint if exists orders_fulfillment_method_check;

alter table public.orders
  add constraint orders_fulfillment_method_check
  check (fulfillment_method in ('pickup', 'delivery'));

alter table public.orders
  drop constraint if exists orders_delivery_address_by_method_check;

alter table public.orders
  add constraint orders_delivery_address_by_method_check
  check (
    (
      fulfillment_method = 'pickup'
      and delivery_address is null
    )
    or (
      fulfillment_method = 'delivery'
      and delivery_address is not null
      and length(btrim(delivery_address)) > 0
    )
  );

comment on column public.orders.buyer_name is
  'Buyer display name (ADR-011). Legacy backfill: Sin nombre.';
comment on column public.orders.fulfillment_method is
  'pickup | delivery for this order (ADR-011).';
comment on column public.orders.delivery_address is
  'Full delivery address when fulfillment_method=delivery; null for pickup. Not sent to Telegram.';
