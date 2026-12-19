create table if not exists public.order_store_route_metric_claims (
  order_id uuid primary key references public.orders(id) on delete cascade,
  claim_token uuid not null,
  lease_until timestamptz not null
);

alter table public.order_store_route_metric_claims enable row level security;
revoke all on public.order_store_route_metric_claims from public, anon, authenticated;
grant all on public.order_store_route_metric_claims to service_role;

create or replace function public.claim_order_store_route_metric(
  p_order_id uuid,
  p_claim_token uuid,
  p_lease_until timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.order_store_route_metric_claims as claims (order_id, claim_token, lease_until)
  values (p_order_id, p_claim_token, p_lease_until)
  on conflict (order_id) do update
    set claim_token = excluded.claim_token,
        lease_until = excluded.lease_until
    where claims.lease_until <= clock_timestamp();
  return found;
end;
$$;

revoke all on function public.claim_order_store_route_metric(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_order_store_route_metric(uuid, uuid, timestamptz) to service_role;
