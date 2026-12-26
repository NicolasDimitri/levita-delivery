-- Run on a test database after migration_order_driver_assignment_history.sql.
begin;

insert into auth.users(id) values
  ('d0000000-0000-0000-0000-000000000001'),
  ('d0000000-0000-0000-0000-000000000002');
insert into public.profiles(id, role, name) values
  ('d0000000-0000-0000-0000-000000000001', 'driver', 'Entregador teste'),
  ('d0000000-0000-0000-0000-000000000002', 'admin', 'Admin teste');
update public.profiles set driver_approved = true where id = 'd0000000-0000-0000-0000-000000000001';
update public.delivery_support_settings set is_open = true, driver_id = null where id = true;
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category,
                          latitude, longitude, delivery_date_time, subtotal)
values ('d1000000-0000-0000-0000-000000000001', 'metadata-test', 'test', 'Teste', 'online',
        -7.2, -35.8, '2026-12-16 12:00:00+00', '{"createdAt":"2026-12-16T11:00:00Z"}');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'd0000000-0000-0000-0000-000000000001', true);
do $$
begin
  if not exists (
    select 1 from public.get_available_order_metadata()
    where id = 'd1000000-0000-0000-0000-000000000001'
      and latitude = -7.2::double precision
      and longitude = -35.8::double precision
      and created_at is not null
      and delivery_date_time = '2026-12-16 12:00:00+00'::timestamptz
      and order_created_at = '2026-12-16T11:00:00Z'
  ) then
    raise exception 'O entregador deve receber coordenadas e horários do pedido disponível.';
  end if;
end;
$$;
select public.accept_delivery_order('d1000000-0000-0000-0000-000000000001');
do $$
begin
  if exists (select 1 from public.get_available_order_metadata()
             where id = 'd1000000-0000-0000-0000-000000000001') then
    raise exception 'O pedido aceito não deve aparecer nos metadados disponíveis.';
  end if;
end;
$$;
select set_config('request.jwt.claim.sub', 'd0000000-0000-0000-0000-000000000002', true);
do $$
begin
  if exists (select 1 from public.get_available_order_metadata()) then
    raise exception 'O administrador não deve receber metadados de pedidos disponíveis pelo RPC de entregador.';
  end if;
end;
$$;
reset role;
rollback;
