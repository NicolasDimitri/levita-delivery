-- Run on a test database after migration_order_driver_assignment_history.sql.
begin;

insert into auth.users(id) values
  ('e0000000-0000-0000-0000-000000000001'),
  ('e0000000-0000-0000-0000-000000000002'),
  ('e0000000-0000-0000-0000-000000000003');
insert into public.profiles(id, role, name) values
  ('e0000000-0000-0000-0000-000000000001', 'admin', 'Admin teste'),
  ('e0000000-0000-0000-0000-000000000002', 'driver', 'Ana'),
  ('e0000000-0000-0000-0000-000000000003', 'driver', 'Bia');
update public.profiles set driver_approved = true where id in ('e0000000-0000-0000-0000-000000000002','e0000000-0000-0000-0000-000000000003');
update public.delivery_support_settings set is_open = true, driver_id = null where id = true;
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category)
values ('e1000000-0000-0000-0000-000000000001', 'acceptance-history-test', 'test', 'Teste', 'online');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e0000000-0000-0000-0000-000000000002', true);
select public.accept_delivery_order('e1000000-0000-0000-0000-000000000001');
do $$
begin
  if exists (select 1 from public.order_driver_acceptances) then
    raise exception 'Entregador não deve consultar o histórico administrativo.';
  end if;
end;
$$;
reset role;

select public.admin_reassign_delivery_order('e1000000-0000-0000-0000-000000000001', null);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e0000000-0000-0000-0000-000000000003', true);
select public.accept_delivery_order('e1000000-0000-0000-0000-000000000001');
reset role;

select public.admin_reassign_delivery_order('e1000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e0000000-0000-0000-0000-000000000001', true);
do $$
begin
  if (select count(*) from public.order_driver_acceptances
      where order_id = 'e1000000-0000-0000-0000-000000000001') <> 3
     or not exists (select 1 from public.order_driver_acceptances where driver_name = 'Ana' and assignment_type = 'accepted')
     or not exists (select 1 from public.order_driver_acceptances where driver_name = 'Bia' and assignment_type = 'accepted')
     or not exists (select 1 from public.order_driver_acceptances where driver_name = 'Ana' and assignment_type = 'assigned') then
    raise exception 'Devem ser preservados os dois aceites e a atribuição administrativa.';
  end if;
end;
$$;
reset role;

update public.delivery_support_settings set is_open = false, driver_id = 'e0000000-0000-0000-0000-000000000003' where id = true;
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category)
values ('e1000000-0000-0000-0000-000000000002', 'assignment-history-test', 'test', 'Teste', 'online');
do $$
begin
  if not exists (
    select 1 from public.order_driver_acceptances
    where order_id = 'e1000000-0000-0000-0000-000000000002'
      and driver_name = 'Bia' and assignment_type = 'assigned'
  ) then
    raise exception 'A atribuição automática do apoio deve constar no histórico.';
  end if;
end;
$$;
rollback;
