-- Lista de compras compartilhada entre administradores.
begin;

create table public.shopping_list_items (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  quantity text not null check (length(btrim(quantity)) between 1 and 100),
  place text not null check (length(btrim(place)) between 1 and 200),
  purchased boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.shopping_list_items enable row level security;
create policy shopping_list_items_admin on public.shopping_list_items
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.shopping_list_items to authenticated;
grant all on public.shopping_list_items to service_role;

commit;
