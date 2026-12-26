-- Apply after support, notifications, confirmation progress, assignment history
-- and the migration adding orders.fulfillment_type. Safe to run again.
begin;

-- The initial default applies only when adding the column, never on a rerun.
alter table public.profiles add column if not exists driver_approved boolean not null default true;
alter table public.profiles alter column driver_approved set default false;
drop policy if exists "signup publico cria perfil de driver" on public.profiles;
revoke insert, update, delete, truncate on public.profiles from public, anon, authenticated;

create or replace function public.create_driver_profile_for_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.raw_user_meta_data ->> 'driver_signup' = 'true' then
    insert into public.profiles (id, role, driver_approved, name, phone, pix_key)
    values (new.id, 'driver', false,
      coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
        nullif(split_part(coalesce(new.email, ''), '@', 1), ''), 'Entregador'),
      nullif(trim(new.raw_user_meta_data ->> 'phone'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'pix_key'), ''))
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.create_driver_profile_for_new_user() from public, anon, authenticated;
drop trigger if exists create_driver_profile_after_signup on auth.users;
create trigger create_driver_profile_after_signup after insert on auth.users
for each row execute function public.create_driver_profile_for_new_user();

create or replace function public.approve_driver(p_driver_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Somente administradores podem aprovar cadastros.';
  end if;
  update public.profiles set driver_approved = true
  where id = p_driver_id and role = 'driver' and not driver_approved;
  if not found then raise exception 'Cadastro não encontrado ou já aprovado.'; end if;
end;
$$;
revoke all on function public.approve_driver(uuid) from public, anon;
grant execute on function public.approve_driver(uuid) to authenticated;

create or replace function public.is_approved_driver()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles
    where id = auth.uid() and role = 'driver' and driver_approved);
$$;
revoke all on function public.is_approved_driver() from public, anon;
grant execute on function public.is_approved_driver() to authenticated, service_role;

-- RLS cannot hide individual columns. Keep the original admin policies, but
-- require admin even if a legacy permissive policy is still installed.
do $$
declare t text;
begin
  foreach t in array array['orders','order_items','order_item_additions','delivery_history',
      'withdrawals','driver_balance_adjustments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon', t);
    execute format('revoke truncate on public.%I from authenticated', t);
    execute format('drop policy if exists admin_direct_access on public.%I', t);
    execute format('create policy admin_direct_access on public.%I as restrictive for all
      to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
  foreach t in array array['withdrawal_requests','withdrawal_request_items'] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke all on public.%I from public, anon, authenticated', t);
    end if;
  end loop;
end;
$$;
drop policy if exists "driver ve seus pedidos" on public.orders;
drop policy if exists "driver ve pedidos disponiveis" on public.orders;
drop policy if exists "driver ve itens dos seus pedidos" on public.order_items;
drop policy if exists "driver ve itens de pedidos disponiveis" on public.order_items;
drop policy if exists "driver ve adicionais dos seus pedidos" on public.order_item_additions;
drop policy if exists "driver ve seu proprio historico" on public.delivery_history;
drop policy if exists "driver ve seus ajustes de saldo" on public.driver_balance_adjustments;
drop policy if exists "driver ve seus proprios saques" on public.withdrawals;

create or replace function public.get_driver_orders()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'display_id', o.display_id, 'status', o.status,
    'customer_name', o.customer_name, 'street', o.street, 'street_number', o.street_number,
    'neighborhood', o.neighborhood, 'city', o.city, 'state', o.state, 'postal_code', o.postal_code,
    'complement', o.complement, 'reference', o.reference, 'route_label', o.route_label,
    'manual_navigation_address', o.manual_navigation_address,
    'latitude', o.latitude, 'longitude', o.longitude,
    'route_latitude', o.route_latitude, 'route_longitude', o.route_longitude,
    'delivery_date_time', o.delivery_date_time, 'order_created_at', o.subtotal ->> 'createdAt',
    'ifood_dispatching_at', o.ifood_dispatching_at, 'ifood_dispatched_at', o.ifood_dispatched_at,
    'customer_phone', jsonb_build_object(
      'number', o.subtotal #>> '{customer,phone,number}',
      'localizer', o.subtotal #>> '{customer,phone,localizer}',
      'localizerExpiration', o.subtotal #>> '{customer,phone,localizerExpiration}'),
    'payment_category', o.payment_category,
    'total_value', case when o.payment_category <> 'online' then o.total_value end,
    'payment_raw', jsonb_build_object('pending', o.payment_raw -> 'pending', 'methods', (
      select coalesce(jsonb_agg(jsonb_build_object('type', m ->> 'type', 'method', m ->> 'method',
        'cash', jsonb_build_object('changeFor', m #> '{cash,changeFor}'))), '[]'::jsonb)
      from jsonb_array_elements(case when jsonb_typeof(o.payment_raw -> 'methods') = 'array'
        then o.payment_raw -> 'methods' else '[]'::jsonb end) m
      where upper(m ->> 'type') = 'OFFLINE')),
    'benefits_value', o.benefits_value, 'benefits_raw', (
      select coalesce(jsonb_agg(jsonb_build_object('value', b -> 'value', 'sponsorshipValues', (
        select jsonb_agg(jsonb_build_object('name', s ->> 'name', 'value', s -> 'value'))
        from jsonb_array_elements(case when jsonb_typeof(b -> 'sponsorshipValues') = 'array'
          then b -> 'sponsorshipValues' else '[]'::jsonb end) s
        where s ->> 'name' in ('MERCHANT','IFOOD')))), '[]'::jsonb)
      from jsonb_array_elements(case when jsonb_typeof(o.benefits_raw) = 'array'
        then o.benefits_raw else '[]'::jsonb end) b),
    'order_items', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'name', i.name, 'quantity', i.quantity) order by i.id), '[]'::jsonb)
      from public.order_items i where i.order_id = o.id)
  ) order by o.assigned_at, o.id), '[]'::jsonb)
  from public.orders o
  where (select public.is_approved_driver()) and o.driver_id = auth.uid()
    and o.fulfillment_type = 'delivery' and o.status in ('recebido','em_preparo','pronto','em_rota');
