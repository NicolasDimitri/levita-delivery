begin;

alter table public.fin_contas add constraint fin_contas_saldo_finito
  check (saldo_inicial <> 'NaN'::numeric);
alter table public.fin_cartoes add constraint fin_cartoes_limite_finito
  check (limite <> 'NaN'::numeric);
alter table public.fin_compromissos add constraint fin_compromissos_valor_finito
  check (valor <> 'NaN'::numeric);
alter table public.fin_movimentos add constraint fin_movimentos_valor_finito
  check (valor <> 'NaN'::numeric);
alter table public.fin_contas_pagar add constraint fin_contas_pagar_valor_finito
  check (valor <> 'NaN'::numeric);

commit;
