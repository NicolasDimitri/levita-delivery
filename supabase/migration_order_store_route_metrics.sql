create table if not exists public.order_store_route_metrics (
  order_id uuid primary key references public.orders(id) on delete cascade,
  origin_latitude double precision not null check (origin_latitude between -90 and 90),
  origin_longitude double precision not null check (origin_longitude between -180 and 180),
  destination_latitude double precision not null check (destination_latitude between -90 and 90),
  destination_longitude double precision not null check (destination_longitude between -180 and 180),
  matrix_distance_meters double precision not null check (matrix_distance_meters >= 0 and matrix_distance_meters < 'Infinity'::float8),
  shortest_distance_meters double precision not null check (shortest_distance_meters >= 0 and shortest_distance_meters < 'Infinity'::float8),
  shortest_duration_seconds double precision not null check (shortest_duration_seconds >= 0 and shortest_duration_seconds < 'Infinity'::float8)
);

alter table public.order_store_route_metrics enable row level security;
revoke all on public.order_store_route_metrics from public, anon, authenticated;
grant all on public.order_store_route_metrics to service_role;
