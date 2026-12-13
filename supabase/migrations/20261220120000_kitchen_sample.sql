-- =============================================================================
-- Propósito: Mi Cocina — platos de ejemplo para un restaurante nuevo.
-- Qué hace: crea public.kitchen_seed_sample(p_tenant), que carga 13 ingredientes y 6 platos
--   de muestra (con sus líneas) en un negocio que aún no tiene ni platos ni ingredientes.
-- Quién la llama: agency-api (service_role) al crear un negocio con la plantilla «restaurante».
-- Seguridad: solo service_role. Idempotente (devuelve false si ya hay datos) y todo o nada.
-- Precios en céntimos enteros. Sin tablas nuevas.
-- =============================================================================

create function public.kitchen_seed_sample(p_tenant uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'kitchen_seed_sample: only service_role may execute';
  end if;

  -- Serializa llamadas simultáneas para el mismo negocio (reintentos).
  perform pg_advisory_xact_lock(hashtextextended('kitchen_seed_sample:' || p_tenant::text, 0));

  if exists (select 1 from public.kitchen_dishes where tenant_id = p_tenant)
     or exists (select 1 from public.kitchen_ingredients where tenant_id = p_tenant) then
    return false;
  end if;

  insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor) values
    (p_tenant, 'Huevo', 'ud', 20),
    (p_tenant, 'Patata', 'kg', 120),
    (p_tenant, 'Cebolla', 'kg', 100),
    (p_tenant, 'Aceite', 'l', 450),
    (p_tenant, 'Lechuga', 'ud', 150),
    (p_tenant, 'Tomate', 'kg', 200),
    (p_tenant, 'Pollo', 'kg', 400),
    (p_tenant, 'Harina', 'kg', 90),
    (p_tenant, 'Leche', 'l', 110),
    (p_tenant, 'Carne molida', 'kg', 700),
    (p_tenant, 'Pan de hamburguesa', 'ud', 50),
    (p_tenant, 'Pasta', 'kg', 180),
    (p_tenant, 'Azúcar', 'kg', 120);

  insert into public.kitchen_dishes (tenant_id, name, sale_price_minor) values
    (p_tenant, 'Tortilla de patatas', 450),
    (p_tenant, 'Ensalada mixta', 400),
    (p_tenant, 'Croquetas de pollo', 500),
    (p_tenant, 'Hamburguesa', 330),
    (p_tenant, 'Pasta al tomate', 550),
    (p_tenant, 'Flan', 300);

  insert into public.kitchen_dish_items (tenant_id, dish_id, ingredient_id, quantity)
  select p_tenant, d.id, g.id, l.quantity
  from (values
    ('Tortilla de patatas', 'Huevo', 3),
    ('Tortilla de patatas', 'Patata', 0.3),
    ('Tortilla de patatas', 'Cebolla', 0.1),
    ('Tortilla de patatas', 'Aceite', 0.05),
    ('Ensalada mixta', 'Lechuga', 1),
    ('Ensalada mixta', 'Tomate', 0.15),
    ('Ensalada mixta', 'Cebolla', 0.05),
    ('Ensalada mixta', 'Aceite', 0.02),
    ('Croquetas de pollo', 'Pollo', 0.15),
    ('Croquetas de pollo', 'Harina', 0.05),
    ('Croquetas de pollo', 'Leche', 0.2),
    ('Croquetas de pollo', 'Aceite', 0.05),
    ('Hamburguesa', 'Carne molida', 0.18),
    ('Hamburguesa', 'Pan de hamburguesa', 1),
    ('Hamburguesa', 'Tomate', 0.05),
    ('Hamburguesa', 'Lechuga', 0.3),
    ('Pasta al tomate', 'Pasta', 0.12),
    ('Pasta al tomate', 'Tomate', 0.2),
    ('Pasta al tomate', 'Cebolla', 0.05),
    ('Pasta al tomate', 'Aceite', 0.03),
    ('Flan', 'Huevo', 2),
    ('Flan', 'Leche', 0.25),
    ('Flan', 'Azúcar', 0.06)
  ) as l (dish, ingredient, quantity)
  join public.kitchen_dishes d on d.tenant_id = p_tenant and d.name = l.dish
  join public.kitchen_ingredients g on g.tenant_id = p_tenant and g.name = l.ingredient;

  return true;
end;
$$;

revoke all on function public.kitchen_seed_sample(uuid) from public, anon, authenticated;
grant execute on function public.kitchen_seed_sample(uuid) to service_role;

comment on function public.kitchen_seed_sample(uuid) is
  'Mi Cocina: carga 6 platos de ejemplo con sus ingredientes en un negocio vacío. Devuelve false si ya tenía platos o ingredientes.';
