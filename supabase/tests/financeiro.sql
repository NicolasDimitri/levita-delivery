-- Run against an isolated test project after the financial migrations; all changes roll back.
begin;

insert into auth.users(id) values
  ('fd000000-0000-4000-8000-000000000001'),
  ('fd000000-0000-4000-8000-000000000002'),
  ('fd000000-0000-4000-8000-000000000003');
insert into public.profiles(id, role, name) values
  ('fd000000-0000-4000-8000-000000000001', 'admin', 'Financeiro admin 1'),
  ('fd000000-0000-4000-8000-000000000002', 'admin', 'Financeiro admin 2'),
  ('fd000000-0000-4000-8000-000000000003', 'driver', 'Financeiro entregador');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'fd000000-0000-4000-8000-000000000001', true);

do $$
begin
  if public.fin_inicio_ciclo('2026-12-23') <> '2026-12-23' or
     public.fin_inicio_ciclo('2026-12-29') <> '2026-12-23' or
     public.fin_inicio_ciclo('2026-12-30') <> '2026-12-30' or
     public.fin_inicio_ciclo('2027-01-01') <> '2026-12-30' then
    raise exception 'Ciclo quarta-terca incorreto';
  end if;
  if public.fin_vencimento('2024-01-31', 'mensal', 1) <> '2024-02-29' or
     public.fin_vencimento('2025-01-31', 'mensal', 1) <> '2025-02-28' or
     public.fin_vencimento('2025-01-31', 'mensal', 2) <> '2025-03-31' or
     public.fin_vencimento('2025-12-31', 'mensal', 1) <> '2026-01-31' or
     public.fin_vencimento('2025-12-30', 'semanal', 1) <> '2026-01-06' then
    raise exception 'Vencimento de compromisso incorreto';
  end if;
end;
$$;

insert into public.fin_contas(id, nome, saldo_inicial) values
  ('fd100000-0000-4000-8000-000000000001', 'Conta teste financeiro', 1000);
do $$
begin
  begin
    insert into public.fin_contas(nome, saldo_inicial) values ('Saldo invalido', 'NaN'::numeric);
    raise exception 'Saldo NaN foi aceito';
  exception when check_violation then null;
  end;
end;
$$;
insert into public.fin_cartoes(id, nome, limite, dia_fechamento, dia_vencimento) values
  ('fd200000-0000-4000-8000-000000000001', 'Cartao teste financeiro', 1000, 20, 10);
insert into public.fin_movimentos(id, data, tipo, valor, local, parcelas, cartao_id) values
  ('fd300000-0000-4000-8000-000000000001', '2025-01-20', 'saida', 100, 'Compra', 3, 'fd200000-0000-4000-8000-000000000001'),
  ('fd300000-0000-4000-8000-000000000002', '2025-01-21', 'saida', 9, 'Compra depois', 1, 'fd200000-0000-4000-8000-000000000001');

do $$
begin
  if exists (select 1 from public.fin_cartoes where id in
      ('ca000000-0000-4000-8000-000000000001', 'ca000000-0000-4000-8000-000000000002')
      and (dia_fechamento is not null or dia_vencimento is not null)) then
    raise exception 'Datas de cartoes ainda nao foram confirmadas';
  end if;
  if (select em_uso from public.fin_cartoes_uso where id = 'fd200000-0000-4000-8000-000000000001') is distinct from 109 or
     (select valor from public.fin_faturas where cartao_id = 'fd200000-0000-4000-8000-000000000001' and vencimento = '2025-02-10') is distinct from 33.33 or
     (select valor from public.fin_faturas where cartao_id = 'fd200000-0000-4000-8000-000000000001' and vencimento = '2025-03-10') is distinct from 42.33 or
     (select valor from public.fin_faturas where cartao_id = 'fd200000-0000-4000-8000-000000000001' and vencimento = '2025-04-10') is distinct from 33.34 then
    raise exception 'Fatura ou distribuicao de parcelas incorreta';
  end if;
end;
$$;

select public.fin_pagar_fatura('fd200000-0000-4000-8000-000000000001', 'fd100000-0000-4000-8000-000000000001', 40, 'fd300000-0000-4000-8000-000000000003');
select public.fin_pagar_fatura('fd200000-0000-4000-8000-000000000001', 'fd100000-0000-4000-8000-000000000001', 40, 'fd300000-0000-4000-8000-000000000003');
do $$
begin
  if (select em_uso from public.fin_cartoes_uso where id = 'fd200000-0000-4000-8000-000000000001') is distinct from 69 or
     (select em_aberto from public.fin_faturas where cartao_id = 'fd200000-0000-4000-8000-000000000001' and vencimento = '2025-02-10') is distinct from 0 or
     (select em_aberto from public.fin_faturas where cartao_id = 'fd200000-0000-4000-8000-000000000001' and vencimento = '2025-03-10') is distinct from 35.66 or
     (select saldo from public.fin_saldos where id = 'fd100000-0000-4000-8000-000000000001') is distinct from 960 then
    raise exception 'Pagamento parcial ou repetido de fatura incorreto';
  end if;
end;
$$;

insert into public.fin_cartoes(id, nome, limite, dia_fechamento, dia_vencimento) values
  ('fd200000-0000-4000-8000-000000000002', 'Cartao arredondamento', 1000, 31, 5),
  ('fd200000-0000-4000-8000-000000000003', 'Cartao sem datas', 1000, null, null);
