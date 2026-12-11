-- Paso 2.3: catálogo, clientes, consentimientos y pedidos.
-- RLS: solo SELECT para miembros. Escrituras vía service role. Sin seed.

-- Catálogo
create table public.catalog_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  sku text not null,
  name text not null,
  price_minor integer not null,
  currency text not null,
  options jsonb not null default '{}'::jsonb,
  image_url text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint catalog_items_price_minor_check check (price_minor >= 0),
  constraint catalog_items_tenant_sku_unique unique (tenant_id, sku)
);

create index catalog_items_tenant_id_idx on public.catalog_items (tenant_id);
create index catalog_items_tenant_active_idx on public.catalog_items (tenant_id, active);

alter table public.catalog_items enable row level security;

create policy catalog_items_select_member
  on public.catalog_items
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));

-- Clientes (sin dirección completa)
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  wa_id text not null,
  name text,
  opted_out_at timestamptz,
  created_at timestamptz not null default now(),
  constraint customers_tenant_wa_id_unique unique (tenant_id, wa_id)
);

create index customers_tenant_id_idx on public.customers (tenant_id);

alter table public.customers enable row level security;

create policy customers_select_member
  on public.customers
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));

-- Consentimientos
create table public.consents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  purpose text not null,
  channel text not null,
  granted_at timestamptz not null,
  source text not null,
  created_at timestamptz not null default now()
);

create index consents_tenant_id_idx on public.consents (tenant_id);
create index consents_tenant_customer_idx on public.consents (tenant_id, customer_id);

alter table public.consents enable row level security;

create policy consents_select_member
  on public.consents
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));

-- Pedidos
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  order_code text not null,
  customer_wa_id text not null,
  status public.order_status not null default 'recibido',
  subtotal_minor integer not null,
  source text not null,
  created_at timestamptz not null default now(),
  constraint orders_subtotal_minor_check check (subtotal_minor >= 0),
  constraint orders_tenant_order_code_unique unique (tenant_id, order_code),
  constraint orders_id_tenant_unique unique (id, tenant_id)
);

create index orders_tenant_id_idx on public.orders (tenant_id);
create index orders_tenant_status_idx on public.orders (tenant_id, status);

alter table public.orders enable row level security;

create policy orders_select_member
  on public.orders
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));

-- Líneas de pedido (precio copiado; FK compuesta al pedido del mismo tenant)
create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  order_id uuid not null,
  sku text not null,
  qty integer not null,
  options jsonb not null default '{}'::jsonb,
  unit_price_minor integer not null,
  created_at timestamptz not null default now(),
  constraint order_items_qty_check check (qty > 0),
  constraint order_items_unit_price_minor_check check (unit_price_minor >= 0),
  constraint order_items_order_tenant_fkey
    foreign key (order_id, tenant_id)
    references public.orders (id, tenant_id)
    on delete cascade
);

create index order_items_tenant_id_idx on public.order_items (tenant_id);
create index order_items_order_id_idx on public.order_items (order_id);

alter table public.order_items enable row level security;

create policy order_items_select_member
  on public.order_items
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));
