-- Auditoría DB-01: nada ejecutaba public.purge_retention(), así que la retención de datos
-- personales (30 días de mensajes y buzón del webhook, 60 días tras cancelar un negocio)
-- solo existía en el papel. Esta migración la programa a diario con pg_cron.
--
-- pg_cron está disponible en Supabase (también en el plan gratuito). Si el proyecto no lo
-- tuviera, esta migración falla a propósito en la línea de CREATE EXTENSION: es preferible
-- enterarse a creer que la purga corre. Alternativa en ese caso: un workflow diario de n8n
-- que llame a purge_retention() con la clave de servicio.
--
-- 03:17 UTC: hora de poco tráfico y fuera de la hora en punto, donde se acumulan los trabajos.
-- El trabajo se ejecuta con el rol que aplica la migración (postgres), que es dueño de la
-- función. Comprobar la ejecución al día siguiente:
--   select status, return_message from cron.job_run_details
--   where jobid = (select jobid from cron.job where jobname = 'purge-retention-daily')
--   order by start_time desc limit 1;

create extension if not exists pg_cron with schema pg_catalog;

-- Idempotente: si el trabajo ya existía se reprograma en lugar de duplicarse.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'purge-retention-daily') then
    perform cron.unschedule('purge-retention-daily');
  end if;

  perform cron.schedule(
    'purge-retention-daily',
    '17 3 * * *',
    'select public.purge_retention();'
  );
end;
$$;