$$;
revoke all on function public.get_driver_orders() from public, anon;
grant execute on function public.get_driver_orders() to authenticated;

-- Keep the return signature used by the directions and metadata RPCs.
create or replace function public.get_available_delivery_orders()
returns table (id uuid, display_id text, customer_name text, street text, street_number text,
  neighborhood text, route_address text, status text, order_items jsonb)
language sql stable security definer set search_path = '' as $$
  select o.id, o.display_id, o.customer_name, o.street, o.street_number, o.neighborhood,
    null::text, o.status, (select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'name', i.name, 'quantity', i.quantity) order by i.id), '[]'::jsonb)
      from public.order_items i where i.order_id = o.id)
  from public.orders o
  where (select public.is_approved_driver()) and o.fulfillment_type = 'delivery'
    and o.driver_id is null and o.ifood_dispatching_at is null
    and ((o.status in ('recebido','em_preparo','pronto') and o.ifood_dispatched_at is null)
      or (o.status = 'em_rota' and o.ifood_dispatched_at is not null))
    and not exists (select 1 from public.delivery_confirmation_progress c where c.order_id = o.id)
  order by o.created_at;
$$;
revoke all on function public.get_available_delivery_orders() from public, anon;
grant execute on function public.get_available_delivery_orders() to authenticated, service_role;

