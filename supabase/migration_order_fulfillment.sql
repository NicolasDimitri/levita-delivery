-- Parte B: tipo de atendimento, guarda de atribuição, reserva da verificação do código e contestações.
-- Ordem: rode este arquivo ANTES de migration_driver_access.sql e migration_driver_payments.sql.
-- Não altera pagamentos, delivery_history nem saques existentes.
begin;

-- 1. Tipo de atendimento do pedido.
--    delivery = entrega própria da loja; pickup = retirada no balcão (TAKEOUT/DINE_IN/INDOOR);
--    external = entrega feita pela logística do iFood (deliveredBy diferente de MERCHANT).
alter table public.orders
  add column if not exists fulfillment_type text not null default 'delivery';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_fulfillment_type_check' and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders add constraint orders_fulfillment_type_check
      check (fulfillment_type in ('delivery', 'pickup', 'external'));
  end if;
end;
$$;

-- Backfill somente pelo snapshot do iFood. Sem orderType (pedidos antigos) permanece 'delivery'.
update public.orders o
set fulfillment_type = case
  when upper(o.subtotal ->> 'orderType') = 'DELIVERY' then
    case
      when nullif(btrim(o.subtotal -> 'delivery' ->> 'deliveredBy'), '') is null then 'delivery'
      when upper(o.subtotal -> 'delivery' ->> 'deliveredBy') = 'MERCHANT' then 'delivery'
      else 'external'
    end
  else 'pickup'
end
where jsonb_typeof(o.subtotal) = 'object'
  and nullif(btrim(o.subtotal ->> 'orderType'), '') is not null
  and o.fulfillment_type = 'delivery';

create index if not exists orders_fulfillment_type_idx
  on public.orders(fulfillment_type) where fulfillment_type <> 'delivery';

-- 2. Reserva curta da verificação do código de entrega.
--    Adquirida no banco antes da chamada ao iFood, sem transação aberta durante o HTTP.
alter table public.orders
  add column if not exists delivery_verification_token uuid,
  add column if not exists delivery_verification_driver_id uuid,
  add column if not exists delivery_verification_until timestamptz;

