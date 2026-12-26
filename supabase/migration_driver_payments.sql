-- After migration_driver_access.sql and migration_driver_route_earnings.sql.
begin;

drop function if exists public.driver_available_balance(uuid);
alter table public.withdrawals add column if not exists idempotency_key uuid;
create unique index if not exists withdrawals_idempotency_key_idx on public.withdrawals(idempotency_key);
revoke insert, update, delete, truncate on public.withdrawals, public.driver_balance_adjustments,
  public.delivery_history from public, anon, authenticated;
drop policy if exists "admin registra ajustes de saldo" on public.driver_balance_adjustments;
drop policy if exists "admin acesso total a withdrawals" on public.withdrawals;
drop policy if exists admin_read_withdrawals on public.withdrawals;
create policy admin_read_withdrawals on public.withdrawals for select to authenticated using (public.is_admin());

-- All changes, including background calculation of a previously pending ride,
-- use the same per-driver lock as the read/compare/insert payment transaction.
create or replace function public.lock_driver_ledger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.profiles where id in (old.driver_id, new.driver_id) order by id for update;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.lock_driver_ledger() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['withdrawals','driver_balance_adjustments','delivery_history'] loop
    execute format('drop trigger if exists lock_driver_ledger on public.%I', t);
    execute format('create trigger lock_driver_ledger before insert or update or delete on public.%I
      for each row execute function public.lock_driver_ledger()', t);
    execute format('drop trigger if exists notify_driver_balance on public.%I', t);
    execute format('create trigger notify_driver_balance after insert or update or delete on public.%I
      for each row execute function public.notify_driver_order_assignment()', t);
  end loop;
end;
$$;

-- One definition of the balance. Never join line items to one another or
-- round-trip the ledger through the PostgREST row limit.
create or replace function public.driver_balance_totals(p_driver_id uuid)
returns table (balance numeric, withdrawn numeric, pending_count bigint)
language sql stable set search_path = '' as $$
  select h.earned + a.adjustments - w.paid, w.paid, h.pending
  from (select coalesce(sum(valor_entrega), 0) earned, count(*) filter (where valor_entrega is null) pending
        from public.delivery_history where driver_id = p_driver_id) h,
       (select coalesce(sum(amount), 0) adjustments from public.driver_balance_adjustments where driver_id = p_driver_id) a,
       (select coalesce(sum(valor), 0) paid from public.withdrawals where driver_id = p_driver_id) w;
$$;
revoke all on function public.driver_balance_totals(uuid) from public, anon, authenticated;

create or replace function public.get_driver_balances()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'driver_id', p.id, 'balance', b.balance, 'withdrawn', b.withdrawn, 'pending_count', b.pending_count,
    'pending', case when public.is_admin() then (
      select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'order_id', h.order_id,
        'display_id', o.display_id, 'route_error', h.route_error) order by h.concluded_at desc), '[]'::jsonb)
      from public.delivery_history h left join public.orders o on o.id = h.order_id
      where h.driver_id = p.id and h.valor_entrega is null) end,
    'adjustments', (
      select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'amount', a.amount, 'reason', a.reason,
        'created_at', a.created_at) order by a.created_at desc, a.id desc), '[]'::jsonb)
      from public.driver_balance_adjustments a where a.driver_id = p.id),
    'withdrawals', (
      select coalesce(jsonb_agg(to_jsonb(w) order by w.paid_at desc, w.id desc), '[]'::jsonb)
      from (select id, valor, paid_at from public.withdrawals where driver_id = p.id
            order by paid_at desc, id desc limit 20) w)
  )), '[]'::jsonb)
  from public.profiles p cross join lateral public.driver_balance_totals(p.id) b
  where p.role = 'driver' and p.driver_approved and (p.id = auth.uid() or (select public.is_admin()));
$$;
revoke all on function public.get_driver_balances() from public, anon;
grant execute on function public.get_driver_balances() to authenticated;

