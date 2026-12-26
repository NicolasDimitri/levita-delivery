-- Banco descartável após fulfillment, driver_access, driver_payments e verification_resolution.
begin;
insert into auth.users(id) values
  ('d0000000-0000-0000-0000-000000000001'),
  ('d0000000-0000-0000-0000-000000000002');
insert into public.profiles(id, role, name, driver_approved) values
  ('d0000000-0000-0000-0000-000000000001','admin','Admin',false),
  ('d0000000-0000-0000-0000-000000000002','driver','Entregador',true);
update public.delivery_support_settings set is_open = true, driver_id = null;
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category, driver_id, status, ifood_dispatched_at)
values ('d1000000-0000-0000-0000-000000000001','resolution-test','test','Cliente','online',
  'd0000000-0000-0000-0000-000000000002','em_rota',now());
select public.claim_delivery_verification('d1000000-0000-0000-0000-000000000001',
  'd0000000-0000-0000-0000-000000000002','d2000000-0000-0000-0000-000000000001',60);
set local role authenticated;
select set_config('request.jwt.claim.sub','d0000000-0000-0000-0000-000000000002',true);
do $$
begin
  begin
    perform public.resolve_uncertain_delivery_verification('d1000000-0000-0000-0000-000000000001',
      'd2000000-0000-0000-0000-000000000001','Conferência realizada');
    assert false, 'Entregador não pode resolver confirmação';
  exception when insufficient_privilege then null; end;
  assert not exists (select 1 from public.delivery_verification_resolutions);
end;
$$;
select set_config('request.jwt.claim.sub','d0000000-0000-0000-0000-000000000001',true);
do $$
begin
  begin
    perform public.resolve_uncertain_delivery_verification('d1000000-0000-0000-0000-000000000001',
      'd2000000-0000-0000-0000-000000000001','Conferência realizada');
    assert false, 'Reserva ainda ativa';
  exception when raise_exception then null; end;
end;
$$;
reset role;
update public.orders set delivery_verification_until = now() - interval '1 second'
where id = 'd1000000-0000-0000-0000-000000000001';
set local role authenticated;
do $$
begin
  begin
    perform public.resolve_uncertain_delivery_verification('d1000000-0000-0000-0000-000000000001',
      'd2000000-0000-0000-0000-000000000002','Conferência realizada');
    assert false, 'Token desatualizado';
  exception when raise_exception then null; end;
  begin
    perform public.resolve_uncertain_delivery_verification('d1000000-0000-0000-0000-000000000001',
      'd2000000-0000-0000-0000-000000000001','abc');
    assert false, 'Motivo incompleto';
  exception when invalid_parameter_value then null; end;
  perform public.resolve_uncertain_delivery_verification('d1000000-0000-0000-0000-000000000001',
    'd2000000-0000-0000-0000-000000000001','Conferência realizada');
  assert exists (select 1 from public.delivery_verification_resolutions
    where order_id = 'd1000000-0000-0000-0000-000000000001' and resolved_by = auth.uid()
      and verification_driver_id = 'd0000000-0000-0000-0000-000000000002'
      and reason = 'Conferência realizada');
end;
$$;
reset role;
do $$
declare o uuid := 'd1000000-0000-0000-0000-000000000001';
begin
  assert (select delivery_credit_manual_required and delivery_verification_token is null
    and status = 'em_rota' from public.orders where id = o);
  assert not exists (select 1 from public.delivery_history where order_id = o);
  begin
    update public.orders set delivery_credit_manual_required = false where id = o;
    assert false, 'Bloqueio permanente não pode ser removido';
  exception when raise_exception then null; end;
  assert public.claim_delivery_verification(o, 'd0000000-0000-0000-0000-000000000002',
    'd2000000-0000-0000-0000-000000000002',60) = 'claimed';
  assert public.record_delivery_verification_receipt(o, 'd2000000-0000-0000-0000-000000000001',
    'd0000000-0000-0000-0000-000000000002','old',now()) = 'driver_changed';
  assert not public.release_delivery_verification(o,'d2000000-0000-0000-0000-000000000001');
  assert public.record_delivery_verification_receipt(o, 'd2000000-0000-0000-0000-000000000002',
    'd0000000-0000-0000-0000-000000000002','new',now()) = 'recorded';
  update public.orders set status = 'entregue' where id = o;
  assert public.record_dispatched_driver_earning(o) = 'uncertain';
  assert not exists (select 1 from public.delivery_history where order_id = o);
end;
$$;
rollback;
