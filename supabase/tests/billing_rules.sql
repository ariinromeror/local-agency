-- =============================================================================
-- Propósito: reglas de cobro manual, gracia y aislamiento (extensión Fase 2).
-- Cómo ejecutar: SQL Editor o ops/apply-migrations.mjs --test billing.
-- Resultado esperado: todas las filas de b_results con passed = true.
-- Corre en BEGIN/ROLLBACK: crea usuarios auth efímeros y los deshace al final.
-- No deja usuarios ni datos de prueba persistentes. Sin secretos ni IBAN.
-- Prerrequisito: migraciones billing aplicadas; seed demo (paid_until null) para B8.
-- =============================================================================

begin;

create temporary table b_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_user_a uuid := gen_random_uuid();
  v_user_b uuid := gen_random_uuid();
  v_tenant_a uuid;
  v_tenant_b uuid;
  v_tenant_trial uuid;
  v_demo uuid;
  v_plan_30 uuid := 'b0000000-0000-4000-8000-000000000030';
  v_ent jsonb;
  v_cnt bigint;
  v_paid_until timestamptz;
  v_status public.tenant_status;
  v_before timestamptz;
  v_after timestamptz;
  v_pay public.payments;
  v_ok boolean;
  v_detail text;
  v_now timestamptz := timezone('utc', now());
  v_email_a text := 'billing-ephemeral-a-' || replace(v_user_a::text, '-', '') || '@example.invalid';
  v_email_b text := 'billing-ephemeral-b-' || replace(v_user_b::text, '-', '') || '@example.invalid';