-- Stable keyset pages. The 31st row signals another page, including when
-- multiple deliveries have the same timestamp. Never return customer data.
create or replace function public.get_driver_deliveries(
  p_driver_id uuid, p_before timestamptz default null, p_before_id uuid default null
)
returns table (order_id uuid, display_id text, concluded_at timestamptz, valor_entrega numeric)
language sql stable security definer set search_path = '' as $$
  select o.id, o.display_id, coalesce(h.concluded_at, o.delivered_at, o.created_at), h.valor_entrega
  from public.orders o left join public.delivery_history h on h.order_id = o.id
  where ((select public.is_admin()) or (p_driver_id = auth.uid() and (select public.is_approved_driver())))
    -- Keep legacy credits even if a historical order was later classified as pickup.
    and (h.driver_id = p_driver_id or (h.id is null and o.fulfillment_type = 'delivery'
      and o.driver_id = p_driver_id and o.status = 'entregue'))
    and (p_before is null or (coalesce(h.concluded_at, o.delivered_at, o.created_at), o.id) < (p_before, p_before_id))
  order by 3 desc, o.id desc limit 31;
$$;
revoke all on function public.get_driver_deliveries(uuid,timestamptz,uuid) from public, anon;
grant execute on function public.get_driver_deliveries(uuid,timestamptz,uuid) to authenticated;

create or replace function public.pay_driver(p_driver_id uuid, p_expected_amount numeric, p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_previous public.withdrawals%rowtype;
  v_balance numeric;
  v_id uuid;
begin
  if not public.is_admin() then raise exception 'Somente administradores podem registrar pagamentos.'; end if;
  if p_idempotency_key is null or p_expected_amount is null
     or not (p_expected_amount > 0 and p_expected_amount <= 99999999.99)
     or round(p_expected_amount, 2) <> p_expected_amount then
    raise exception 'Informe a chave e o valor positivo em centavos exatos.';
  end if;
  perform 1 from public.profiles where id = p_driver_id and role = 'driver' and driver_approved for update;
  if not found then raise exception 'Entregador não aprovado ou inexistente.'; end if;
  select * into v_previous from public.withdrawals where idempotency_key = p_idempotency_key;
  if found then
    if v_previous.driver_id <> p_driver_id or v_previous.valor <> p_expected_amount
       or v_previous.paid_by is distinct from auth.uid() then
      raise exception 'Chave já usada em outro pagamento.';
    end if;
    return v_previous.id;
  end if;
  select balance into strict v_balance from public.driver_balance_totals(p_driver_id);
  if v_balance is distinct from p_expected_amount then
    raise exception 'O saldo mudou. Confira o saldo atualizado antes de registrar o pagamento.';
  end if;
  insert into public.withdrawals(driver_id, valor, paid_by, idempotency_key)
    values (p_driver_id, v_balance, auth.uid(), p_idempotency_key)
    on conflict (idempotency_key) do nothing returning id into v_id;
  if v_id is null then
    select * into strict v_previous from public.withdrawals where idempotency_key = p_idempotency_key;
    if v_previous.driver_id <> p_driver_id or v_previous.valor <> p_expected_amount
       or v_previous.paid_by is distinct from auth.uid() then
      raise exception 'Chave já usada em outro pagamento.';
    end if;
    return v_previous.id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.pay_driver(uuid,numeric,uuid) from public, anon;
grant execute on function public.pay_driver(uuid,numeric,uuid) to authenticated;

create or replace function public.adjust_driver_balance(p_driver_id uuid, p_amount numeric, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.is_admin() then raise exception 'Somente administradores podem registrar ajustes.'; end if;
  if p_amount is null or not (abs(p_amount) between 0.01 and 99999999.99) or round(p_amount, 2) <> p_amount
     or p_reason is null or length(trim(p_reason)) not between 1 and 300 then
    raise exception 'Informe um valor válido e o motivo do ajuste.';
  end if;
  perform 1 from public.profiles where id = p_driver_id and role = 'driver' and driver_approved for update;
  if not found then raise exception 'Entregador não aprovado ou inexistente.'; end if;
  insert into public.driver_balance_adjustments(driver_id, amount, reason, created_by)
    values (p_driver_id, p_amount, trim(p_reason), auth.uid()) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.adjust_driver_balance(uuid,numeric,text) from public, anon;
grant execute on function public.adjust_driver_balance(uuid,numeric,text) to authenticated;
commit;
