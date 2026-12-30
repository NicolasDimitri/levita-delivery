begin;

create extension if not exists "uuid-ossp" with schema extensions;

alter table public.fin_movimentos
  add column conta_pagar_id uuid references public.fin_contas_pagar(id);

create or replace function public.fin_pagar_conta(p_conta_pagar_id uuid, p_conta_id uuid, p_movimento_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare conta public.fin_contas_pagar%rowtype; anterior public.fin_movimentos%rowtype;
begin
  if public.is_admin() is distinct from true then raise exception 'nao_autorizado' using errcode = '42501'; end if;
  select * into conta from public.fin_contas_pagar where id = p_conta_pagar_id and deleted_at is null for update;
  if not found then raise exception 'conta_nao_encontrada'; end if;
  select * into anterior from public.fin_movimentos where id = p_movimento_id;
  if found then
    if anterior.conta_pagar_id = p_conta_pagar_id and anterior.conta_id = p_conta_id then return; end if;
    raise exception 'id_movimento_em_uso';
  end if;
  if conta.paga then raise exception 'ja_paga'; end if;
  if not exists (select 1 from public.fin_contas where id = p_conta_id and deleted_at is null) then
    raise exception 'conta_caixa_nao_encontrada';
  end if;
  insert into public.fin_movimentos(id, tipo, valor, local, categoria, conta_id, conta_pagar_id)
  values (p_movimento_id, 'saida', conta.valor, conta.descricao,
    coalesce((select categoria from public.fin_categoria_nome
      where nome_norm = lower(btrim(regexp_replace(conta.descricao, ' \([0-9]+/[0-9]+\)$', '')))
        and deleted_at is null), 'Contas fixas'), p_conta_id, conta.id);
  update public.fin_contas_pagar set paga = true, movimento_id = p_movimento_id where id = conta.id;
end;
$$;

create function public.fin_reabrir_conta() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.deleted_at is null and new.deleted_at is not null then
    update public.fin_contas_pagar set paga = false, movimento_id = null
    where movimento_id = new.id and deleted_at is null;
  elsif old.deleted_at is not null and new.deleted_at is null and new.conta_pagar_id is not null then
    update public.fin_contas_pagar set paga = true, movimento_id = new.id
    where id = new.conta_pagar_id and deleted_at is null and not paga;
    if not found then raise exception 'conta_nao_pode_ser_restaurada'; end if;
  end if;
  return new;
end;
$$;

create trigger fin_reabrir_conta after update of deleted_at on public.fin_movimentos
for each row execute function public.fin_reabrir_conta();

create or replace view public.fin_faturas with (security_invoker = true) as
with compras as (
  select m.id, m.cartao_id, m.valor, m.parcelas, m.data, c.dia_fechamento, c.dia_vencimento,
    (date_trunc('month', m.data::timestamp)
      + case when m.data > public.fin_data_dia(m.data, c.dia_fechamento) then interval '1 month' else interval '0 month' end
      + case when c.dia_fechamento >= c.dia_vencimento then interval '1 month' else interval '0 month' end)::date as primeiro_mes,
    case when m.parcelas = 1 then m.valor
      else least(round(m.valor / m.parcelas, 2), floor(m.valor * 100 / (m.parcelas - 1)) / 100) end as valor_base
  from public.fin_movimentos m join public.fin_cartoes c on c.id = m.cartao_id
  where m.deleted_at is null and c.deleted_at is null
    and c.dia_fechamento is not null and c.dia_vencimento is not null
), parcelas as (
  select c.cartao_id, public.fin_data_dia((c.primeiro_mes + make_interval(months => n.i))::date, c.dia_vencimento) as vencimento,
    case when n.i = c.parcelas - 1
      then c.valor - c.valor_base * (c.parcelas - 1)
      else c.valor_base end as valor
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

create or replace function public.fin_gerar_ocorrencias()
returns integer language plpgsql security invoker set search_path = '' as $$
declare c public.fin_compromissos%rowtype; i integer; v date; quantidade integer := 0; inseridos integer;
begin
  if public.is_admin() is distinct from true then raise exception 'nao_autorizado' using errcode = '42501'; end if;
  for c in select * from public.fin_compromissos where ativo and deleted_at is null for update loop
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

commit;
