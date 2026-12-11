-- Solo para proyecto de desarrollo. No ejecutar en producción.
-- Semilla demo (paso 2.7 + extensión billing): tres tenants × 10 productos.
-- Requiere migraciones countries/plans/billing aplicadas.
-- COP: price_minor en pesos enteros (sin centavos). USD/EUR: céntimos (×100).
-- Demo tenants: paid_until NULL (excepción legacy documentada; entitlements habilitados).

-- UUIDs fijos de demo
-- demo-reposteria:  a0000000-0000-4000-8000-000000000001
-- demo-ropa:        a0000000-0000-4000-8000-000000000002
-- demo-peluqueria:  a0000000-0000-4000-8000-000000000003

insert into public.tenants (
  id,
  slug,
  name,
  country_code,
  status,
  branding,
  order_channel,
  fulfillment_methods,
  paid_until,
  trial_days,
  plan_days
) values
  (
    'a0000000-0000-4000-8000-000000000001',
    'demo-reposteria',
    'Dulce Demo',
    'EC',
    'active',
    '{"tagline": "Repostería de demo"}'::jsonb,
    'telegram_ops',
    'both',
    null,
    14,
    null
  ),
  (
    'a0000000-0000-4000-8000-000000000002',
    'demo-ropa',
    'Moda Demo',
    'CO',
    'active',
    '{"tagline": "Ropa de demo"}'::jsonb,
    'telegram_ops',
    'both',
    null,
    14,
    null
  ),
  (
    'a0000000-0000-4000-8000-000000000003',
    'demo-peluqueria',
    'Corte Demo',
    'ES',
    'active',
    '{"tagline": "Peluquería de demo"}'::jsonb,
    'telegram_ops',
    'both',
    null,
    14,
    null
  )
on conflict (slug) do update set
  name = excluded.name,
  branding = excluded.branding,
  country_code = excluded.country_code,
  order_channel = excluded.order_channel,
  fulfillment_methods = excluded.fulfillment_methods,
  trial_days = excluded.trial_days;

-- Catálogo: demo-reposteria (USD, céntimos) — currency from countries.EC
insert into public.catalog_items (
  tenant_id, sku, name, price_minor, currency, options, image_url, active
) values
  ('a0000000-0000-4000-8000-000000000001', 'CAKE-CHOCO-01', 'Torta de chocolate (porción)', 350, 'USD', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000001', 'CAKE-VAIN-01', 'Torta de vainilla (porción)', 300, 'USD', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000001', 'CUP-MIX-6', 'Caja 6 cupcakes', 900, 'USD', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000001', 'COOK-CHIP-12', 'Galletas chips (12 u)', 450, 'USD', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000001', 'BROWNIE-01', 'Brownie individual', 250, 'USD', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000001', 'ALF-DULCE-01', 'Alfajor de dulce de leche', 180, 'USD', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000001', 'CHEESE-MINI', 'Cheesecake mini', 400, 'USD', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000001', 'MACARON-6', 'Caja 6 macarons', 1200, 'USD', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000001', 'ROL-CANELA', 'Rol de canela', 320, 'USD', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000001', 'BOX-REGALO', 'Caja regalo surtida', 1500, 'USD', '{}'::jsonb, null, true)
on conflict (tenant_id, sku) do update set
  name = excluded.name,
  price_minor = excluded.price_minor,
  currency = excluded.currency,
  options = excluded.options,
  image_url = excluded.image_url,
  active = excluded.active,
  updated_at = now();

-- Catálogo: demo-ropa (COP)
insert into public.catalog_items (
  tenant_id, sku, name, price_minor, currency, options, image_url, active
) values
  ('a0000000-0000-4000-8000-000000000002', 'CAM-BASICA-M', 'Camiseta básica M', 45000, 'COP', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000002', 'CAM-BASICA-L', 'Camiseta básica L', 45000, 'COP', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000002', 'PAN-JEAN-32', 'Pantalón jean 32', 120000, 'COP', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000002', 'VES-LINO-S', 'Vestido lino S', 95000, 'COP', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000002', 'SUD-CAPUCHA', 'Sudadera con capucha', 110000, 'COP', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000002', 'FAL-MIDI', 'Falda midi', 70000, 'COP', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000002', 'CHA-LIGERA', 'Chaqueta ligera', 150000, 'COP', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000002', 'ACC-CINTURON', 'Cinturón', 35000, 'COP', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000002', 'ACC-GORRA', 'Gorra', 28000, 'COP', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000002', 'PACK-CALC-3', 'Pack 3 pares calcetines', 22000, 'COP', '{}'::jsonb, null, true)
on conflict (tenant_id, sku) do update set
  name = excluded.name,
  price_minor = excluded.price_minor,
  currency = excluded.currency,
  options = excluded.options,
  image_url = excluded.image_url,
  active = excluded.active,
  updated_at = now();

-- Catálogo: demo-peluqueria (EUR)
insert into public.catalog_items (
  tenant_id, sku, name, price_minor, currency, options, image_url, active
) values
  ('a0000000-0000-4000-8000-000000000003', 'CORTE-MUJER', 'Corte mujer', 2500, 'EUR', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000003', 'CORTE-HOMBRE', 'Corte hombre', 1800, 'EUR', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000003', 'CORTE-NINO', 'Corte niño', 1200, 'EUR', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000003', 'TINT-BASICO', 'Tinte básico', 4500, 'EUR', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000003', 'MECH-PARCIAL', 'Mechas parciales', 5500, 'EUR', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000003', 'PEIN-EVENTO', 'Peinado evento', 3500, 'EUR', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000003', 'BARBA-ARREGLO', 'Arreglo de barba', 1000, 'EUR', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000003', 'TRAT-HIDRAT', 'Tratamiento hidratante', 2000, 'EUR', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000003', 'BRUSHING', 'Brushing', 1500, 'EUR', '{}'::jsonb, null, true),
  ('a0000000-0000-4000-8000-000000000003', 'PACK-CORTE-TINTE', 'Pack corte + tinte', 6500, 'EUR', '{}'::jsonb, null, true)
on conflict (tenant_id, sku) do update set
  name = excluded.name,
  price_minor = excluded.price_minor,
  currency = excluded.currency,
  options = excluded.options,
  image_url = excluded.image_url,
  active = excluded.active,
  updated_at = now();

-- Membresía demo (opcional). No descomentar con UUID reales en el repo.
-- 1) Crea un usuario en Authentication → Users (proyecto de desarrollo).
-- 2) Copia su UUID.
-- 3) En el SQL Editor, ejecuta (sustituye <USER_UUID>):
--
-- insert into public.tenant_members (tenant_id, user_id, role)
-- values (
--   'a0000000-0000-4000-8000-000000000001',
--   '<USER_UUID>',
--   'owner'
-- )
-- on conflict (tenant_id, user_id) do nothing;
