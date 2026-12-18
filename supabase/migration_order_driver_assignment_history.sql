-- Preserve administrative and support assignments alongside driver acceptances.
begin;

alter table public.order_driver_acceptances
  add column if not exists assignment_type text not null default 'accepted'
  check (assignment_type in ('accepted', 'assigned'));

create or replace function public.record_order_driver_acceptance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.driver_id is not null
     and (tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id) then
    insert into public.order_driver_acceptances (order_id, driver_id, driver_name, accepted_at, assignment_type)
    select new.id, p.id, p.name, coalesce(new.assigned_at, clock_timestamp()),
      case when tg_op = 'UPDATE' and new.driver_id = auth.uid() then 'accepted' else 'assigned' end
    from public.profiles p
    where p.id = new.driver_id and p.role = 'driver';
  end if;
  return new;
end;
$$;

revoke all on function public.record_order_driver_acceptance() from public, anon, authenticated;
drop trigger if exists record_order_driver_acceptance on public.orders;
create trigger record_order_driver_acceptance
  after insert or update of driver_id on public.orders
  for each row execute function public.record_order_driver_acceptance();

-- Expose only the iFood creation timestamp, not the full order payload, to
-- drivers who can already see the available order.
drop function if exists public.get_available_order_metadata();
create function public.get_available_order_metadata()
returns table (
  id uuid,
  latitude double precision,
  longitude double precision,
  created_at timestamptz,
  delivery_date_time timestamptz,
  order_created_at text
)
language sql
security definer
stable
set search_path = ''
as $$
  select o.id, o.latitude::double precision, o.longitude::double precision,
         o.created_at, o.delivery_date_time, o.subtotal ->> 'createdAt'
  from public.orders o
  join public.get_available_delivery_orders() available on available.id = o.id;
$$;

revoke all on function public.get_available_order_metadata() from public, anon;
grant execute on function public.get_available_order_metadata() to authenticated, service_role;

commit;
