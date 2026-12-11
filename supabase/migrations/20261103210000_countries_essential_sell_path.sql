-- Essential sell path 2026-11-03: EC, CO, VE active; ES and PE parked.
update public.countries set active = true where code in ('EC', 'CO', 'VE');
update public.countries set active = false where code in ('ES', 'PE');

-- VE remains USD / America/Caracas (no payment rails).
