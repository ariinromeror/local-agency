-- =============================================================================
-- Propósito: pruebas de public.claim_telegram_link() y de la tabla telegram_link_codes (servicio
-- de pedidos único, ADR-022): el dueño abre el enlace del CRM, pulsa «Iniciar» y su chat queda
-- conectado a su tienda con un código de un solo uso que caduca.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test telegram_link
-- Resultado esperado: todas las filas de tl_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table tl_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a uuid := 'e2000000-0000-4000-8000-000000000011';
  v_b uuid := 'e2000000-0000-4000-8000-000000000012';
  v_c uuid := 'e2000000-0000-4000-8000-000000000013';
  v_code_a text := 'aaaaaaaaaaaaaaaaaaaaaaaa';
  v_code_old text := 'bbbbbbbbbbbbbbbbbbbbbbbb';
  v_code_b text := 'cccccccccccccccccccccccc';
  v_code_c1 text := 'dddddddddddddddddddddddd';
  v_code_c2 text := 'eeeeeeeeeeeeeeeeeeeeeeee';
  v_res jsonb;
  v_cnt bigint;
  v_chat text;
  v_used timestamptz;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding)
  values (v_a, 'tl-a', 'Tienda A', 'EC', 'active', '{}'),
         (v_b, 'tl-b', 'Tienda B', 'EC', 'active', '{}'),
         (v_c, 'tl-c', 'Tienda C', 'EC', 'active', '{}');

  insert into public.telegram_link_codes (code, tenant_id, expires_at)
  values (v_code_a, v_a, now() + interval '1 day'),
         (v_code_old, v_a, now() - interval '1 minute'),
         (v_code_b, v_b, now() + interval '1 day'),
         (v_code_c1, v_c, now() + interval '1 day'),
         (v_code_c2, v_c, now() + interval '1 day');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- TL1: un código válido conecta el chat: responde con el nombre, guarda la integración y gasta el código.
  begin
    v_res := public.claim_telegram_link(v_code_a, '12345');
    select external_id into v_chat from public.tenant_integrations where tenant_id = v_a and kind = 'telegram';
    select used_at into v_used from public.telegram_link_codes where code = v_code_a;
    insert into tl_results values ('TL1',
      v_res ->> 'result' = 'connected' and v_res ->> 'name' = 'Tienda A' and v_res ->> 'tenant_id' = v_a::text
        and v_chat = '12345' and v_used is not null,
      format('res=%s chat=%s used_at=%s', v_res, v_chat, v_used));
  exception when others then insert into tl_results values ('TL1', false, 'error: ' || sqlerrm);
  end;

  -- TL2: el mismo código desde OTRO chat ya no vale y no cambia nada.
  begin
    v_res := public.claim_telegram_link(v_code_a, '99999');
    select external_id into v_chat from public.tenant_integrations where tenant_id = v_a and kind = 'telegram';
    insert into tl_results values ('TL2',
      v_res ->> 'result' = 'invalid_code' and v_chat = '12345',
      format('res=%s chat=%s (esp 12345)', v_res, v_chat));
  exception when others then insert into tl_results values ('TL2', false, 'error: ' || sqlerrm);
  end;

  -- TL3: el mismo código otra vez desde el MISMO chat (doble toque o reintento de Telegram) sigue conectado.
  begin
    v_res := public.claim_telegram_link(v_code_a, '12345');
    insert into tl_results values ('TL3',
      v_res ->> 'result' = 'connected' and v_res ->> 'name' = 'Tienda A',
      format('res=%s', v_res));
  exception when others then insert into tl_results values ('TL3', false, 'error: ' || sqlerrm);
  end;

  -- TL4: un código caducado no conecta nada.
  begin
    v_res := public.claim_telegram_link(v_code_old, '777');
    select count(*) into v_cnt from public.tenant_integrations where kind = 'telegram' and external_id = '777';
    select used_at into v_used from public.telegram_link_codes where code = v_code_old;
    insert into tl_results values ('TL4',
      v_res ->> 'result' = 'invalid_code' and v_cnt = 0 and v_used is null,
      format('res=%s filas con ese chat=%s used_at=%s', v_res, v_cnt, v_used));
  exception when others then insert into tl_results values ('TL4', false, 'error: ' || sqlerrm);
  end;

  -- TL5: un código inventado (o vacío) no conecta nada.
  begin
    v_res := public.claim_telegram_link('zzzzzzzzzzzzzzzzzzzzzzzz', '888');
    select count(*) into v_cnt from public.tenant_integrations where kind = 'telegram' and external_id = '888';
    insert into tl_results values ('TL5',
      v_res ->> 'result' = 'invalid_code'
        and public.claim_telegram_link(null, '888') ->> 'result' = 'invalid_code'
        and public.claim_telegram_link(v_code_b, '  ') ->> 'result' = 'invalid_code'
        and v_cnt = 0,
      format('res=%s filas con ese chat=%s', v_res, v_cnt));
  exception when others then insert into tl_results values ('TL5', false, 'error: ' || sqlerrm);
  end;

  -- TL6: un chat que ya es de otro negocio da chat_in_use y el código no se gasta.
  begin
    v_res := public.claim_telegram_link(v_code_b, '12345');
    select used_at into v_used from public.telegram_link_codes where code = v_code_b;
    select count(*) into v_cnt from public.tenant_integrations where tenant_id = v_b and kind = 'telegram';
    insert into tl_results values ('TL6',
      v_res ->> 'result' = 'chat_in_use' and v_used is null and v_cnt = 0,
      format('res=%s used_at=%s filas de B=%s', v_res, v_used, v_cnt));
  exception when others then insert into tl_results values ('TL6', false, 'error: ' || sqlerrm);
  end;

  -- TL7: un negocio que ya tenía chat y canjea un código nuevo desde otro chat se queda con una sola
  -- integración telegram, la del chat nuevo.
  begin
    perform public.claim_telegram_link(v_code_c1, '555');
    v_res := public.claim_telegram_link(v_code_c2, '666');
    select count(*), max(external_id) into v_cnt, v_chat
    from public.tenant_integrations where tenant_id = v_c and kind = 'telegram';
    insert into tl_results values ('TL7',
      v_res ->> 'result' = 'connected' and v_cnt = 1 and v_chat = '666',
      format('res=%s filas=%s chat=%s (esp 1 y 666)', v_res, v_cnt, v_chat));
  exception when others then insert into tl_results values ('TL7', false, 'error: ' || sqlerrm);
  end;

  -- TL8: la tabla y la función son solo de service_role.
  begin
    insert into tl_results values ('TL8',
      not has_function_privilege('anon', 'public.claim_telegram_link(text,text)', 'execute')
        and not has_function_privilege('authenticated', 'public.claim_telegram_link(text,text)', 'execute')
        and has_function_privilege('service_role', 'public.claim_telegram_link(text,text)', 'execute')
        and not has_table_privilege('anon', 'public.telegram_link_codes', 'select')
        and not has_table_privilege('authenticated', 'public.telegram_link_codes', 'select')
        and (select relrowsecurity from pg_class where oid = 'public.telegram_link_codes'::regclass),
      'permisos de anon/authenticated y RLS de telegram_link_codes');
  exception when others then insert into tl_results values ('TL8', false, 'error: ' || sqlerrm);
  end;

  -- TL9: sin ser service_role la función se niega a ejecutar.
  perform set_config('request.jwt.claim.role', '', true);
  begin
    perform public.claim_telegram_link(v_code_b, '4242');
    insert into tl_results values ('TL9', false, 'ejecutó sin ser service_role');
  exception when others then
    insert into tl_results values ('TL9',
      sqlerrm = 'claim_telegram_link: only service_role may execute', 'error=' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from tl_results order by test_id;

rollback;
