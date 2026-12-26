-- Apply after migration_order_fulfillment.sql, migration_driver_access.sql and migration_driver_payments.sql.
begin;

alter table public.orders
  add column if not exists delivery_credit_manual_required boolean not null default false;

create or replace function public.guard_manual_delivery_credit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.delivery_credit_manual_required and not new.delivery_credit_manual_required then
    raise exception 'O bloqueio de repasse automático após revisão não pode ser removido.';
  end if;
  return new;
end;
$$;
drop trigger if exists orders_guard_manual_delivery_credit on public.orders;
create trigger orders_guard_manual_delivery_credit
  before update of delivery_credit_manual_required on public.orders
  for each row execute function public.guard_manual_delivery_credit();

create table if not exists public.delivery_verification_resolutions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  resolved_by uuid not null references public.profiles(id),
  verification_driver_id uuid references public.profiles(id),
  assigned_driver_id uuid references public.profiles(id),
  order_status text not null,
  verification_until timestamptz not null,
  reason text not null check (length(btrim(reason)) between 5 and 500),
  resolved_at timestamptz not null default clock_timestamp()
);
alter table public.delivery_verification_resolutions enable row level security;
revoke all on public.delivery_verification_resolutions from public, anon, authenticated;
grant select on public.delivery_verification_resolutions to authenticated;
drop policy if exists "admin consulta resolucoes de verificacao" on public.delivery_verification_resolutions;
create policy "admin consulta resolucoes de verificacao"
  on public.delivery_verification_resolutions for select to authenticated
  using (public.is_admin());

-- A ação não declara o resultado do iFood e nunca autoriza crédito automático.
create or replace function public.resolve_uncertain_delivery_verification(
  p_order_id uuid, p_expected_token uuid, p_reason text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
begin
  if public.is_admin() is distinct from true then
    raise exception 'Apenas administradores podem revisar confirmações.' using errcode = '42501';
  end if;
  if p_reason is null or length(btrim(p_reason)) not between 5 and 500 then
    raise exception 'Descreva a apuração em 5 a 500 caracteres.' using errcode = '22023';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or p_expected_token is null or v_order.delivery_verification_token is distinct from p_expected_token then
    raise exception 'A verificação mudou. Atualize o pedido antes de revisar.';
  end if;
  if v_order.delivery_verification_until is null or v_order.delivery_verification_until > clock_timestamp() then
    raise exception 'Aguarde o fim da reserva antes de revisar.';
  end if;
  if exists (select 1 from public.delivery_confirmation_progress where order_id = p_order_id) then
    raise exception 'Já existe um comprovante. Atualize o pedido antes de revisar.';
  end if;

  insert into public.delivery_verification_resolutions
    (order_id, resolved_by, verification_driver_id, assigned_driver_id, order_status, verification_until, reason)
  values
    (p_order_id, auth.uid(), v_order.delivery_verification_driver_id, v_order.driver_id,
     v_order.status, v_order.delivery_verification_until, btrim(p_reason));
  update public.orders set delivery_verification_token = null,
    delivery_verification_driver_id = null, delivery_verification_until = null,
    delivery_credit_manual_required = true
  where id = p_order_id;
end;
$$;
revoke all on function public.resolve_uncertain_delivery_verification(uuid, uuid, text) from public, anon;
grant execute on function public.resolve_uncertain_delivery_verification(uuid, uuid, text) to authenticated;

-- O bloqueio por revisão permanece mesmo depois de outra verificação ou webhook CON/CAN.
create or replace function public.record_dispatched_driver_earning(p_order_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then return 'not_found'; end if;
  if v_order.status not in ('entregue', 'cancelado')
     or v_order.fulfillment_type <> 'delivery' or v_order.driver_id is null
     or v_order.ifood_dispatched_at is null then return 'skipped'; end if;
  if v_order.delivery_credit_manual_required or v_order.delivery_verification_token is not null
     or exists (select 1 from public.delivery_confirmation_progress p
       where p.order_id = p_order_id and p.driver_id is distinct from v_order.driver_id) then
    return 'uncertain';
  end if;
  insert into public.delivery_history(order_id, driver_id, valor_entrega)
    values (p_order_id, v_order.driver_id, null)
    on conflict (order_id) do nothing;
  if exists (select 1 from public.delivery_history h
    where h.order_id = p_order_id and h.driver_id is distinct from v_order.driver_id) then
    return 'driver_changed';
  end if;
  return 'recorded';
end;
$$;
revoke all on function public.record_dispatched_driver_earning(uuid) from public, anon, authenticated;
grant execute on function public.record_dispatched_driver_earning(uuid) to service_role;

commit;
