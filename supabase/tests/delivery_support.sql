-- Run on a test database after migration_delivery_support.sql. All changes are rolled back.
begin;

insert into auth.users(id) values
  ('f0000000-0000-0000-0000-000000000001'),
  ('f0000000-0000-0000-0000-000000000002'),
  ('f0000000-0000-0000-0000-000000000003');
insert into public.profiles(id, role, name) values
  ('f0000000-0000-0000-0000-000000000001', 'admin', 'Admin teste apoio'),
  ('f0000000-0000-0000-0000-000000000002', 'driver', 'Entregador teste apoio'),
  ('f0000000-0000-0000-0000-000000000003', 'driver', 'Outro entregador teste');

update public.profiles set driver_approved = true where id in ('f0000000-0000-0000-0000-000000000002','f0000000-0000-0000-0000-000000000003');
update public.delivery_support_settings set is_open = true, driver_id = null where id = true;
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category)
select ('f1000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid,
       'support-test-' || n, 'test', 'Teste apoio', 'online'
from generate_series(1, 5) n;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'f0000000-0000-0000-0000-000000000001', true);
select public.set_delivery_support(false, 'f0000000-0000-0000-0000-000000000002');
reset role;

insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category)
values ('f1000000-0000-0000-0000-000000000006', 'support-test-6', 'test', 'Teste apoio', 'online');

do $$
begin
  if (select driver_id from public.orders where id = 'f1000000-0000-0000-0000-000000000006')
     is distinct from 'f0000000-0000-0000-0000-000000000002'::uuid
     or (select assigned_at from public.orders where id = 'f1000000-0000-0000-0000-000000000006') is null then
    raise exception 'Novo pedido deve ser atribuído ao entregador escolhido.';
  end if;
  if (select driver_id from public.orders where id = 'f1000000-0000-0000-0000-000000000001') is not null then
    raise exception 'Fechar apoio não deve alterar pedidos anteriores.';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'f0000000-0000-0000-0000-000000000003', true);
do $$
declare v_failed boolean := false;
begin
  if exists (select 1 from public.get_available_delivery_orders() where id = 'f1000000-0000-0000-0000-000000000006') then
    raise exception 'Pedido atribuído não deve ficar disponível.';
  end if;
  if not exists (select 1 from public.get_available_delivery_orders() where id = 'f1000000-0000-0000-0000-000000000001') then
    raise exception 'Pedido anterior continua disponível.';
  end if;
  begin
    perform public.set_delivery_support(true, null);
  exception when raise_exception then v_failed := true; end;
  if not v_failed then raise exception 'Entregador não pode alterar o apoio.'; end if;
end;
$$;

select public.accept_delivery_order(('f1000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid)
from generate_series(1, 4) n;

select set_config('request.jwt.claim.sub', 'f0000000-0000-0000-0000-000000000001', true);
do $$
declare v_failed boolean := false;
begin
  begin
    perform public.set_delivery_support(false, 'f0000000-0000-0000-0000-000000000001');
  exception when raise_exception then v_failed := true; end;
  if not v_failed then raise exception 'Não deve aceitar administrador como entregador.'; end if;
end;
$$;
select public.set_delivery_support(true, null);
reset role;

insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category)
values ('f1000000-0000-0000-0000-000000000007', 'support-test-7', 'test', 'Teste apoio', 'online');

select public.admin_reassign_delivery_order('f1000000-0000-0000-0000-000000000005', 'f0000000-0000-0000-0000-000000000003');
do $$
begin
  if (select driver_id from public.orders where id = 'f1000000-0000-0000-0000-000000000007') is not null then
    raise exception 'Novo pedido deve estar disponível após reabrir o apoio.';
  end if;
  if (select count(*) from public.orders where driver_id = 'f0000000-0000-0000-0000-000000000003'
      and id between 'f1000000-0000-0000-0000-000000000001' and 'f1000000-0000-0000-0000-000000000005') <> 5 then
    raise exception 'Aceite e atribuição administrativa devem permitir mais de três pedidos.';
  end if;
end;
$$;
rollback;
