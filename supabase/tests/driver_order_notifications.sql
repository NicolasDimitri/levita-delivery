-- Run on a test database after migration_driver_order_notifications.sql.
begin;

insert into auth.users(id) values
  ('a0000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000002'),
  ('a0000000-0000-0000-0000-000000000003');
insert into public.profiles(id, role, name) values
  ('a0000000-0000-0000-0000-000000000001', 'driver', 'Ana'),
  ('a0000000-0000-0000-0000-000000000002', 'driver', 'Bia'),
  ('a0000000-0000-0000-0000-000000000003', 'driver', 'Caio');
update public.profiles set driver_approved = true where id between 'a0000000-0000-0000-0000-000000000001' and 'a0000000-0000-0000-0000-000000000003';
update public.delivery_support_settings set is_open = true, driver_id = null where id = true;
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category)
values ('a1000000-0000-0000-0000-000000000001', 'notification-test', 'test', 'Cliente privado', 'online');

select public.admin_reassign_delivery_order('a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001');
select public.admin_reassign_delivery_order('a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002');
select public.admin_reassign_delivery_order('a1000000-0000-0000-0000-000000000001', null);
select public.admin_reassign_delivery_order('a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001');
update public.orders set driver_id = driver_id where id = 'a1000000-0000-0000-0000-000000000001';

do $$
begin
  if (select revision from public.driver_order_notifications where driver_id = 'a0000000-0000-0000-0000-000000000001') is distinct from 3
     or (select revision from public.driver_order_notifications where driver_id = 'a0000000-0000-0000-0000-000000000002') is distinct from 2 then
    raise exception 'Atribuição, troca, desvinculação e reatribuição devem notificar os entregadores afetados.';
  end if;
  if exists (select 1 from public.driver_order_notifications where driver_id = 'a0000000-0000-0000-0000-000000000003') then
    raise exception 'Não deve notificar entregadores não envolvidos.';
  end if;
  if has_table_privilege('authenticated', 'public.driver_order_notifications', 'INSERT,UPDATE,DELETE')
     or has_table_privilege('anon', 'public.driver_order_notifications', 'SELECT')
     or has_function_privilege('authenticated', 'public.notify_driver_order_assignment()', 'EXECUTE') then
    raise exception 'Permissões da notificação são excessivas.';
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                 and schemaname = 'public' and tablename = 'driver_order_notifications') then
    raise exception 'Notificações devem estar na publicação realtime.';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000002', true);
do $$
begin
  if (select count(*) from public.driver_order_notifications) <> 1
     or not exists (select 1 from public.driver_order_notifications
                    where driver_id = 'a0000000-0000-0000-0000-000000000002') then
    raise exception 'Cada entregador deve visualizar somente sua notificação.';
  end if;
  if exists (select 1 from public.orders where id = 'a1000000-0000-0000-0000-000000000001') then
    raise exception 'O ex-entregador não deve visualizar o pedido.';
  end if;
end;
$$;
reset role;

savepoint before_assignment;
select public.admin_reassign_delivery_order('a1000000-0000-0000-0000-000000000001', null);
rollback to savepoint before_assignment;
do $$
begin
  if (select revision from public.driver_order_notifications where driver_id = 'a0000000-0000-0000-0000-000000000001') is distinct from 3 then
    raise exception 'Uma atribuição revertida não deve persistir notificações.';
  end if;
end;
$$;

update public.delivery_support_settings set is_open = false, driver_id = 'a0000000-0000-0000-0000-000000000003' where id = true;
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category)
values ('a1000000-0000-0000-0000-000000000002', 'notification-support-test', 'test', 'Teste', 'online');
do $$
begin
  if not exists (select 1 from public.driver_order_notifications
                 where driver_id = 'a0000000-0000-0000-0000-000000000003' and revision = 1) then
    raise exception 'Atribuição automática deve notificar o entregador.';
  end if;
end;
$$;
rollback;