begin
  -- Ephemeral auth users (rolled back with this transaction).
  insert into auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at
  ) values
    (
      '00000000-0000-0000-0000-000000000000',
      v_user_a,
      'authenticated',
      'authenticated',
      v_email_a,
      extensions.crypt('not-used', extensions.gen_salt('bf')),
      v_now,
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      v_now,
      v_now
    ),
    (
      '00000000-0000-0000-0000-000000000000',
      v_user_b,
      'authenticated',
      'authenticated',
      v_email_b,
      extensions.crypt('not-used', extensions.gen_salt('bf')),
      v_now,
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      v_now,
      v_now
    );

  insert into auth.identities (
    id,
    user_id,
    identity_data,
    provider,
    provider_id,
    last_sign_in_at,
    created_at,
    updated_at
  ) values
    (
      gen_random_uuid(),
      v_user_a,
      jsonb_build_object('sub', v_user_a::text, 'email', v_email_a),
      'email',
      v_user_a::text,
      v_now,
      v_now,
      v_now
    ),
    (
      gen_random_uuid(),
      v_user_b,
      jsonb_build_object('sub', v_user_b::text, 'email', v_email_b),
      'email',
      v_user_b::text,
      v_now,
      v_now,
      v_now
    );

  insert into public.tenants (
    slug, name, country_code, status, order_channel, fulfillment_methods,
    trial_days, paid_until, plan_days
  ) values
    (
      'billing-iso-a-' || substr(replace(v_user_a::text, '-', ''), 1, 8),
      'Billing Iso A',
      'EC',
      'active',
      'telegram_ops',
      'both',
      14,
      null,
      null
    ),
    (
      'billing-iso-b-' || substr(replace(v_user_b::text, '-', ''), 1, 8),
      'Billing Iso B',
      'CO',
      'active',
      'telegram_ops',
      'both',
      14,
      null,
      null
    );

  select id into v_tenant_a from public.tenants where slug like 'billing-iso-a-%' order by created_at desc limit 1;
  select id into v_tenant_b from public.tenants where slug like 'billing-iso-b-%' order by created_at desc limit 1;

  insert into public.tenant_members (tenant_id, user_id, role) values
    (v_tenant_a, v_user_a, 'owner'),
    (v_tenant_b, v_user_b, 'owner');

  -- -------------------------------------------------------------------------
  -- B1: alta trial 14 días
  -- -------------------------------------------------------------------------
  insert into public.tenants (
    slug, name, country_code, status, order_channel, fulfillment_methods,
    trial_days, paid_until, plan_days
  ) values (
    'billing-trial-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
    'Billing Trial',
    'EC',
    'trialing',
    'telegram_ops',
    'pickup',
    14,
    v_now + interval '14 days',
    null
  )
  returning id, paid_until, status into v_tenant_trial, v_paid_until, v_status;

  insert into public.tenant_members (tenant_id, user_id, role)
  values (v_tenant_trial, v_user_a, 'owner');

  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_ent := public.tenant_entitlements(v_tenant_trial);
  perform set_config('request.jwt.claim.role', '', true);

  v_ok := v_status = 'trialing'
    and v_paid_until > v_now + interval '13 days'
    and (v_ent->>'messaging_enabled')::boolean = true;
  insert into b_results values (
    'B1',
    v_ok,
    case when v_ok then 'trial 14d + entitlements on'
         else format('status=%s paid_until=%s ent=%s', v_status, v_paid_until, v_ent)
    end
  );

  -- -------------------------------------------------------------------------
  -- B2: tras trial + gracia sin pago → disabled
  -- -------------------------------------------------------------------------
  update public.tenants
  set paid_until = v_now - interval '6 days'
  where id = v_tenant_trial;

  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_ent := public.tenant_entitlements(v_tenant_trial);
  perform set_config('request.jwt.claim.role', '', true);

  v_ok := (v_ent->>'messaging_enabled')::boolean = false
    and (v_ent->>'effective_status') = 'paused'
    and (v_ent->>'status') = 'trialing';
  insert into b_results values (
    'B2',
    v_ok,
    case when v_ok then 'past grace → effective paused'
         else format('ent=%s', v_ent)
    end
  );

  update public.tenants
  set
    status = 'trialing',
    paid_until = v_now + interval '10 days',
    plan_days = null
  where id = v_tenant_trial;

  -- -------------------------------------------------------------------------
  -- B3: primer pago durante trial
  -- -------------------------------------------------------------------------
  select paid_until into v_before from public.tenants where id = v_tenant_trial;
  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_pay := public.register_tenant_payment(
    v_tenant_trial, v_plan_30, v_now, 'ref-demo-trial', v_user_a
  );
  perform set_config('request.jwt.claim.role', '', true);
  select paid_until, status into v_after, v_status
  from public.tenants where id = v_tenant_trial;

  v_ok := v_status = 'active'
    and v_after = v_before + interval '30 days'
    and v_pay.paid_until_after = v_after;
  insert into b_results values (
    'B3',
    v_ok,
    case when v_ok then 'trial payment → active + extend from trial paid_until'
         else format('status=%s before=%s after=%s', v_status, v_before, v_after)
    end
  );

  -- -------------------------------------------------------------------------
  -- B4: pago anticipado
  -- -------------------------------------------------------------------------
  v_before := v_now + interval '20 days';
  update public.tenants
  set paid_until = v_before, status = 'active'
  where id = v_tenant_trial;

  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_pay := public.register_tenant_payment(
    v_tenant_trial, v_plan_30, v_now, 'ref-early', v_user_a
  );
  perform set_config('request.jwt.claim.role', '', true);
  select paid_until into v_after from public.tenants where id = v_tenant_trial;
  v_ok := v_after = v_before + interval '30 days';
  insert into b_results values (
    'B4',
    v_ok,
    case when v_ok then 'early payment extends from future paid_until'
         else format('before=%s after=%s', v_before, v_after)
    end
  );

  -- -------------------------------------------------------------------------
  -- B5: pago tardío
  -- -------------------------------------------------------------------------
  update public.tenants
  set paid_until = v_now - interval '10 days', status = 'active'
  where id = v_tenant_trial;

  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_pay := public.register_tenant_payment(
    v_tenant_trial, v_plan_30, v_now, 'ref-late', v_user_a
  );
  perform set_config('request.jwt.claim.role', '', true);
  select paid_until into v_after from public.tenants where id = v_tenant_trial;
  v_ok := v_after = v_now + interval '30 days';
  insert into b_results values (
    'B5',
    v_ok,
    case when v_ok then 'late payment extends from paid_at'
         else format('after=%s expected=%s', v_after, v_now + interval '30 days')
    end
  );

  -- -------------------------------------------------------------------------
  -- B6: miembro A no lee tenant/payments de B
  -- -------------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_user_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('role', 'authenticated', true);

  select count(*) into v_cnt from public.tenants where id = v_tenant_b;
  v_ok := v_cnt = 0;
  select count(*) into v_cnt from public.payments where tenant_id = v_tenant_b;
  v_ok := v_ok and v_cnt = 0;

  perform set_config('role', 'postgres', true);
  insert into b_results values (
    'B6',
    v_ok,
    case when v_ok then 'A cannot read B tenant/payments'
         else 'isolation failed'
    end
  );

  -- -------------------------------------------------------------------------
  -- B7: authenticated no INSERT payments / no UPDATE paid_until
  -- -------------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_user_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('role', 'authenticated', true);

  begin
    insert into public.payments (
      tenant_id, paid_at, plan_id, days_added,
      paid_until_before, paid_until_after, recorded_by
    ) values (
      v_tenant_a, v_now, v_plan_30, 30, null, v_now + interval '30 days', v_user_a
    );
    v_ok := false;
    v_detail := 'INSERT payments unexpectedly succeeded';
  exception when others then
    v_ok := true;
    v_detail := 'INSERT payments blocked';
  end;

  begin
    update public.tenants set paid_until = v_now + interval '100 days'
    where id = v_tenant_a;
    get diagnostics v_cnt = row_count;
    if v_cnt > 0 then
      v_ok := false;
      v_detail := v_detail || '; UPDATE paid_until wrote rows';
    end if;
  exception when others then
    v_detail := v_detail || '; UPDATE blocked';
  end;

  perform set_config('role', 'postgres', true);
  insert into b_results values ('B7', v_ok, v_detail);

  -- -------------------------------------------------------------------------
  -- B8: semilla demo paid_until null → habilitado
  -- Reset JWT/role after B7 so auth.role() is not still 'authenticated'
  -- (trigger tenants_block_client_billing_update keys off auth.role()).
  -- -------------------------------------------------------------------------
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claim.sub', '', true);

  select id into v_demo from public.tenants where slug = 'demo-reposteria';
  if v_demo is null then
    insert into b_results values ('B8', false, 'demo-reposteria missing (run seed)');
  else
    update public.tenants set paid_until = null where id = v_demo;
    v_ent := public.tenant_entitlements(v_demo);
    perform set_config('request.jwt.claim.role', '', true);
    v_ok := (v_ent->>'messaging_enabled')::boolean = true;
    insert into b_results values (
      'B8',
      v_ok,
      case when v_ok then 'seed null paid_until still enabled'
           else format('ent=%s', v_ent)
      end
    );
  end if;
