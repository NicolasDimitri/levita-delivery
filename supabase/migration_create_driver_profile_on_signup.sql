-- Create a driver profile when a new Supabase Auth user signs up.
-- Required when email confirmation is enabled, because signup then has no
-- authenticated session to insert into public.profiles from the client.
begin;
do $$
begin
  if to_regprocedure('public.is_approved_driver()') is not null then
    raise exception 'Migração antiga: não substitua as regras de migration_driver_access.sql.';
  end if;
end;
$$;

alter table public.profiles
  add column if not exists pix_key text;

create or replace function public.create_driver_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.raw_user_meta_data ->> 'driver_signup' is distinct from 'true' then
    return new;
  end if;

  insert into public.profiles (id, role, name, phone, pix_key)
  values (
    new.id,
    'driver',
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Entregador'
    ),
    nullif(trim(new.raw_user_meta_data ->> 'phone'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'pix_key'), '')
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists create_driver_profile_after_signup on auth.users;
create trigger create_driver_profile_after_signup
  after insert on auth.users
  for each row
  execute function public.create_driver_profile_for_new_user();
commit;
