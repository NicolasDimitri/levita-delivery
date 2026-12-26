-- Disposable database only. Apply both driver migrations first.
begin;
insert into auth.users(id) values
  ('c0000000-0000-0000-0000-000000000001'),
  ('c0000000-0000-0000-0000-000000000002'),
  ('c0000000-0000-0000-0000-000000000003');
insert into public.profiles(id, role, name, driver_approved) values
  ('c0000000-0000-0000-0000-000000000001','admin','Admin',false),
  ('c0000000-0000-0000-0000-000000000002','driver','Ana',true),
  ('c0000000-0000-0000-0000-000000000003','driver','Bia',true);
insert into public.orders(ifood_order_id,merchant_id,customer_name,payment_category,driver_id,status,display_id,ifood_dispatched_at)
select 'pay-test-' || n,'test','Cliente','online','c0000000-0000-0000-0000-000000000002','entregue',n::text,now()
from generate_series(1,1002) n;
insert into public.delivery_history(driver_id, order_id, valor_entrega)
select driver_id, id, case when display_id <> '1002' then 1.01 end
from public.orders where driver_id = 'c0000000-0000-0000-0000-000000000002';
insert into public.withdrawals(driver_id, valor)
select 'c0000000-0000-0000-0000-000000000002', 0.01 from generate_series(1,1001);
insert into public.driver_balance_adjustments(driver_id, amount, reason, created_by)
select 'c0000000-0000-0000-0000-000000000002', case when n % 2 = 1 then 0.01 else -0.01 end,
  'legado', 'c0000000-0000-0000-0000-000000000001' from generate_series(1,1001) n;
set local role authenticated;
select set_config('request.jwt.claim.sub','c0000000-0000-0000-0000-000000000001',true);
do $$
declare
  d uuid := 'c0000000-0000-0000-0000-000000000002';
  k uuid := gen_random_uuid();
  payment uuid;
  amount numeric;
  summary jsonb;
  cursor_row record;
begin
  assert not has_table_privilege('authenticated','public.withdrawals','INSERT, UPDATE, DELETE');
  assert not has_table_privilege('authenticated','public.driver_balance_adjustments','INSERT, UPDATE, DELETE');
  perform public.adjust_driver_balance(d, 2.50, 'crédito');
  perform public.adjust_driver_balance(d, -3.01, 'desconto');
  select value into summary from jsonb_array_elements(public.get_driver_balances()) where value ->> 'driver_id' = d::text;
  assert (summary ->> 'balance')::numeric = 1000.50 and (summary ->> 'withdrawn')::numeric = 10.01;
  assert jsonb_array_length(summary -> 'pending') = 1 and summary ->> 'pending_count' = '1';
  assert (select count(*) from public.get_driver_deliveries(d)) = 31;
  select * into cursor_row from public.get_driver_deliveries(d) offset 29 limit 1;
  assert not exists (select 1 from public.get_driver_deliveries(d, cursor_row.concluded_at, cursor_row.order_id)
    where order_id >= cursor_row.order_id);
  foreach amount in array array[0, -1, 1000.501, 1000, 'NaN'::numeric, null] loop
    begin
      perform public.pay_driver(d, amount, k);
      assert false, 'Pagamento inválido';
    exception when raise_exception then null; end;
  end loop;
  payment := public.pay_driver(d, 1000.50, k);
  assert payment = public.pay_driver(d, 1000.50, k);
  begin
    perform public.pay_driver('c0000000-0000-0000-0000-000000000003', 1000.50, k);
    assert false, 'Chave compartilhada entre entregadores';
  exception when raise_exception then
    assert sqlerrm = 'Chave já usada em outro pagamento.';
  end;
  assert (select count(*) from public.withdrawals where driver_id = d) = 1002;
  assert exists (select 1 from public.withdrawals where id = payment and paid_by = auth.uid());
  assert (select count(*) from public.driver_balance_adjustments where driver_id = d and created_by = auth.uid() and reason <> 'legado') = 2;
  begin
    perform public.pay_driver(d, 1000.50, gen_random_uuid());
    assert false, 'Segundo pagamento do mesmo saldo';
  exception when raise_exception then null; end;
  perform public.adjust_driver_balance(d, -7, 'desconto após pagamento');
  begin
    perform public.pay_driver(d, 1, k);
    assert false, 'Reutilização da chave com valor diferente';
  exception when raise_exception then null; end;
end;
$$;
select set_config('request.jwt.claim.sub','c0000000-0000-0000-0000-000000000002',true);
do $$
declare summary jsonb := public.get_driver_balances();
begin
  assert jsonb_array_length(summary) = 1 and (summary #>> '{0,balance}')::numeric = -7;
  assert summary #>> '{0,pending_count}' = '1' and summary #>> '{0,pending}' is null;
  assert not exists (select 1 from public.withdrawals) and not exists (select 1 from public.delivery_history);
  assert not exists (select 1 from public.driver_balance_adjustments);
  assert exists (select 1 from public.driver_order_notifications where driver_id = auth.uid() and revision > 2004);
  assert not exists (select 1 from public.get_driver_deliveries('c0000000-0000-0000-0000-000000000003'));
  begin
    perform public.adjust_driver_balance(auth.uid(), 1, 'teste');
    assert false, 'Autoajuste';
  exception when raise_exception then null; end;
  begin
    perform public.pay_driver(auth.uid(), 1, gen_random_uuid());
    assert false, 'Autopagamento';
  exception when raise_exception then null; end;
end;
$$;
reset role;
update public.delivery_history set valor_entrega = 9
where driver_id = 'c0000000-0000-0000-0000-000000000002' and valor_entrega is null;
set local role authenticated;
do $$
begin
  assert (public.get_driver_balances() #>> '{0,balance}')::numeric = 2;
  assert public.get_driver_balances() #>> '{0,pending_count}' = '0';
end;
$$;
rollback;
