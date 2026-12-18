-- Record the first transition to ready without inventing timestamps for old orders.
begin;

alter table public.orders add column if not exists ready_at timestamptz;

create or replace function public.record_order_ready_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'pronto' and old.status is distinct from 'pronto'
     and new.ready_at is null then
    new.ready_at := clock_timestamp();
  end if;
  return new;
end;
$$;

revoke all on function public.record_order_ready_at() from public, anon, authenticated;
drop trigger if exists record_order_ready_at on public.orders;
create trigger record_order_ready_at before update of status on public.orders
for each row execute function public.record_order_ready_at();

commit;
