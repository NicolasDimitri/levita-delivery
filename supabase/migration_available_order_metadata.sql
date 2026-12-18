-- Limit coordinates and timing to orders available to the authenticated driver.
create or replace function public.get_available_order_metadata()
returns table (
  id uuid,
  latitude double precision,
  longitude double precision,
  created_at timestamptz,
  delivery_date_time timestamptz
)
language sql
security definer
stable
set search_path = ''
as $$
  select o.id, o.latitude::double precision, o.longitude::double precision,
         o.created_at, o.delivery_date_time
  from public.orders o
  join public.get_available_delivery_orders() available on available.id = o.id;
$$;

revoke all on function public.get_available_order_metadata() from public, anon;
grant execute on function public.get_available_order_metadata() to authenticated, service_role;
