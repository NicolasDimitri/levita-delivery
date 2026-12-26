begin;

create table if not exists public.order_store_route_metric_claims (
  order_id uuid primary key references public.orders(id) on delete cascade,
  claim_token uuid not null
);

alter table public.order_store_route_metric_claims
  add column if not exists claimed_at timestamptz,
  add column if not exists lease_until timestamptz;

update public.order_store_route_metric_claims
set lease_until = greatest(lease_until, claimed_at + interval '5 minutes', clock_timestamp()),
    claimed_at = coalesce(claimed_at, lease_until - interval '5 minutes', clock_timestamp());

alter table public.order_store_route_metric_claims
  alter column claimed_at set default now(),
  alter column claimed_at set not null,
  alter column lease_until set default (now() + interval '5 minutes'),
  alter column lease_until set not null;

alter table public.order_store_route_metric_claims enable row level security;
revoke all on public.order_store_route_metric_claims from public, anon, authenticated;
grant all on public.order_store_route_metric_claims to service_role;

create or replace function public.claim_order_store_route_metrics(
  p_order_ids uuid[],
  p_claim_token uuid
)
returns table(order_id uuid)
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.order_store_route_metric_claims as claims (order_id, claim_token, claimed_at, lease_until)
  select candidate.order_id, p_claim_token, statement_timestamp(), statement_timestamp() + interval '5 minutes'
  from unnest(p_order_ids) as candidate(order_id)
  order by candidate.order_id
  on conflict (order_id) do update
    set claim_token = excluded.claim_token,
        claimed_at = excluded.claimed_at,
        lease_until = excluded.lease_until
    where claims.lease_until <= statement_timestamp()
  returning claims.order_id;
$$;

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
  insert into public.order_store_route_metric_claims as claims (order_id, claim_token, claimed_at, lease_until)
  values (p_order_id, p_claim_token, statement_timestamp(), p_lease_until)
  on conflict (order_id) do update
    set claim_token = excluded.claim_token,
        claimed_at = excluded.claimed_at,
        lease_until = excluded.lease_until
    where claims.lease_until <= statement_timestamp();
  return found;
end;
$$;

revoke all on function public.claim_order_store_route_metrics(uuid[], uuid) from public, anon, authenticated;
revoke all on function public.claim_order_store_route_metric(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_order_store_route_metrics(uuid[], uuid) to service_role;
grant execute on function public.claim_order_store_route_metric(uuid, uuid, timestamptz) to service_role;

commit;
