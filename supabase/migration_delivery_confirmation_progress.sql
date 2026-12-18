-- O comprovante criptografado só pode ser acessado pelo serviço de API.
create table if not exists public.delivery_confirmation_progress (
  order_id uuid primary key references public.orders(id) on delete cascade,
  driver_id uuid,
  receipt text not null,
  confirmed_at timestamptz not null,
  state text not null default 'pending' check (state in ('pending', 'complete')),
  lease_token uuid,
  lease_until timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);

alter table public.delivery_confirmation_progress enable row level security;
revoke all on public.delivery_confirmation_progress from public, anon, authenticated;
grant all on public.delivery_confirmation_progress to service_role;

create index if not exists delivery_confirmation_progress_driver_pending_idx
  on public.delivery_confirmation_progress(driver_id) where state = 'pending';