end;
$$;

-- B9-B13 (V-06 / DB-04): cobros idempotentes y con fecha acotada. Mismo BEGIN/ROLLBACK:
-- usan el usuario efímero creado arriba y negocios nuevos que desaparecen con el rollback.
do $$
declare
  v_user uuid;
  v_tenant uuid;
  v_tenant2 uuid;
  v_plan_30 uuid := 'b0000000-0000-4000-8000-000000000030';
  v_now timestamptz := timezone('utc', now());
  v_before timestamptz;
  v_after timestamptz;
  v_p1 public.payments;
  v_p2 public.payments;
  v_cnt bigint;
begin
  select id into v_user from auth.users
  where email like 'billing-ephemeral-a-%' order by created_at desc limit 1;

  insert into public.tenants (slug, name, country_code, status, paid_until)
  values ('idem-a', 'Idem A', 'EC', 'active', v_now + interval '5 days'),
         ('idem-b', 'Idem B', 'EC', 'active', v_now + interval '5 days');
  select id into v_tenant from public.tenants where slug = 'idem-a';
  select id into v_tenant2 from public.tenants where slug = 'idem-b';
  v_before := v_now + interval '5 days';

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- B9: dos llamadas con la misma clave → un solo pago y los días se suman una vez.
  begin
    v_p1 := public.register_tenant_payment(v_tenant, v_plan_30, v_now, 'ref', v_user, 'key-1');
    v_p2 := public.register_tenant_payment(v_tenant, v_plan_30, v_now, 'ref', v_user, 'key-1');
    select count(*) into v_cnt from public.payments where tenant_id = v_tenant;
    select paid_until into v_after from public.tenants where id = v_tenant;
    insert into b_results values ('B9',
      v_p1.id = v_p2.id and v_cnt = 1 and v_after = v_before + interval '30 days',
      format('mismo id=%s, pagos=%s (esp 1), paid_until=%s (esp %s)',
        v_p1.id = v_p2.id, v_cnt, v_after, v_before + interval '30 days'));
  exception when others then
    insert into b_results values ('B9', false, 'error: ' || sqlerrm);
  end;

  -- B10: paid_at 10 días en el futuro → excepción y no cambia nada.
  begin
    perform public.register_tenant_payment(
      v_tenant, v_plan_30, v_now + interval '10 days', 'ref', v_user, 'key-future');
    insert into b_results values ('B10', false, 'aceptó paid_at 10 días en el futuro');
  exception when others then
    select count(*) into v_cnt from public.payments where tenant_id = v_tenant;
    insert into b_results values ('B10',
      sqlerrm = 'register_tenant_payment: paid_at in the future' and v_cnt = 1,
      format('error=%s, pagos=%s (esp 1)', sqlerrm, v_cnt));
  end;

  -- B11: paid_at 1 día en el futuro (dentro de los 2 días de margen) → se acepta.
  begin
    v_p1 := public.register_tenant_payment(
      v_tenant, v_plan_30, v_now + interval '1 day', 'ref', v_user, 'key-tomorrow');
    insert into b_results values ('B11', v_p1.id is not null, 'paid_at +1 día aceptado');
  exception when others then
    insert into b_results values ('B11', false, 'error: ' || sqlerrm);
  end;

  -- B12: la misma clave en otro negocio es un cobro distinto (única por negocio).
  begin
    v_p1 := public.register_tenant_payment(v_tenant2, v_plan_30, v_now, 'ref', v_user, 'key-1');
    insert into b_results values ('B12',
      v_p1.tenant_id = v_tenant2 and v_p1.id <> v_p2.id,
      format('tenant=%s pago nuevo=%s', v_p1.tenant_id = v_tenant2, v_p1.id <> v_p2.id));
  exception when others then
    insert into b_results values ('B12', false, 'error: ' || sqlerrm);
  end;

  -- B13: sin clave sigue funcionando como antes (cada llamada es un pago).
  begin
    v_p1 := public.register_tenant_payment(v_tenant2, v_plan_30, v_now, 'ref', v_user);
    v_p2 := public.register_tenant_payment(v_tenant2, v_plan_30, v_now, 'ref', v_user);
    insert into b_results values ('B13', v_p1.id <> v_p2.id, 'sin clave: dos llamadas = dos pagos');
  exception when others then
    insert into b_results values ('B13', false, 'error: ' || sqlerrm);
  end;

  perform set_config('request.jwt.claim.role', '', true);
end;
$$;

select test_id, passed, detail from b_results order by test_id;

-- Explicit rollback: ephemeral auth.users / tenants / payments disappear.
rollback;
