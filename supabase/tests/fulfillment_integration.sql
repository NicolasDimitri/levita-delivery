-- Banco descartável após fulfillment, driver_access e driver_payments.
begin;
insert into auth.users(id) values
  ('f0000000-0000-0000-0000-000000000001'),
  ('f0000000-0000-0000-0000-000000000002'),
  ('f0000000-0000-0000-0000-000000000003');
insert into public.profiles(id, role, name, driver_approved) values
  ('f0000000-0000-0000-0000-000000000001','driver','A',true),
  ('f0000000-0000-0000-0000-000000000002','driver','B',true),
  ('f0000000-0000-0000-0000-000000000003','admin','Admin',false);
update public.delivery_support_settings set is_open = true, driver_id = null;
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category, driver_id, status, ifood_dispatched_at)
values
  ('f1000000-0000-0000-0000-000000000001','integration-1','test','Cliente','online',
   'f0000000-0000-0000-0000-000000000001','em_rota',now()),
  ('f1000000-0000-0000-0000-000000000002','integration-2','test','Cliente','online',
   'f0000000-0000-0000-0000-000000000001','em_rota',now()),
  ('f1000000-0000-0000-0000-000000000003','integration-3','test','Cliente','online',
   null,'recebido',null),
  ('f1000000-0000-0000-0000-000000000004','integration-4','test','Cliente','online',
   null,'recebido',null);
insert into public.delivery_confirmation_progress(order_id, driver_id, receipt, confirmed_at)
values
  ('f1000000-0000-0000-0000-000000000003','f0000000-0000-0000-0000-000000000002','receipt',now()),
  ('f1000000-0000-0000-0000-000000000004','f0000000-0000-0000-0000-000000000001','receipt',now());
set local role authenticated;
select set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-000000000001',true);
do $$
begin
  assert not exists (select 1 from public.get_available_delivery_orders()
    where id = 'f1000000-0000-0000-0000-000000000003');
  begin
    perform public.accept_delivery_order('f1000000-0000-0000-0000-000000000003');
    assert false, 'Aceite por UUID ignorou comprovante existente';
  exception when raise_exception then null; end;
  begin
    perform public.accept_delivery_order('f1000000-0000-0000-0000-000000000004');
    assert false, 'Aceite por UUID ignorou comprovante do mesmo entregador';
  exception when raise_exception then null; end;
end;
$$;
reset role;
do $$
declare
  a uuid := 'f0000000-0000-0000-0000-000000000001';
  b uuid := 'f0000000-0000-0000-0000-000000000002';
  o uuid := 'f1000000-0000-0000-0000-000000000001';
  t uuid := gen_random_uuid();
  before_revision bigint;
begin
  assert (select driver_id is null from public.orders where id = 'f1000000-0000-0000-0000-000000000003');
  assert (select driver_id is null from public.orders where id = 'f1000000-0000-0000-0000-000000000004');
  assert public.claim_delivery_verification(o, a, t, 60) = 'claimed';
  update public.orders set delivery_verification_until = now() - interval '1 second' where id = o;
  update public.orders set driver_id = b where id = o;
  assert public.claim_delivery_verification(o, b, gen_random_uuid(), 60) = 'uncertain';
  update public.orders set status = 'entregue' where id = o;
  assert public.record_dispatched_driver_earning(o) = 'uncertain';
  assert public.record_delivery_verification_receipt(o, t, a, 'receipt', now()) = 'driver_changed';
  assert not exists (select 1 from public.delivery_history where order_id = o);

  o := 'f1000000-0000-0000-0000-000000000002';
  t := gen_random_uuid();
  assert public.claim_delivery_verification(o, a, t, 60) = 'claimed';
  update public.orders set delivery_verification_until = now() - interval '1 second' where id = o;
  update public.orders set status = 'entregue' where id = o;
  assert public.record_dispatched_driver_earning(o) = 'uncertain';
  assert public.record_delivery_verification_receipt(o, t, a, 'receipt', now()) = 'recorded';
  assert public.record_dispatched_driver_earning(o) = 'recorded';
  assert public.record_dispatched_driver_earning(o) = 'recorded';
  assert (select count(*) = 1 from public.delivery_history where order_id = o and driver_id = a);
  select revision into before_revision from public.driver_order_notifications where driver_id = a;
  update public.orders set fulfillment_type = 'pickup' where id = o;
  assert (select driver_id is null and assigned_at is null from public.orders where id = o);
  assert (select revision > before_revision from public.driver_order_notifications where driver_id = a);
  assert (select count(*) = 1 from public.delivery_history where order_id = o and driver_id = a);
end;
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','f0000000-0000-0000-0000-000000000003',true);
do $$
begin
  assert exists (select 1 from public.get_order_settlement_history()
    where id = 'f1000000-0000-0000-0000-000000000002' and fulfillment_type = 'pickup');
  assert exists (select 1 from public.get_weekly_order_estimates(current_date - 1, current_date + 1)
    where id = 'f1000000-0000-0000-0000-000000000002' and fulfillment_type = 'pickup');
end;
$$;
reset role;
rollback;
