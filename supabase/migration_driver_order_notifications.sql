-- Notify each affected driver without exposing the order after reassignment.
begin;
do $$
begin
  if to_regprocedure('public.is_approved_driver()') is not null then
    raise exception 'Migração antiga: não substitua as regras de migration_driver_access.sql.';
  end if;
end;
$$;

create table if not exists public.driver_order_notifications (
  driver_id uuid primary key references public.profiles(id) on delete cascade,
  revision bigint not null default 1
);

alter table public.driver_order_notifications enable row level security;
revoke all on public.driver_order_notifications from public, anon, authenticated;
grant select on public.driver_order_notifications to authenticated;

drop policy if exists "driver consulta suas notificacoes de pedidos" on public.driver_order_notifications;
create policy "driver consulta suas notificacoes de pedidos"
  on public.driver_order_notifications for select to authenticated
  using (driver_id = auth.uid());

create or replace function public.notify_driver_order_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_driver_id uuid;
begin
  if tg_op = 'UPDATE' and new.driver_id is not distinct from old.driver_id then
    return new;
  end if;

  for v_driver_id in
    select distinct id from (
      select new.driver_id as id
      union all
      select case when tg_op = 'UPDATE' then old.driver_id else null end
    ) drivers
    where id is not null
    order by id
  loop
    insert into public.driver_order_notifications as notification (driver_id)
    values (v_driver_id)
    on conflict (driver_id) do update set revision = notification.revision + 1;
  end loop;
  return new;
end;
$$;

revoke all on function public.notify_driver_order_assignment() from public, anon, authenticated;
drop trigger if exists notify_driver_order_assignment on public.orders;
create trigger notify_driver_order_assignment
  after insert or update of driver_id on public.orders
  for each row execute function public.notify_driver_order_assignment();

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'driver_order_notifications'
  ) then
    alter publication supabase_realtime add table public.driver_order_notifications;
  end if;
end;
$$;

commit;