create or replace function public.claim_delivery_verification(
  p_order_id uuid,
  p_driver_id uuid,
  p_token uuid,
  p_seconds integer default 60
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  if p_seconds is null or p_seconds < 5 or p_seconds > 120 then
    raise exception using errcode = '22023', message = 'Duração da reserva inválida.';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then return 'not_found'; end if;
  if v_order.fulfillment_type <> 'delivery' then return 'not_delivery'; end if;
  if v_order.status <> 'em_rota' then return 'invalid_status'; end if;
  if v_order.driver_id is distinct from p_driver_id then return 'driver_changed'; end if;
  if exists (select 1 from public.delivery_confirmation_progress where order_id = p_order_id) then
    return 'confirmed';
  end if;
  if v_order.delivery_verification_until is not null
     and v_order.delivery_verification_until > clock_timestamp() then
    return 'busy';
  end if;
  if v_order.delivery_verification_token is not null then
    return 'uncertain';
  end if;
  update public.orders
  set delivery_verification_token = p_token,
      delivery_verification_driver_id = p_driver_id,
      delivery_verification_until = clock_timestamp() + make_interval(secs => p_seconds)
  where id = p_order_id;
  return 'claimed';
end;
$$;

-- Libera a reserva somente se ainda pertencer ao token informado (reprovação inequívoca do código).
create or replace function public.release_delivery_verification(p_order_id uuid, p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.orders
  set delivery_verification_token = null,
      delivery_verification_driver_id = null,
      delivery_verification_until = null
  where id = p_order_id and delivery_verification_token = p_token;
  return found;
end;
$$;

-- Grava o comprovante aceito pelo iFood na mesma linha bloqueada do pedido.
-- Só grava se o token ainda for o da reserva e o entregador não mudou; caso contrário falha com segurança.
create or replace function public.record_delivery_verification_receipt(
  p_order_id uuid,
  p_token uuid,
  p_driver_id uuid,
  p_receipt text,
  p_confirmed_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then return 'not_found'; end if;
  if exists (select 1 from public.delivery_confirmation_progress where order_id = p_order_id) then
    return 'confirmed';
  end if;
  if v_order.delivery_verification_token is distinct from p_token
     or v_order.driver_id is distinct from p_driver_id then
    return 'driver_changed';
  end if;
  insert into public.delivery_confirmation_progress(order_id, driver_id, receipt, confirmed_at)
  values (p_order_id, p_driver_id, p_receipt, p_confirmed_at)
  on conflict (order_id) do nothing;
  update public.orders
  set delivery_verification_token = null,
      delivery_verification_driver_id = null,
      delivery_verification_until = null
  where id = p_order_id;
  return 'recorded';
end;
$$;

revoke all on function public.claim_delivery_verification(uuid, uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.release_delivery_verification(uuid, uuid) from public, anon, authenticated;
revoke all on function public.record_delivery_verification_receipt(uuid, uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_delivery_verification(uuid, uuid, uuid, integer) to service_role;
grant execute on function public.release_delivery_verification(uuid, uuid) to service_role;
grant execute on function public.record_delivery_verification_receipt(uuid, uuid, uuid, text, timestamptz) to service_role;

-- 3. Guarda complementar de atribuição. Vale para RPCs, API service_role e SQL direto.
create or replace function public.guard_order_driver_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.fulfillment_type <> 'delivery'
     and new.fulfillment_type is distinct from old.fulfillment_type then
    new.driver_id := null;
    new.assigned_at := null;
    return new;
  end if;
  if tg_op = 'INSERT' then
    -- Retirada e logística externa nunca entram na fila do entregador, mesmo com apoio fechado.
    if new.fulfillment_type <> 'delivery' then
      new.driver_id := null;
      new.assigned_at := null;
    end if;
    return new;
  end if;

  if new.driver_id is not distinct from old.driver_id then
    return new;
  end if;
  if old.status in ('entregue', 'cancelado') then
    raise exception using errcode = 'P0001',
      message = 'Não é possível trocar o entregador de um pedido finalizado.';
  end if;
  if new.driver_id is not null and new.fulfillment_type <> 'delivery' then
    raise exception using errcode = 'P0001',
      message = 'Pedidos de retirada ou com entrega do iFood não podem ter entregador da loja.';
  end if;
  if exists (
    select 1 from public.delivery_confirmation_progress p
    where p.order_id = new.id and p.driver_id is distinct from new.driver_id
  ) then
    raise exception using errcode = 'P0001',
      message = 'O código de entrega já foi aceito pelo iFood para outro entregador.';
  end if;
  if old.delivery_verification_until is not null
     and old.delivery_verification_until > clock_timestamp()
     and old.delivery_verification_driver_id is distinct from new.driver_id then
    raise exception using errcode = 'P0001',
      message = 'Há uma verificação de código em andamento. Aguarde alguns segundos.';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_order_driver_assignment() from public, anon, authenticated;
drop trigger if exists orders_guard_driver_assignment on public.orders;
-- O nome mantém este trigger depois de assign_new_order_to_support_driver (ordem alfabética).
create trigger orders_guard_driver_assignment
  before insert or update of driver_id, fulfillment_type on public.orders
  for each row execute function public.guard_order_driver_assignment();

-- A decisão de crédito e a leitura da reserva são serializadas com a atualização do pedido.
-- Em resultado incerto não se presume quem entregou, mesmo após expirar a reserva curta.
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
  if v_order.delivery_verification_token is not null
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

-- 4. Contestação manual de pedidos cancelados. Registro local: nada é enviado ao iFood.
create table if not exists public.order_disputes (
  order_id uuid primary key references public.orders(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'reimbursed', 'rejected')),
  reason text,
  reimbursed_amount numeric(10, 2) check (reimbursed_amount is null or reimbursed_amount >= 0),
  notes text,
  opened_by uuid references auth.users(id),
  opened_at timestamptz not null default now(),
  resolved_by uuid references auth.users(id),
  resolved_at timestamptz,
  check ((status = 'reimbursed') = (reimbursed_amount is not null))
);

alter table public.order_disputes enable row level security;
revoke all on public.order_disputes from public, anon, authenticated;
grant select on public.order_disputes to authenticated;
grant all on public.order_disputes to service_role;
drop policy if exists "Admins leem contestações" on public.order_disputes;
create policy "Admins leem contestações" on public.order_disputes
  for select to authenticated using (public.is_admin());

-- 5. Estimativas da loja: ressarcimento confirmado de pedido cancelado entra no repasse estimado.
drop function if exists public.get_weekly_order_estimates(date, date);
create function public.get_weekly_order_estimates(p_start date, p_end date)
returns table (
  id uuid,
  display_id text,
  merchant_id text,
  order_date date,
  date_estimated boolean,
  order_total jsonb,
  payment_pending jsonb,
  benefits_raw jsonb,
  reimbursement numeric,
  fulfillment_type text
)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if public.is_admin() is distinct from true then
    raise exception 'Apenas administradores podem consultar o financeiro' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end <= p_start or p_end - p_start > 7 then
    raise exception 'Período inválido para consulta de pedidos' using errcode = '22023';
  end if;

  return query
  select o.id, o.display_id, o.merchant_id,
    (coalesce((o.subtotal ->> 'createdAt')::timestamptz, o.created_at)
      at time zone 'America/Sao_Paulo')::date,
    o.subtotal ->> 'createdAt' is null,
    case
      when jsonb_typeof(o.subtotal -> 'additionalFees') = 'array' then
        jsonb_set(
          o.subtotal -> 'total',
          '{serviceFees}',
          coalesce((
            select jsonb_agg(fee)
            from jsonb_array_elements(o.subtotal -> 'additionalFees') as fees(fee)
            where lower(btrim(fee ->> 'description')) = 'taxa de serviço'
          ), '[]'::jsonb),
          true
        )
      else jsonb_set(o.subtotal -> 'total', '{serviceFees}', 'null'::jsonb, true)
    end,
    o.payment_raw -> 'pending', o.benefits_raw,
    case when o.status = 'cancelado' then d.reimbursed_amount end,
    o.fulfillment_type
  from public.orders o
  left join public.order_disputes d on d.order_id = o.id
  where (o.status = 'entregue' or (o.status = 'cancelado' and d.status = 'reimbursed'))
    and (coalesce((o.subtotal ->> 'createdAt')::timestamptz, o.created_at)
      at time zone 'America/Sao_Paulo')::date >= p_start
    and (coalesce((o.subtotal ->> 'createdAt')::timestamptz, o.created_at)
      at time zone 'America/Sao_Paulo')::date < p_end
  order by o.id;
end;
$$;

revoke all on function public.get_weekly_order_estimates(date, date) from public, anon;
grant execute on function public.get_weekly_order_estimates(date, date) to authenticated;

drop function if exists public.get_order_settlement_history();
create function public.get_order_settlement_history()
returns table (
  id uuid,
  merchant_id text,
  order_date date,
  date_estimated boolean,
  order_total jsonb,
  payment_pending jsonb,
  benefits_raw jsonb,
  reimbursement numeric,
  fulfillment_type text
)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if public.is_admin() is distinct from true then
    raise exception 'Apenas administradores podem consultar o financeiro' using errcode = '42501';
  end if;

  return query
  select o.id, o.merchant_id,
    (coalesce((o.subtotal ->> 'createdAt')::timestamptz, o.created_at)
      at time zone 'America/Sao_Paulo')::date,
    o.subtotal ->> 'createdAt' is null,
    o.subtotal -> 'total', o.payment_raw -> 'pending', o.benefits_raw,
    case when o.status = 'cancelado' then d.reimbursed_amount end,
    o.fulfillment_type
  from public.orders o
  left join public.order_disputes d on d.order_id = o.id
  where o.status = 'entregue' or (o.status = 'cancelado' and d.status = 'reimbursed')
  order by o.id;
end;
$$;

revoke all on function public.get_order_settlement_history() from public, anon;
grant execute on function public.get_order_settlement_history() to authenticated;

commit;

-- Revisão de legados (somente leitura; não cria nem estorna créditos):
-- select o.id, o.display_id, o.status, o.fulfillment_type, o.driver_id, o.ifood_dispatched_at,
--        h.valor_entrega, h.concluded_at
-- from public.orders o
-- left join public.delivery_history h on h.order_id = o.id
-- where (o.fulfillment_type <> 'delivery' and (h.order_id is not null or o.driver_id is not null))
--    or (o.status = 'cancelado' and o.ifood_dispatched_at is not null and o.driver_id is not null)
-- order by o.created_at desc;
