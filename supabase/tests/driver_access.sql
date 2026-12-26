-- Disposable database only. Apply both driver migrations first.
begin;
insert into auth.users(id, raw_user_meta_data) values
  ('b0000000-0000-0000-0000-000000000001', '{}'),
  ('b0000000-0000-0000-0000-000000000002', '{"driver_signup":true,"role":"admin","driver_approved":true}'),
  ('b0000000-0000-0000-0000-000000000003', '{}');
insert into public.profiles(id, role, name, driver_approved) values
  ('b0000000-0000-0000-0000-000000000001','admin','Admin',false),
  ('b0000000-0000-0000-0000-000000000003','driver','Outro',true);

-- A support driver can become invalid after the support setting was changed.
update public.delivery_support_settings set is_open = false, driver_id = 'b0000000-0000-0000-0000-000000000003';
update public.profiles set driver_approved = false where id = 'b0000000-0000-0000-0000-000000000003';
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category, subtotal, payment_raw)
values ('b1000000-0000-0000-0000-000000000001','access-test-1','test','Cliente','dinheiro',
  '{"createdAt":"2026-12-01T10:00:00Z","secret":"private","customer":{"phone":{"number":"08001234567","localizer":"0001","extra":"private"}}}',
  '{"pending":10,"methods":[{"type":"OFFLINE","method":"CASH","cash":{"changeFor":50},"extra":"private"}]}');
insert into public.order_items(order_id, name, quantity, unit_price)
values ('b1000000-0000-0000-0000-000000000001', 'Item', 2, 50);
update public.delivery_support_settings set is_open = true, driver_id = null;

set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-0000-0000-000000000002',true);
do $$
begin
  assert exists (select 1 from public.profiles where id = auth.uid() and role = 'driver' and not driver_approved);
  assert not exists (select 1 from public.profiles where id <> auth.uid());
  assert not has_table_privilege('authenticated', 'public.profiles', 'INSERT, UPDATE, DELETE');
  assert not has_function_privilege('authenticated', 'public.admin_reassign_delivery_order(uuid,uuid)', 'EXECUTE');
  assert not exists (select 1 from public.get_available_delivery_orders());
  assert not exists (select 1 from public.get_available_order_metadata());
  assert not exists (select 1 from public.available_order_notifications);
  assert not has_function_privilege('anon', 'public.get_driver_orders()', 'EXECUTE')
     and not has_function_privilege('anon', 'public.get_driver_balances()', 'EXECUTE');
  assert not has_function_privilege('authenticated','public.driver_balance_totals(uuid)','EXECUTE');
  assert public.get_driver_orders() = '[]'::jsonb and public.get_driver_balances() = '[]'::jsonb;
  begin
    perform public.approve_driver(auth.uid());
    assert false, 'Autoaprovação';
  exception when raise_exception then null; end;
  begin
    perform public.accept_delivery_order('b1000000-0000-0000-0000-000000000001');
    assert false, 'Aceite sem aprovação';
  exception when raise_exception then null; end;
end;
$$;
reset role;
do $$
begin
  begin
    perform public.admin_reassign_delivery_order('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002');
    assert false, 'Atribuição a pendente';
  exception when raise_exception then null; end;
end;
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-0000-0000-000000000001',true);
do $$
begin
  assert exists (select 1 from public.orders where ifood_order_id = 'access-test-1' and driver_id is null and subtotal ? 'secret');
  begin
    perform public.set_delivery_support(false, 'b0000000-0000-0000-0000-000000000002');
    assert false, 'Apoio com pendente';
  exception when raise_exception then null; end;
end;
$$;
select public.approve_driver('b0000000-0000-0000-0000-000000000002');
select public.set_delivery_support(false,'b0000000-0000-0000-0000-000000000002');
reset role;
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category, fulfillment_type) values
  ('b1000000-0000-0000-0000-000000000002','access-test-2','test','Cliente','online','pickup'),
  ('b1000000-0000-0000-0000-000000000003','access-test-3','test','Cliente','online','external');
do $$
begin
  assert not exists (select 1 from public.orders where ifood_order_id in ('access-test-2','access-test-3') and driver_id is not null);
  begin
    perform public.admin_reassign_delivery_order('b1000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-000000000002');
    assert false, 'Atribuição de retirada';
  exception when raise_exception then null; end;
end;
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-0000-0000-000000000002',true);
do $$
declare v_order jsonb;
begin
  assert not exists (select 1 from public.get_available_order_metadata() where id in (
    'b1000000-0000-0000-0000-000000000002','b1000000-0000-0000-0000-000000000003'));
  assert exists (select 1 from public.available_order_notifications);
  select to_jsonb(a) into v_order from public.get_available_delivery_orders() a where id = 'b1000000-0000-0000-0000-000000000001';
  assert v_order ->> 'customer_name' = 'Cliente' and not (v_order ?| array['subtotal','customer_phone','payment_raw']);
  begin
    perform public.accept_delivery_order('b1000000-0000-0000-0000-000000000003');
    assert false, 'Aceite de entrega externa';
  exception when raise_exception then null; end;
  perform public.accept_delivery_order('b1000000-0000-0000-0000-000000000001');
  assert not exists (select 1 from public.orders) and not exists (select 1 from public.order_items);
  v_order := public.get_driver_orders() -> 0;
  assert v_order #>> '{customer_phone,localizer}' = '0001' and v_order ->> 'order_created_at' = '2026-12-01T10:00:00Z';
  assert v_order #>> '{payment_raw,pending}' = '10' and v_order #>> '{payment_raw,methods,0,cash,changeFor}' = '50';
  assert v_order #>> '{order_items,0,quantity}' = '2';
  assert not (v_order ?| array['subtotal','delivery_code_confirmado','ifood_customer_id'])
    and v_order::text not like '%private%' and v_order::text not like '%unit_price%';
end;
$$;
reset role;
insert into public.delivery_confirmation_progress(order_id, driver_id, receipt, confirmed_at, last_error)
values ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000002','test',now(),'retry');
do $$
begin
  begin
    perform public.admin_reassign_delivery_order('b1000000-0000-0000-0000-000000000001',null);
    assert false, 'Desvinculação após confirmação aceita';
  exception when raise_exception then null; end;
end;
$$;
rollback;
