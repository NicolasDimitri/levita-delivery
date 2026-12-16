-- Run on a test database after migration_order_ready_at.sql.
begin;

update public.delivery_support_settings set is_open = true, driver_id = null where id = true;
insert into public.orders(id, ifood_order_id, merchant_id, customer_name, payment_category, status)
values ('c1000000-0000-0000-0000-000000000001', 'ready-at-test', 'test', 'Teste', 'online', 'em_preparo');

update public.orders set status = 'pronto'
where id = 'c1000000-0000-0000-0000-000000000001';

do $$
declare recorded timestamptz;
begin
  select ready_at into recorded from public.orders where id = 'c1000000-0000-0000-0000-000000000001';
  if recorded is null then raise exception 'O horário de pronto deve ser registrado.'; end if;
  update public.orders set status = 'em_rota' where id = 'c1000000-0000-0000-0000-000000000001';
  update public.orders set status = 'pronto' where id = 'c1000000-0000-0000-0000-000000000001';
  if (select ready_at from public.orders where id = 'c1000000-0000-0000-0000-000000000001') is distinct from recorded then
    raise exception 'O primeiro horário de pronto deve ser preservado.';
  end if;
end;
$$;
rollback;
