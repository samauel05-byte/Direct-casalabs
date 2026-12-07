-- Cobros: frecuencia de los planes recurrentes. `interval_months` = cada cuántos meses se crea el cobro (1 = mensual, 3 = trimestral…);
-- `start_period` ('AAAA-MM') = mes del primer cobro, desde el que se cuentan los ciclos. Los planes existentes siguen siendo mensuales.
alter table public.cobros_plans add column if not exists interval_months smallint not null default 1;
alter table public.cobros_plans add column if not exists start_period text;
alter table public.cobros_plans drop constraint if exists cobros_plans_interval_check;
alter table public.cobros_plans add constraint cobros_plans_interval_check check (interval_months in (1,2,3,4,6,12));
alter table public.cobros_plans drop constraint if exists cobros_plans_start_period_check;
alter table public.cobros_plans add constraint cobros_plans_start_period_check check (start_period is null or start_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