create or replace function public.accept_delivery_order(p_order_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.profiles where id = auth.uid() and role = 'driver' and driver_approved for share;
  if not found then raise exception 'Somente entregadores aprovados podem aceitar pedidos.'; end if;
  update public.orders set driver_id = auth.uid(), assigned_at = clock_timestamp()
  where id = p_order_id and fulfillment_type = 'delivery' and driver_id is null
    and ifood_dispatching_at is null
    and ((status in ('recebido','em_preparo','pronto') and ifood_dispatched_at is null)
      or (status = 'em_rota' and ifood_dispatched_at is not null))
    and not exists (select 1 from public.delivery_confirmation_progress c where c.order_id = p_order_id);
  if not found then raise exception 'Este pedido já foi aceito ou não está mais disponível.'; end if;
  return p_order_id;
end;
$$;
revoke all on function public.accept_delivery_order(uuid) from public, anon;
grant execute on function public.accept_delivery_order(uuid) to authenticated, service_role;

create or replace function public.assign_new_order_to_support_driver()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_driver_id uuid;
begin
  if new.fulfillment_type = 'delivery' and new.driver_id is null
     and new.status in ('recebido','em_preparo','pronto','em_rota') then
    select driver_id into v_driver_id from public.delivery_support_settings
      where id and not is_open for share;
    perform 1 from public.profiles where id = v_driver_id and role = 'driver' and driver_approved for share;
    if found then
      new.driver_id := v_driver_id;
      new.assigned_at := clock_timestamp();
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.assign_new_order_to_support_driver() from public, anon, authenticated;

-- Check approval after the fulfillment migration's orders_guard_driver_assignment
-- has handled non-deliveries and protected orders being confirmed.
create or replace function public.check_delivery_driver()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.driver_id is not null then
    perform 1 from public.profiles where id = new.driver_id and role = 'driver' and driver_approved for share;
    if not found then raise exception 'Selecione um entregador aprovado.'; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.check_delivery_driver() from public, anon, authenticated;
drop trigger if exists validate_approved_driver on public.orders;
create trigger validate_approved_driver before insert or update of driver_id on public.orders
for each row execute function public.check_delivery_driver();
drop trigger if exists check_delivery_driver on public.delivery_support_settings;
create trigger check_delivery_driver before insert or update on public.delivery_support_settings
for each row execute function public.check_delivery_driver();

create or replace function public.admin_reassign_delivery_order(p_order_id uuid, p_driver_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = p_order_id and fulfillment_type = 'delivery' for update;
  if not found then raise exception 'Entrega própria não encontrada.'; end if;
  if v_order.status in ('entregue','cancelado') then
    raise exception 'Não é possível trocar o entregador de um pedido finalizado.';
  end if;
  if v_order.ifood_dispatching_at is not null then
    raise exception 'Aguarde a confirmação do despacho antes de alterar o entregador.';
  end if;
  if exists (select 1 from public.delivery_confirmation_progress
      where order_id = p_order_id and driver_id is distinct from p_driver_id) then
    raise exception 'A confirmação de entrega já foi iniciada.';
  end if;
  if p_driver_id is null and (v_order.ifood_dispatched_at is not null) <> (v_order.status = 'em_rota') then
    raise exception 'Aguarde a confirmação do despacho antes de disponibilizar o pedido.';
  end if;
  update public.orders set driver_id = p_driver_id,
    assigned_at = case when p_driver_id is not null then clock_timestamp() end
    where id = p_order_id;
  return p_order_id;
end;
$$;
revoke all on function public.admin_reassign_delivery_order(uuid,uuid) from public, anon, authenticated;
grant execute on function public.admin_reassign_delivery_order(uuid,uuid) to service_role;

create or replace function public.begin_driver_order_dispatch(p_order_id uuid, p_driver_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
  v_dispatching_at timestamptz;
begin
  perform 1 from public.profiles where id = p_driver_id and role = 'driver' and driver_approved for share;
  if not found then raise exception 'Entregador inválido.'; end if;
  select * into v_order from public.orders where id = p_order_id and fulfillment_type = 'delivery' for update;
  if not found then raise exception 'Entrega própria não encontrada.'; end if;
  if v_order.driver_id is distinct from p_driver_id then raise exception 'Este pedido não está atribuído a você.'; end if;
  if v_order.status <> 'pronto' then raise exception 'O pedido ainda não está pronto.'; end if;
  if v_order.ifood_dispatched_at is not null then return jsonb_build_object('status','already_requested'); end if;
  if v_order.ifood_dispatching_at is not null then return jsonb_build_object('status','in_progress'); end if;
  v_dispatching_at := clock_timestamp();
  update public.orders set ifood_dispatching_at = v_dispatching_at where id = p_order_id;
  return jsonb_build_object('status','started','token',v_dispatching_at);
end;
$$;
revoke all on function public.begin_driver_order_dispatch(uuid,uuid) from public, anon, authenticated;
grant execute on function public.begin_driver_order_dispatch(uuid,uuid) to service_role;

-- Realtime must not deliver raw order or ledger rows to drivers. Notify the
-- previous and current driver privately, and invalidate the available pool
-- without publishing any customer or order identifier.
drop policy if exists "driver consulta suas notificacoes de pedidos" on public.driver_order_notifications;
create policy "driver consulta suas notificacoes de pedidos" on public.driver_order_notifications
  for select to authenticated using (driver_id = auth.uid() and public.is_approved_driver());
create table if not exists public.available_order_notifications (
  id boolean primary key default true check (id),
  revision bigint not null default 0
);
alter table public.available_order_notifications enable row level security;
revoke all on public.available_order_notifications from public, anon, authenticated;
grant select on public.available_order_notifications to authenticated;
drop policy if exists approved_read on public.available_order_notifications;
create policy approved_read on public.available_order_notifications for select to authenticated
  using (public.is_approved_driver());

create or replace function public.notify_driver_order_assignment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_driver_id uuid;
begin
  if tg_op = 'UPDATE' and new is not distinct from old then return null; end if;
  if tg_table_name = 'orders' then
    if (tg_op <> 'DELETE' and new.fulfillment_type = 'delivery' and new.driver_id is null)
        or (tg_op <> 'INSERT' and old.fulfillment_type = 'delivery' and old.driver_id is null) then
      insert into public.available_order_notifications as n (id) values (true)
        on conflict (id) do update set revision = n.revision + 1;
    end if;
  end if;
  for v_driver_id in
    select distinct id from (values (new.driver_id), (old.driver_id)) drivers(id)
    where id is not null order by id
  loop
    insert into public.driver_order_notifications as n (driver_id) values (v_driver_id)
      on conflict (driver_id) do update set revision = n.revision + 1;
  end loop;
  return null;
end;
$$;
revoke all on function public.notify_driver_order_assignment() from public, anon, authenticated;
drop trigger if exists notify_driver_order_assignment on public.orders;
create trigger notify_driver_order_assignment after insert or update or delete on public.orders
for each row execute function public.notify_driver_order_assignment();

do $$
declare t text;
begin
  foreach t in array array['profiles','orders','driver_order_notifications','available_order_notifications',
      'withdrawals','driver_balance_adjustments','delivery_history'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;
commit;
