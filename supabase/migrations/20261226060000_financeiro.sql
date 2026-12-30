begin;

create table public.fin_contas (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique check (length(btrim(nome)) > 0),
  saldo_inicial numeric(12,2) not null default 0,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.fin_cartoes (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique check (length(btrim(nome)) > 0),
  limite numeric(12,2) not null check (limite > 0),
  dia_fechamento integer check (dia_fechamento between 1 and 31),
  dia_vencimento integer check (dia_vencimento between 1 and 31),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.fin_compromissos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('recorrente', 'parcelado', 'emprestimo', 'boleto')),
  frequencia text not null check (frequencia in ('mensal', 'semanal')),
  descricao text not null check (length(btrim(descricao)) > 0),
  valor numeric(12,2) not null check (valor > 0),
  primeiro_vencimento date not null,
  total_parcelas integer check (total_parcelas >= 1),
  parcelas_pagas_inicial integer not null default 0 check (parcelas_pagas_inicial >= 0),
  ativo boolean not null default true,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check ((tipo = 'recorrente' and total_parcelas is null and parcelas_pagas_inicial = 0)
    or (tipo <> 'recorrente' and total_parcelas is not null and parcelas_pagas_inicial < total_parcelas))
);

create table public.fin_movimentos (
  id uuid primary key default gen_random_uuid(),
  data date not null default (now() at time zone 'America/Fortaleza')::date,
  tipo text not null check (tipo in ('entrada', 'saida')),
  valor numeric(12,2) not null check (valor > 0),
  local text not null check (length(btrim(local)) > 0),
  descricao text,
  categoria text,
  parcelas integer not null default 1 check (parcelas between 1 and 24),
  conta_id uuid references public.fin_contas(id),
  cartao_id uuid references public.fin_cartoes(id),
  fatura_cartao_id uuid references public.fin_cartoes(id),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check ((conta_id is not null) <> (cartao_id is not null)),
  check (cartao_id is null or tipo = 'saida'),
  check (parcelas = 1 or cartao_id is not null),
  check (fatura_cartao_id is null or (conta_id is not null and tipo = 'saida'))
);

create table public.fin_contas_pagar (
  id uuid primary key default gen_random_uuid(),
  descricao text not null check (length(btrim(descricao)) > 0),
  vencimento date not null,
  valor numeric(12,2) not null check (valor > 0),
  paga boolean not null default false,
  movimento_id uuid unique references public.fin_movimentos(id),
  compromisso_id uuid references public.fin_compromissos(id),
  parcela integer check (parcela >= 1),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (compromisso_id, parcela),
  check ((compromisso_id is null) = (parcela is null)),
  check (paga = (movimento_id is not null))
);

