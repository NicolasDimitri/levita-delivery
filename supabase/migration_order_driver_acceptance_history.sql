-- Record driver acceptances independently of the current order assignment.
begin;

create table if not exists public.order_driver_acceptances (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  driver_id uuid not null,
  driver_name text not null,
  accepted_at timestamptz not null
);

create index if not exists order_driver_acceptances_order_id_idx
  on public.order_driver_acceptances (order_id, accepted_at);

alter table public.order_driver_acceptances enable row level security;
revoke all on public.order_driver_acceptances from public, anon, authenticated;
grant select on public.order_driver_acceptances to authenticated;

drop policy if exists "admin consulta aceite de entregadores" on public.order_driver_acceptances;
create policy "admin consulta aceite de entregadores"
  on public.order_driver_acceptances for select
  to authenticated using (public.is_admin());

create or replace function public.record_order_driver_acceptance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.driver_id is not null
     and new.driver_id is distinct from old.driver_id
     and new.driver_id = auth.uid() then
    insert into public.order_driver_acceptances (order_id, driver_id, driver_name, accepted_at)
    select new.id, p.id, p.name, coalesce(new.assigned_at, clock_timestamp())
    from public.profiles p
    where p.id = new.driver_id and p.role = 'driver';
  end if;
  return new;
end;
$$;

revoke all on function public.record_order_driver_acceptance() from public, anon, authenticated;
drop trigger if exists record_order_driver_acceptance on public.orders;
create trigger record_order_driver_acceptance
  after update of driver_id on public.orders
  for each row execute function public.record_order_driver_acceptance();

commit;
