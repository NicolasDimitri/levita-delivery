create table if not exists public.order_store_route_metric_claims (
  order_id uuid primary key references public.orders(id) on delete cascade,
  claim_token uuid not null,
  claimed_at timestamptz not null default now()
);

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
set search_path = public
as $$
  insert into public.order_store_route_metric_claims as claims (order_id, claim_token, claimed_at)
  select candidate.order_id, p_claim_token, now()
  from unnest(p_order_ids) as candidate(order_id)
  order by candidate.order_id
  on conflict (order_id) do update
    set claim_token = excluded.claim_token, claimed_at = excluded.claimed_at
    where claims.claimed_at < now() - interval '5 minutes'
  returning claims.order_id;
$$;

revoke all on function public.claim_order_store_route_metrics(uuid[], uuid) from public, anon, authenticated;
grant execute on function public.claim_order_store_route_metrics(uuid[], uuid) to service_role;