create table public.fin_categoria_nome (
  id uuid primary key default gen_random_uuid(),
  nome_norm text not null unique check (nome_norm = lower(btrim(nome_norm)) and length(nome_norm) > 0),
  categoria text not null check (length(btrim(categoria)) > 0),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index fin_movimentos_conta_idx on public.fin_movimentos(conta_id) where deleted_at is null;
create index fin_movimentos_cartao_idx on public.fin_movimentos(cartao_id) where deleted_at is null;
create index fin_movimentos_fatura_idx on public.fin_movimentos(fatura_cartao_id) where deleted_at is null;
create index fin_contas_pagar_vencimento_idx on public.fin_contas_pagar(vencimento) where deleted_at is null;

create function public.fin_set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare tabela text;
begin
  foreach tabela in array array['fin_contas', 'fin_cartoes', 'fin_compromissos',
    'fin_movimentos', 'fin_contas_pagar', 'fin_categoria_nome'] loop
    execute format('create trigger fin_updated_at before update on public.%I for each row execute function public.fin_set_updated_at()', tabela);
    execute format('alter table public.%I enable row level security', tabela);
    execute format('create policy fin_admin on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', tabela);
    execute format('revoke all on public.%I from public, anon, authenticated', tabela);
    execute format('grant select, insert, update on public.%I to authenticated', tabela);
  end loop;
end;
$$;

create function public.fin_inicio_ciclo(p_data date) returns date
language sql immutable strict set search_path = '' as $$
  select p_data - ((extract(isodow from p_data)::integer - 3 + 7) % 7)
$$;

create function public.fin_vencimento(p_data date, p_frequencia text, p_indice integer)
returns date language plpgsql immutable strict set search_path = '' as $$
declare mes date;
begin
  if p_indice < 0 then raise exception 'indice_invalido'; end if;
  if p_frequencia = 'semanal' then return p_data + p_indice * 7; end if;
  if p_frequencia <> 'mensal' then raise exception 'frequencia_invalida'; end if;
  mes := (date_trunc('month', p_data::timestamp) + make_interval(months => p_indice))::date;
  return mes + least(extract(day from p_data)::integer,
    extract(day from (mes + interval '1 month - 1 day'))::integer) - 1;
end;
$$;

create function public.fin_data_dia(p_mes date, p_dia integer) returns date
language sql immutable strict set search_path = '' as $$
  select date_trunc('month', p_mes::timestamp)::date
    + least(p_dia, extract(day from (date_trunc('month', p_mes::timestamp) + interval '1 month - 1 day'))::integer) - 1
$$;

create view public.fin_saldos with (security_invoker = true) as
select c.id, c.nome, c.saldo_inicial
  + coalesce(sum(case when m.tipo = 'entrada' then m.valor else -m.valor end), 0) as saldo
from public.fin_contas c
left join public.fin_movimentos m on m.conta_id = c.id and m.deleted_at is null
where c.deleted_at is null
group by c.id;

create view public.fin_cartoes_uso with (security_invoker = true) as
select c.id, c.nome, c.limite, c.dia_fechamento, c.dia_vencimento,
  coalesce((select sum(m.valor) from public.fin_movimentos m where m.cartao_id = c.id and m.deleted_at is null), 0)
  - coalesce((select sum(m.valor) from public.fin_movimentos m where m.fatura_cartao_id = c.id and m.deleted_at is null), 0) as em_uso
from public.fin_cartoes c where c.deleted_at is null;

-- Each payment is applied to the oldest instalments first.
create view public.fin_faturas with (security_invoker = true) as
with compras as (
  select m.id, m.cartao_id, m.valor, m.parcelas, m.data, c.dia_fechamento, c.dia_vencimento,
    (date_trunc('month', m.data::timestamp)
      + case when m.data > public.fin_data_dia(m.data, c.dia_fechamento) then interval '1 month' else interval '0 month' end
      + case when c.dia_fechamento >= c.dia_vencimento then interval '1 month' else interval '0 month' end)::date as primeiro_mes
  from public.fin_movimentos m join public.fin_cartoes c on c.id = m.cartao_id
  where m.deleted_at is null and c.deleted_at is null
    and c.dia_fechamento is not null and c.dia_vencimento is not null
), parcelas as (
  select c.cartao_id, public.fin_data_dia((c.primeiro_mes + make_interval(months => n.i))::date, c.dia_vencimento) as vencimento,
    case when n.i = c.parcelas - 1
      then c.valor - (floor(c.valor * 100 / c.parcelas) / 100) * (c.parcelas - 1)
      else floor(c.valor * 100 / c.parcelas) / 100 end as valor
  from compras c cross join lateral generate_series(0, c.parcelas - 1) as n(i)
), totais as (
  select cartao_id, vencimento, sum(valor) as valor from parcelas group by cartao_id, vencimento
), acumulados as (
  select t.*, sum(t.valor) over (partition by t.cartao_id order by t.vencimento) as acumulado,
    coalesce((select sum(m.valor) from public.fin_movimentos m
      where m.fatura_cartao_id = t.cartao_id and m.deleted_at is null), 0) as pago
  from totais t
)
select cartao_id, vencimento, valor,
  least(valor, greatest(0, acumulado - pago)) as em_aberto
from acumulados;

create view public.fin_sugestoes with (security_invoker = true) as
select nome, count(*) as frequencia from (
  select local as nome from public.fin_movimentos where deleted_at is null
  union all
  select regexp_replace(descricao, ' \([0-9]+/[0-9]+\)$', '') from public.fin_contas_pagar where deleted_at is null
  union all
  select descricao from public.fin_compromissos where deleted_at is null
) nomes
group by nome;

grant select on public.fin_saldos, public.fin_cartoes_uso, public.fin_faturas, public.fin_sugestoes to authenticated;

create function public.fin_pagar_conta(p_conta_pagar_id uuid, p_conta_id uuid, p_movimento_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare conta public.fin_contas_pagar%rowtype;
begin
  if public.is_admin() is distinct from true then raise exception 'nao_autorizado' using errcode = '42501'; end if;
  select * into conta from public.fin_contas_pagar where id = p_conta_pagar_id and deleted_at is null for update;
  if not found then raise exception 'conta_nao_encontrada'; end if;
  if exists (select 1 from public.fin_movimentos where id = p_movimento_id) then
    if conta.movimento_id = p_movimento_id then return; end if;
    raise exception 'id_movimento_em_uso';
  end if;
  if conta.paga then raise exception 'ja_paga'; end if;
  if not exists (select 1 from public.fin_contas where id = p_conta_id and deleted_at is null) then
    raise exception 'conta_caixa_nao_encontrada';
  end if;
  insert into public.fin_movimentos(id, tipo, valor, local, categoria, conta_id)
  values (p_movimento_id, 'saida', conta.valor, conta.descricao,
    coalesce((select categoria from public.fin_categoria_nome
      where nome_norm = lower(btrim(regexp_replace(conta.descricao, ' \([0-9]+/[0-9]+\)$', '')))
        and deleted_at is null), 'Contas fixas'), p_conta_id);
  update public.fin_contas_pagar set paga = true, movimento_id = p_movimento_id where id = conta.id;
end;
$$;

create function public.fin_desfazer_pagamento(p_conta_pagar_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare conta public.fin_contas_pagar%rowtype;
begin
  if public.is_admin() is distinct from true then raise exception 'nao_autorizado' using errcode = '42501'; end if;
  select * into conta from public.fin_contas_pagar where id = p_conta_pagar_id and deleted_at is null for update;
  if not found then raise exception 'conta_nao_encontrada'; end if;
  if conta.movimento_id is null then return; end if;
  update public.fin_contas_pagar set paga = false, movimento_id = null where id = conta.id;
  update public.fin_movimentos set deleted_at = now() where id = conta.movimento_id and deleted_at is null;
end;
$$;

create function public.fin_pagar_fatura(p_cartao_id uuid, p_conta_id uuid, p_valor numeric, p_movimento_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare usado numeric; anterior public.fin_movimentos%rowtype;
begin
  if public.is_admin() is distinct from true then raise exception 'nao_autorizado' using errcode = '42501'; end if;
  perform 1 from public.fin_cartoes where id = p_cartao_id and deleted_at is null for update;
  if not found then raise exception 'cartao_nao_encontrado'; end if;
  select * into anterior from public.fin_movimentos where id = p_movimento_id;
  if found then
    if anterior.fatura_cartao_id = p_cartao_id and anterior.conta_id = p_conta_id and anterior.valor = p_valor then return; end if;
    raise exception 'id_movimento_em_uso';
  end if;
  if p_valor is null or p_valor <= 0 or p_valor <> round(p_valor, 2) then raise exception 'valor_invalido'; end if;
  if not exists (select 1 from public.fin_contas where id = p_conta_id and deleted_at is null) then
    raise exception 'conta_caixa_nao_encontrada';
  end if;
  select em_uso into usado from public.fin_cartoes_uso where id = p_cartao_id;
  if p_valor > usado then raise exception 'valor_excede_uso'; end if;
  insert into public.fin_movimentos(id, tipo, valor, local, categoria, conta_id, fatura_cartao_id)
  select p_movimento_id, 'saida', p_valor, 'Fatura ' || nome, 'Fatura cartão', p_conta_id, id
  from public.fin_cartoes where id = p_cartao_id;
end;
$$;

create function public.fin_gerar_ocorrencias()
returns integer language plpgsql security invoker set search_path = '' as $$
declare c public.fin_compromissos%rowtype; i integer; v date; quantidade integer := 0; inseridos integer;
begin
  if public.is_admin() is distinct from true then raise exception 'nao_autorizado' using errcode = '42501'; end if;
  for c in select * from public.fin_compromissos where ativo and deleted_at is null loop
    i := c.parcelas_pagas_inicial + 1;
    loop
      exit when c.total_parcelas is not null and i > c.total_parcelas;
      v := public.fin_vencimento(c.primeiro_vencimento, c.frequencia, i - c.parcelas_pagas_inicial - 1);
      exit when v > public.fin_inicio_ciclo((now() at time zone 'America/Fortaleza')::date) + 13;
      insert into public.fin_contas_pagar(id, descricao, vencimento, valor, compromisso_id, parcela, created_by)
      values (extensions.uuid_generate_v5(c.id, i::text),
        c.descricao || case when c.total_parcelas is null then '' else ' (' || i || '/' || c.total_parcelas || ')' end,
        v, c.valor, c.id, i, c.created_by)
      on conflict (compromisso_id, parcela) do nothing;
      get diagnostics inseridos = row_count;
      quantidade := quantidade + inseridos;
      i := i + 1;
    end loop;
  end loop;
  return quantidade;
end;
$$;

create function public.fin_excluir_movimento(p_movimento_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare conta_id uuid;
begin
  if public.is_admin() is distinct from true then raise exception 'nao_autorizado' using errcode = '42501'; end if;
  select id into conta_id from public.fin_contas_pagar where movimento_id = p_movimento_id and deleted_at is null for update;
  if found then
    perform public.fin_desfazer_pagamento(conta_id);
  else
    update public.fin_movimentos set deleted_at = now() where id = p_movimento_id and deleted_at is null;
  end if;
end;
$$;

create function public.fin_remover_compromisso(p_compromisso_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if public.is_admin() is distinct from true then raise exception 'nao_autorizado' using errcode = '42501'; end if;
  update public.fin_compromissos set ativo = false, deleted_at = now()
  where id = p_compromisso_id and deleted_at is null;
  update public.fin_contas_pagar set deleted_at = now()
  where compromisso_id = p_compromisso_id and not paga and deleted_at is null;
end;
$$;

revoke all on function public.fin_pagar_conta(uuid, uuid, uuid),
  public.fin_desfazer_pagamento(uuid), public.fin_pagar_fatura(uuid, uuid, numeric, uuid),
  public.fin_gerar_ocorrencias(), public.fin_excluir_movimento(uuid),
  public.fin_remover_compromisso(uuid) from public, anon;
grant execute on function public.fin_pagar_conta(uuid, uuid, uuid),
  public.fin_desfazer_pagamento(uuid), public.fin_pagar_fatura(uuid, uuid, numeric, uuid),
  public.fin_gerar_ocorrencias(), public.fin_excluir_movimento(uuid),
  public.fin_remover_compromisso(uuid) to authenticated;

insert into public.fin_contas(id, nome) values
  ('cc000000-0000-4000-8000-000000000001', 'Mercado Pago'),
  ('cc000000-0000-4000-8000-000000000002', 'PagBank'),
  ('cc000000-0000-4000-8000-000000000003', 'iFood Pago'),
  ('cc000000-0000-4000-8000-000000000004', 'Dinheiro');
insert into public.fin_cartoes(id, nome, limite) values
  ('ca000000-0000-4000-8000-000000000001', 'Mercado Pago', 1200),
  ('ca000000-0000-4000-8000-000000000002', 'iFood Pago', 900);

commit;
