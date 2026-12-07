-- Cobros: frecuencia de los planes. Hasta ahora todo plan era mensual; ahora puede repetirse cada 1, 2, 3, 4, 6 o 12 meses
-- (p. ej. trimestral). `anchor_month` (AAAA-MM) es el mes en que empieza uno de los ciclos y fija en qué meses se cobra.
alter table public.cobros_plans add column if not exists interval_months smallint not null default 1 check (interval_months in (1,2,3,4,6,12));
alter table public.cobros_plans add column if not exists anchor_month text check (anchor_month is null or anchor_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
