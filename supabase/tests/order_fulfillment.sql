-- Run on a test database after migration_order_fulfillment.sql. All changes are rolled back.
begin;

insert into auth.users(id) values
  ('e0000000-0000-0000-0000-000000000001'),
  ('e0000000-0000-0000-0000-000000000002');
insert into public.profiles(id, role, name) values
  ('e0000000-0000-0000-0000-000000000001', 'driver', 'Entregador A'),
  ('e0000000-0000-0000-0000-000000000002', 'driver', 'Entregador B');

insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category, fulfillment_type, driver_id, status)
values
  ('e1000000-0000-0000-0000-000000000001', 'fulfillment-1', 'test', 'Retirada', 'online', 'pickup',
   'e0000000-0000-0000-0000-000000000001', 'recebido'),
  ('e1000000-0000-0000-0000-000000000002', 'fulfillment-2', 'test', 'Entrega', 'online', 'delivery',
   'e0000000-0000-0000-0000-000000000001', 'em_rota'),
  ('e1000000-0000-0000-0000-000000000003', 'fulfillment-3', 'test', 'Cancelado', 'online', 'delivery',
   'e0000000-0000-0000-0000-000000000001', 'cancelado');

do $$
declare
  v_failed boolean;
  v_token uuid := gen_random_uuid();
  v_result text;
begin
  if (select driver_id from public.orders where id = 'e1000000-0000-0000-0000-000000000001') is not null then
    raise exception 'Retirada não pode ser inserida com entregador.';
  end if;

  v_failed := false;
  begin
    update public.orders set driver_id = 'e0000000-0000-0000-0000-000000000002'
    where id = 'e1000000-0000-0000-0000-000000000001';
  exception when raise_exception then v_failed := true; end;
  if not v_failed then raise exception 'Retirada não pode receber entregador.'; end if;

  v_failed := false;
  begin
    update public.orders set driver_id = 'e0000000-0000-0000-0000-000000000002'
    where id = 'e1000000-0000-0000-0000-000000000003';
  exception when raise_exception then v_failed := true; end;
  if not v_failed then raise exception 'Pedido finalizado não pode trocar de entregador.'; end if;

  v_result := public.claim_delivery_verification('e1000000-0000-0000-0000-000000000002',
    'e0000000-0000-0000-0000-000000000001', v_token, 60);
  if v_result <> 'claimed' then raise exception 'Reserva deveria ser adquirida: %', v_result; end if;
  if public.claim_delivery_verification('e1000000-0000-0000-0000-000000000002',
    'e0000000-0000-0000-0000-000000000001', gen_random_uuid(), 60) <> 'busy' then
    raise exception 'Segunda verificação simultânea deve ser recusada.';
  end if;

  v_failed := false;
  begin
    update public.orders set driver_id = 'e0000000-0000-0000-0000-000000000002'
    where id = 'e1000000-0000-0000-0000-000000000002';
  exception when raise_exception then v_failed := true; end;
  if not v_failed then raise exception 'Reatribuição durante a verificação deve ser bloqueada.'; end if;

  if not public.release_delivery_verification('e1000000-0000-0000-0000-000000000002', v_token) then
    raise exception 'Reprovação deve liberar a reserva.';
  end if;
  update public.orders set driver_id = 'e0000000-0000-0000-0000-000000000002'
  where id = 'e1000000-0000-0000-0000-000000000002';

  v_token := gen_random_uuid();
  if public.claim_delivery_verification('e1000000-0000-0000-0000-000000000002',
    'e0000000-0000-0000-0000-000000000001', v_token, 60) <> 'driver_changed' then
    raise exception 'Entregador anterior não pode reservar a verificação.';
  end if;
  if public.claim_delivery_verification('e1000000-0000-0000-0000-000000000002',
    'e0000000-0000-0000-0000-000000000002', v_token, 60) <> 'claimed' then
    raise exception 'Novo entregador deve reservar a verificação.';
  end if;
  if public.record_delivery_verification_receipt('e1000000-0000-0000-0000-000000000002', gen_random_uuid(),
    'e0000000-0000-0000-0000-000000000002', 'receipt', now()) <> 'driver_changed' then
    raise exception 'Token diferente não pode gravar comprovante.';
  end if;
  if public.record_delivery_verification_receipt('e1000000-0000-0000-0000-000000000002', v_token,
    'e0000000-0000-0000-0000-000000000002', 'receipt', now()) <> 'recorded' then
    raise exception 'Comprovante da reserva deve ser gravado.';
  end if;
  if (select delivery_verification_until from public.orders where id = 'e1000000-0000-0000-0000-000000000002') is not null then
    raise exception 'Gravar comprovante deve encerrar a reserva.';
  end if;

  v_failed := false;
  begin
    update public.orders set driver_id = 'e0000000-0000-0000-0000-000000000001'
    where id = 'e1000000-0000-0000-0000-000000000002';
  exception when raise_exception then v_failed := true; end;
  if not v_failed then raise exception 'Comprovante gravado deve impedir reatribuição.'; end if;

  -- O mesmo entregador do comprovante continua permitido (sem mudança efetiva).
  update public.orders set driver_id = 'e0000000-0000-0000-0000-000000000002'
  where id = 'e1000000-0000-0000-0000-000000000002';
end;
$$;

rollback;
