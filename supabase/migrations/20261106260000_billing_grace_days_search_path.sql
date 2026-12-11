-- Aviso del linter de Supabase (function_search_path_mutable, no estaba en la auditoría
-- original): public.billing_grace_days() no fijaba search_path. Riesgo real bajo (es
-- `select 5`, sin referencias a objetos), pero la regla del proyecto (T27 / RG3) es fijarlo
-- en toda función de public. Las migraciones son inmutables: se corrige con ALTER, no
-- reescribiendo 20261106210000.

alter function public.billing_grace_days() set search_path = '';
