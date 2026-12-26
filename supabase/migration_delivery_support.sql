-- Apply after migration_driver_self_assignment.sql and migration_admin_unassign_driver.sql.
-- Only new orders are affected when support is closed.
begin;
do $$
begin
  if to_regprocedure('public.is_approved_driver()') is not null then
    raise exception 'Migração antiga: não substitua as regras de migration_driver_access.sql.';
  end if;
end;
$$;

create table if not exists public.delivery_support_settings (
  id boolean primary key default true check (id),
  is_open boolean not null default true,
  driver_id uuid references public.profiles(id),
  check ((is_open and driver_id is null) or (not is_open and driver_id is not null))
);

alter table public.delivery_support_settings enable row level security;
revoke all on public.delivery_support_settings from public, anon, authenticated;
insert into public.delivery_support_settings (id) values (true) on conflict (id) do nothing;

create or replace function public.get_delivery_support()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.delivery_support_settings%rowtype;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'Somente administradores podem consultar o apoio.';
  end if;
  select * into strict v_settings from public.delivery_support_settings where id = true;
  return jsonb_build_object('is_open', v_settings.is_open, 'driver_id', v_settings.driver_id);
end;
$$;

create or replace function public.set_delivery_support(p_is_open boolean, p_driver_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'Somente administradores podem alterar o apoio.';
  end if;
  if p_is_open is null then
    raise exception using errcode = 'P0001', message = 'Informe o estado do apoio.';
  end if;
  if p_is_open and p_driver_id is not null then
    raise exception using errcode = 'P0001', message = 'O apoio aberto não deve ter entregador fixo.';
  end if;
  if not p_is_open then
    perform 1 from public.profiles where id = p_driver_id and role = 'driver' for key share;
    if not found then
      raise exception using errcode = 'P0001', message = 'Selecione um entregador válido.';
    end if;
  end if;
  update public.delivery_support_settings
  set is_open = p_is_open, driver_id = p_driver_id
  where id = true and is_open <> p_is_open;
  if not found then
    raise exception using errcode = 'P0001', message = 'O apoio já mudou de estado. Atualize e tente novamente.';
  end if;
  return jsonb_build_object('is_open', p_is_open, 'driver_id', p_driver_id);
end;
$$;

revoke all on function public.get_delivery_support() from public, anon;
revoke all on function public.set_delivery_support(boolean, uuid) from public, anon;
grant execute on function public.get_delivery_support() to authenticated;
grant execute on function public.set_delivery_support(boolean, uuid) to authenticated;

create or replace function public.assign_new_order_to_support_driver()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.delivery_support_settings%rowtype;
begin
  if new.driver_id is not null or new.status not in ('recebido', 'em_preparo', 'pronto', 'em_rota') then
    return new;
  end if;
  -- Serialize inserts against changes to the support setting.
  select * into strict v_settings from public.delivery_support_settings where id = true for share;
  if not v_settings.is_open then
    if not exists (select 1 from public.profiles where id = v_settings.driver_id and role = 'driver') then
      raise exception using errcode = 'P0001', message = 'O entregador fixo do apoio não é mais válido.';
    end if;
    new.driver_id := v_settings.driver_id;
    new.assigned_at := clock_timestamp();
  end if;
  return new;
end;
$$;

revoke all on function public.assign_new_order_to_support_driver() from public, anon, authenticated;
drop trigger if exists assign_new_order_to_support_driver on public.orders;
create trigger assign_new_order_to_support_driver before insert on public.orders
for each row execute function public.assign_new_order_to_support_driver();

create or replace function public.accept_delivery_order(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_driver_id uuid := auth.uid();
  v_order_id uuid;
begin
  if v_driver_id is null then
    raise exception using errcode = 'P0001', message = 'Faça login para aceitar um pedido.';
  end if;
  perform 1 from public.profiles where id = v_driver_id and role = 'driver' for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'Somente entregadores podem aceitar pedidos.';
  end if;
  update public.orders
  set driver_id = v_driver_id, assigned_at = clock_timestamp()
  where id = p_order_id and driver_id is null
    and ((status in ('recebido', 'em_preparo', 'pronto') and ifood_dispatched_at is null)
      or (status = 'em_rota' and ifood_dispatched_at is not null))
    and ifood_dispatching_at is null
  returning id into v_order_id;
  if v_order_id is null then
    raise exception using errcode = 'P0001', message = 'Este pedido já foi aceito ou não está mais disponível.';
  end if;
  return v_order_id;
end;
$$;

create or replace function public.admin_reassign_delivery_order(p_order_id uuid, p_driver_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  if p_driver_id is not null then
    perform 1 from public.profiles where id = p_driver_id and role = 'driver' for update;
    if not found then
      raise exception using errcode = 'P0001', message = 'Entregador inválido.';
    end if;
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'Pedido não encontrado.';
  end if;
  if v_order.status in ('entregue', 'cancelado') then
    raise exception using errcode = 'P0001', message = 'Não é possível trocar o entregador de um pedido finalizado.';
  end if;
  if v_order.ifood_dispatching_at is not null then
    raise exception using errcode = 'P0001', message = 'Aguarde a confirmação do despacho antes de alterar o entregador.';
  end if;
  if p_driver_id is null and v_order.ifood_dispatched_at is not null and v_order.status <> 'em_rota' then
    raise exception using errcode = 'P0001', message = 'Aguarde o pedido entrar em rota antes de disponibilizá-lo novamente.';
  end if;
  if p_driver_id is null and v_order.status = 'em_rota' and v_order.ifood_dispatched_at is null then
    raise exception using errcode = 'P0001', message = 'Não é possível disponibilizar um pedido em rota sem confirmação de despacho.';
  end if;
  update public.orders
  set driver_id = p_driver_id, assigned_at = case when p_driver_id is null then null else clock_timestamp() end
  where id = p_order_id;
  return p_order_id;
end;
$$;

revoke all on function public.accept_delivery_order(uuid) from public, anon;
grant execute on function public.accept_delivery_order(uuid) to authenticated, service_role;
revoke all on function public.admin_reassign_delivery_order(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_reassign_delivery_order(uuid, uuid) to service_role;

commit;
