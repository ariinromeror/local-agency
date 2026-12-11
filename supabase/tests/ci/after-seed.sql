-- Después de las migraciones y del seed, en la base simulada de CI: los usuarios prueba-a y
-- prueba-b (creados por bootstrap.sql) pasan a ser dueños de dos negocios del seed. En el proyecto
-- real esto se hace a mano desde el panel de Supabase; rls_isolation.sql lo da por hecho.
insert into public.tenant_members (tenant_id, user_id, role)
select t.id, u.id, 'owner'
from public.tenants as t
join auth.users as u
  on (t.slug = 'demo-reposteria' and u.email = 'prueba-a@ejemplo.com')
  or (t.slug = 'demo-ropa' and u.email = 'prueba-b@ejemplo.com');