insert into public.fin_movimentos(id, data, tipo, valor, local, parcelas, cartao_id) values
  ('fd300000-0000-4000-8000-000000000006', '2025-02-28', 'saida', 100, 'Compra arredondada', 6, 'fd200000-0000-4000-8000-000000000002'),
  ('fd300000-0000-4000-8000-000000000007', '2025-02-28', 'saida', 0.12, 'Compra centavos', 24, 'fd200000-0000-4000-8000-000000000002'),
  ('fd300000-0000-4000-8000-000000000008', '2025-02-28', 'saida', 5, 'Compra sem datas', 1, 'fd200000-0000-4000-8000-000000000003');
do $$
begin
  if (select valor from public.fin_faturas where cartao_id = 'fd200000-0000-4000-8000-000000000002' and vencimento = '2025-03-05') is distinct from 16.67 or
     (select valor from public.fin_faturas where cartao_id = 'fd200000-0000-4000-8000-000000000002' and vencimento = '2025-08-05') is distinct from 16.65 or
     (select sum(valor) from public.fin_faturas where cartao_id = 'fd200000-0000-4000-8000-000000000002') is distinct from 100.12 or
     exists (select 1 from public.fin_faturas where cartao_id = 'fd200000-0000-4000-8000-000000000002' and valor < 0) or
     exists (select 1 from public.fin_faturas where cartao_id = 'fd200000-0000-4000-8000-000000000003') then
    raise exception 'Fechamento em mes curto, arredondamento ou datas indefinidas incorretos';
  end if;
  begin
    perform public.fin_pagar_fatura('fd200000-0000-4000-8000-000000000001',
      'fd100000-0000-4000-8000-000000000001', 70, 'fd300000-0000-4000-8000-000000000009');
    raise exception 'Pagamento acima do limite em uso foi aceito';
  exception when raise_exception then
    if sqlerrm <> 'valor_excede_uso' then raise; end if;
  end;
end;
$$;

insert into public.fin_contas_pagar(id, descricao, vencimento, valor) values
  ('fd400000-0000-4000-8000-000000000001', 'Conta teste', '2026-12-31', 25);
select public.fin_pagar_conta('fd400000-0000-4000-8000-000000000001', 'fd100000-0000-4000-8000-000000000001', 'fd300000-0000-4000-8000-000000000004');
select public.fin_pagar_conta('fd400000-0000-4000-8000-000000000001', 'fd100000-0000-4000-8000-000000000001', 'fd300000-0000-4000-8000-000000000004');
select public.fin_excluir_movimento('fd300000-0000-4000-8000-000000000004');
select public.fin_desfazer_pagamento('fd400000-0000-4000-8000-000000000001');
select public.fin_pagar_conta('fd400000-0000-4000-8000-000000000001', 'fd100000-0000-4000-8000-000000000001', 'fd300000-0000-4000-8000-000000000004');
do $$
begin
  if (select saldo from public.fin_saldos where id = 'fd100000-0000-4000-8000-000000000001') is distinct from 960 or
     (select paga from public.fin_contas_pagar where id = 'fd400000-0000-4000-8000-000000000001') is distinct from false then
    raise exception 'Desfazer pagamento nao restaurou o saldo';
  end if;
end;
$$;

select public.fin_pagar_conta('fd400000-0000-4000-8000-000000000001', 'fd100000-0000-4000-8000-000000000001', 'fd300000-0000-4000-8000-000000000005');
update public.fin_movimentos set deleted_at = now() where id = 'fd300000-0000-4000-8000-000000000005';
do $$
begin
  if (select paga from public.fin_contas_pagar where id = 'fd400000-0000-4000-8000-000000000001') is distinct from false then
    raise exception 'Excluir movimento deve reabrir a conta';
  end if;
end;
$$;
update public.fin_movimentos set deleted_at = null where id = 'fd300000-0000-4000-8000-000000000005';
do $$
begin
  if (select paga from public.fin_contas_pagar where id = 'fd400000-0000-4000-8000-000000000001') is distinct from true then
    raise exception 'Restaurar movimento deve restaurar pagamento';
  end if;
end;
$$;

insert into public.fin_compromissos(id, tipo, frequencia, descricao, valor, primeiro_vencimento, total_parcelas)
values ('fd500000-0000-4000-8000-000000000001', 'parcelado', 'mensal', 'Compromisso teste', 10,
  (now() at time zone 'America/Fortaleza')::date, 3);
select public.fin_gerar_ocorrencias();
select public.fin_gerar_ocorrencias();
do $$
begin
  if (select count(*) from public.fin_contas_pagar where compromisso_id = 'fd500000-0000-4000-8000-000000000001') <> 1 then
    raise exception 'Geracao de ocorrencias duplicada ou ausente';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', 'fd000000-0000-4000-8000-000000000002', true);
do $$
begin
  if not exists (select 1 from public.fin_contas where id = 'fd100000-0000-4000-8000-000000000001') then
    raise exception 'Administradores devem compartilhar os dados';
  end if;
end;
$$;
select set_config('request.jwt.claim.sub', 'fd000000-0000-4000-8000-000000000003', true);
do $$
begin
  if exists (select 1 from public.fin_contas) or exists (select 1 from public.fin_saldos) then
    raise exception 'Entregador nao deve acessar dados financeiros';
  end if;
  begin
    perform public.fin_gerar_ocorrencias();
    raise exception 'Entregador conseguiu chamar RPC financeiro';
  exception when insufficient_privilege then null;
  end;
end;
$$;
rollback;
