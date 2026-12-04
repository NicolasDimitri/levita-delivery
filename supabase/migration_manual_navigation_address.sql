alter table public.orders
  add column if not exists manual_navigation_address text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'orders_manual_navigation_address_length'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_manual_navigation_address_length
      check (
        manual_navigation_address is null
        or length(btrim(manual_navigation_address)) <= 250
      );
  end if;
end
$$;
