// src/pages/ExpensesPage.jsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { useAuth } from '../context/AuthContext';
import { TabBar, Button, EmptyState, ErrorMsg, Card, SectionLabel, Sheet, FloatingActions } from '../lib/ui';
import {
  EXPENSE_METHODS, EXPENSE_METHOD_MAP, PAYMENT_TYPE_MAP, CARD_INFO, CARDS,
  cardDueDates, fmtBRL, fmtDate, fmtDateShort, cardOwed, lenderOwed,
} from '../lib/constants';
import { todayInBrazil } from '../lib/orderSettlement';
import ExpenseForm from '../components/ExpenseForm';
import ExpenseCard from '../components/ExpenseCard';
import PaymentForm from '../components/PaymentForm';
import PaymentCard from '../components/PaymentCard';
import OrderSettlement from '../components/OrderSettlement';
import SettlementHistory from '../components/SettlementHistory';

const TABS = [
  { id: 'visao',      label: 'Visão geral' },
  { id: 'saldo',      label: 'Saldo'      },
  { id: 'repasses',   label: 'Repasses'   },
  { id: 'gastos',     label: 'Gastos'     },
  { id: 'pagamentos', label: 'Pagamentos' },
  { id: 'cartoes',    label: 'Cartões'    },
];

const CATS = ['todas', 'pessoal', 'empresarial'];
const FINANCIAL_PAGE_SIZE = 500;

async function fetchAllFinancialRows(table, dateColumn) {
  let rows = [];
  let expected = null;
  for (let offset = 0; expected === null || offset < expected; offset += FINANCIAL_PAGE_SIZE) {
    const { data, error, count } = await supabase.from(table).select('*', { count: 'exact' })
      .order(dateColumn, { ascending: false }).order('created_at', { ascending: false })
      .range(offset, offset + FINANCIAL_PAGE_SIZE - 1);
    if (error || count === null || !data || (data.length === 0 && offset < count)) {
      return { data: null, error: error?.message || 'Não foi possível carregar todos os registros financeiros.' };
    }
    if (expected !== null && count !== expected) {
      return { data: null, error: 'Os registros mudaram durante a consulta. Atualize para calcular novamente.' };
    }
    expected = count;
    rows = rows.concat(data);
    if (new Set(rows.map(row => row.id)).size !== rows.length) {
      return { data: null, error: 'Não foi possível carregar todos os registros financeiros.' };
    }
    if (data.length < FINANCIAL_PAGE_SIZE && rows.length < expected) {
      return { data: null, error: 'A consulta não retornou todos os registros financeiros.' };
    }
  }
  return { data: rows, error: null };
}

export default function ExpensesPage() {
  const { signOut, profile } = useAuth();
  const [tab, setTab] = useState('visao');
  const [expenses, setExpenses] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [expensesError, setExpensesError] = useState('');
  const [paymentsError, setPaymentsError] = useState('');
  const [filterCat, setFilterCat] = useState('todas');
  const [filterMethod, setFilterMethod] = useState('');
  const [filterUser, setFilterUser] = useState('');
  const [movementType, setMovementType] = useState('todos');
  const [movementPeriod, setMovementPeriod] = useState(30);

  // formulários flutuantes
  const [expenseSheetOpen, setExpenseSheetOpen] = useState(false);
  const [paymentPreset, setPaymentPreset] = useState(undefined); // undefined = fechado

  const loadExpenses = useCallback(async () => {
    setLoading(true);
    setExpensesError('');
    const result = await fetchAllFinancialRows('expenses', 'purchase_date');
    if (result.error) {
      setExpensesError(result.error);
      setLoading(false);
      return;
    }
    setExpenses(result.data);
    setLoading(false);
  }, []);

  const loadPayments = useCallback(async () => {
    setPaymentsLoading(true);
    setPaymentsError('');
    const result = await fetchAllFinancialRows('payments', 'payment_date');
    if (result.error) {
      setPaymentsError(result.error);
      setPaymentsLoading(false);
      return;
    }
    setPayments(result.data);
    setPaymentsLoading(false);
  }, []);

  // gastos e pagamentos são carregados sempre — cartões e saldos de dívida
  // dependem dos dois, mesmo em abas diferentes.
  useEffect(() => { loadExpenses(); }, [loadExpenses]);
  useEffect(() => { loadPayments(); }, [loadPayments]);

  function reloadAll() {
    loadExpenses();
    loadPayments();
  }

  const visibleExpenses = useMemo(() => expenses.filter(e =>
    (filterCat === 'todas' || e.category === filterCat) &&
    (!filterMethod || e.payment_method === filterMethod) &&
    (!filterUser || e.registered_by_name === filterUser)
  ), [expenses, filterCat, filterMethod, filterUser]);
  const visiblePayments = useMemo(() => payments.filter(p =>
    (filterCat === 'todas' || p.category === filterCat) &&
    (!filterUser || p.registered_by_name === filterUser)
  ), [payments, filterCat, filterUser]);

  const allUsers = [...new Set([
    ...expenses.map(e => e.registered_by_name),
    ...payments.map(p => p.registered_by_name),
  ])].filter(Boolean);

  const totalExpenses = visibleExpenses.reduce((s, e) => s + Number(e.amount), 0);
  const totalPayments = visiblePayments.reduce((s, p) => s + Number(p.amount), 0);
  const recordedExpenses = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const recordedPayments = payments.reduce((s, p) => s + Number(p.amount), 0);
  const byCategory = cat => visibleExpenses.filter(e => e.category === cat).reduce((s, e) => s + Number(e.amount), 0);
  const dashboardByCategory = cat => expenses.filter(e => e.category === cat).reduce((s, e) => s + Number(e.amount), 0);
  const cardSummaries = CARDS.map(key => ({
    key,
    info: CARD_INFO[key],
    due: cardDueDates(key),
    owed: cardOwed(key, expenses, payments),
  }));
  const totalCardDebt = cardSummaries.reduce((sum, card) => sum + card.owed, 0);
  const dashboardLoading = loading || paymentsLoading;
  const dashboardError = expensesError || paymentsError;

  const recentMovements = useMemo(() => {
    const cutoff = new Date(`${todayInBrazil()}T00:00:00Z`);
    cutoff.setUTCDate(cutoff.getUTCDate() - movementPeriod);
    const cutoffDate = cutoff.toISOString().slice(0, 10);
    const expenseMovements = expenses.map(e => ({
      id: `expense-${e.id}`,
      kind: 'gasto',
      date: e.purchase_date,
      description: e.description,
      category: e.category,
      reference: EXPENSE_METHOD_MAP[e.payment_method]?.label ?? e.payment_method,
      amount: Number(e.amount),
      registeredBy: e.registered_by_name,
    }));
    const paymentMovements = payments.map(p => ({
      id: `payment-${p.id}`,
      kind: 'pagamento',
      date: p.payment_date,
      description: PAYMENT_TYPE_MAP[p.payment_type]?.label ?? p.payment_type,
      category: p.category,
      reference: CARD_INFO[p.reference]?.label ?? p.reference,
      amount: Number(p.amount),
      registeredBy: p.registered_by_name,
    }));

    return [...expenseMovements, ...paymentMovements]
      .filter(m => m.date >= cutoffDate && (movementType === 'todos' || m.kind === movementType))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [expenses, payments, movementPeriod, movementType]);

  function openPayCard(cardKey) {
    setPaymentPreset({ payment_type: 'fatura_cartao', reference: cardKey, category: 'pessoal' });
  }

  function openPayExpense(e) {
    if (e.payment_method === 'emprestado') {
      setPaymentPreset({ payment_type: 'quitacao_emprestado', reference: e.lender_name, category: e.category });
    } else if (e.payment_method === 'emprestimo') {
      setPaymentPreset({ payment_type: 'quitacao_emprestimo', reference: e.description, category: e.category });
    }
  }

  function Filters({ showMethod = false }) {
    return (
      <div className="mb-4 flex flex-wrap gap-2">
        {CATS.map(c => (
          <button key={c} onClick={() => setFilterCat(c)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold capitalize transition ${
              filterCat === c ? 'bg-brand-500 text-white' : 'bg-white text-gray-500 border border-gray-200'
            }`}>{c}</button>
        ))}
        {showMethod && (
          <select value={filterMethod} onChange={e => setFilterMethod(e.target.value)}
            className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-600">
            <option value="">Todos métodos</option>
            {EXPENSE_METHODS.map(m => <option key={m.value} value={m.value}>{m.icon} {m.label}</option>)}
          </select>
        )}
        {allUsers.length > 1 && (
          <select value={filterUser} onChange={e => setFilterUser(e.target.value)}
            className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-600">
            <option value="">Todos usuários</option>
            {allUsers.map(u => <option key={u} value={u}>{u}</option>)}
          </select>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 pb-32">
      {/* cabeçalho */}
      <div className="sticky top-0 z-10 border-b border-gray-200 bg-white shadow-sm">
        <div className="mx-auto max-w-6xl px-4 pt-3 pb-0">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <p className="font-bold text-gray-800">Financeiro</p>
              <p className="text-xs text-gray-400">Olá, {profile?.name}</p>
            </div>
            <div className="flex items-center gap-3">
              <Link to="/admin" className="text-xs font-medium text-brand-600 hover:underline">← Pedidos</Link>
              <Button variant="ghost" onClick={signOut}>Sair</Button>
            </div>
          </div>
          <TabBar tabs={TABS} active={tab} onChange={setTab} />
        </div>
      </div>

      <main className="mx-auto max-w-6xl px-4 pt-5">

        {tab === 'visao' && (
          <div className="space-y-4">
            {expensesError && <ErrorMsg message={`Erro ao carregar gastos: ${expensesError}`} />}
            {paymentsError && <ErrorMsg message={`Erro ao carregar pagamentos: ${paymentsError}`} />}
            <section aria-label="Resumo de gastos registrados"
              className="rounded-2xl bg-gray-900 p-5 text-white shadow-sm sm:p-7">
              <div className="grid gap-6 sm:grid-cols-[1.3fr_1fr] sm:items-center">
                <div>
                  <p className="text-sm font-medium text-gray-300">Gastos registrados</p>
                  <p className="mt-2 text-3xl font-extrabold tracking-tight tabular-nums sm:text-4xl">
                  {expensesError ? 'Indisponível' : loading ? 'Carregando...' : `R$ ${fmtBRL(recordedExpenses)}`}
                  </p>
                  <p className="mt-2 max-w-lg text-sm text-gray-300">
                    Soma dos valores lançados em gastos. Não representa saldo bancário nem dinheiro disponível em conta.
                  </p>
                </div>
                <div>
                  <div className="mb-3 flex h-2 overflow-hidden rounded-full bg-gray-700"
                    role="img"
                    aria-label={loading ? 'Carregando distribuição dos gastos' : expensesError
                      ? 'Distribuição dos gastos indisponível'
                      : `Distribuição dos gastos: pessoal R$ ${fmtBRL(dashboardByCategory('pessoal'))}, empresarial R$ ${fmtBRL(dashboardByCategory('empresarial'))}`}>
                    {!loading && !expensesError && recordedExpenses > 0 && (
                      <>
                        <span className="bg-indigo-300" style={{ width: `${dashboardByCategory('pessoal') / recordedExpenses * 100}%` }} />
                        <span className="bg-emerald-300" style={{ width: `${dashboardByCategory('empresarial') / recordedExpenses * 100}%` }} />
                      </>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <p className="text-gray-300">Pessoal</p>
                      <p className="mt-1 font-semibold tabular-nums">
                        {expensesError ? 'Indisponível' : loading ? 'Carregando...' : `R$ ${fmtBRL(dashboardByCategory('pessoal'))}`}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-300">Empresarial</p>
                      <p className="mt-1 font-semibold tabular-nums">
                        {expensesError ? 'Indisponível' : loading ? 'Carregando...' : `R$ ${fmtBRL(dashboardByCategory('empresarial'))}`}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <div className="grid gap-4 md:grid-cols-3">
              <Card className="h-full">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-gray-500">Cartões a pagar</p>
                    <p className="mt-1 text-2xl font-extrabold text-gray-900 tabular-nums">
                      {dashboardError ? 'Indisponível' : dashboardLoading ? 'Carregando...' : `R$ ${fmtBRL(totalCardDebt)}`}
                    </p>
                  </div>
                  <span aria-hidden="true" className="rounded-xl bg-indigo-50 px-3 py-2 text-lg">💳</span>
                </div>
                {!dashboardError && !dashboardLoading && <ul className="mt-4 space-y-3">
                  {cardSummaries.map(card => (
                    <li key={card.key} className="flex items-center justify-between gap-3 border-t border-gray-100 pt-3">
                      <div>
                        <p className="text-sm font-semibold text-gray-800">{card.info.label}</p>
                        {card.due && <p className="text-xs text-gray-500">Vence {fmtDateShort(card.due.dueDate)}</p>}
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-semibold tabular-nums text-gray-800">R$ {fmtBRL(card.owed)}</p>
                        {card.owed > 0.005 && (
                          <button type="button" onClick={() => openPayCard(card.key)}
                            className="text-xs font-semibold text-brand-600 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                            Pagar fatura
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>}
                <p className="mt-3 text-xs text-gray-500">
                  Saldo calculado pelos gastos e pagamentos registrados. Datas seguem os vencimentos configurados para cada cartão.
                </p>
              </Card>

              <Card className="h-full">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-gray-500">Pagamentos registrados</p>
                    <p className="mt-1 text-2xl font-extrabold text-gray-900 tabular-nums">
                      {paymentsError ? 'Indisponível' : paymentsLoading ? 'Carregando...' : `R$ ${fmtBRL(recordedPayments)}`}
                    </p>
                    {!paymentsError && !paymentsLoading && (
                      <p className="mt-1 text-xs text-gray-500">{payments.length} registro(s) no histórico</p>
                    )}
                  </div>
                  <span aria-hidden="true" className="rounded-xl bg-emerald-50 px-3 py-2 text-lg">↗</span>
                </div>
                {paymentsLoading ? (
                  <p className="mt-4 text-sm text-gray-500">Carregando pagamentos...</p>
                ) : paymentsError ? (
                  <p className="mt-4 text-sm text-rose-700">Pagamentos indisponíveis.</p>
                ) : payments.length === 0 ? (
                  <p className="mt-4 text-sm text-gray-500">Nenhum pagamento registrado ainda.</p>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {payments.slice(0, 3).map(p => (
                      <li key={p.id} className="flex items-center justify-between gap-3 border-t border-gray-100 pt-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-gray-800">
                            {CARD_INFO[p.reference]?.label ?? p.reference}
                          </p>
                          <p className="text-xs text-gray-500">{fmtDate(p.payment_date)}</p>
                        </div>
                        <p className="shrink-0 text-sm font-semibold tabular-nums text-emerald-700">R$ {fmtBRL(p.amount)}</p>
                      </li>
                    ))}
                  </ul>
                )}
                <button type="button" onClick={() => setTab('pagamentos')}
                  className="mt-4 text-sm font-semibold text-brand-600 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                  Ver pagamentos
                </button>
              </Card>

              <OrderSettlement compact onViewDetails={() => setTab('repasses')} />
            </div>

            <section aria-label="Histórico de gastos e pagamentos" className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">Movimentações recentes</h2>
                  <p className="text-xs text-gray-500">Gastos e pagamentos lançados no controle financeiro.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <div className="inline-flex rounded-xl bg-gray-100 p-1" role="group" aria-label="Filtrar movimentações">
                    {[
                      ['todos', 'Tudo'],
                      ['gasto', 'Gastos'],
                      ['pagamento', 'Pagamentos'],
                    ].map(([value, label]) => (
                      <button key={value} type="button" aria-pressed={movementType === value}
                        onClick={() => setMovementType(value)}
                        className={`rounded-lg px-3 py-2 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${
                          movementType === value ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
                        }`}>
                        {label}
                      </button>
                    ))}
                  </div>
                  <label className="sr-only" htmlFor="finance-movement-period">Período das movimentações</label>
                  <select id="finance-movement-period" value={movementPeriod}
                    onChange={event => setMovementPeriod(Number(event.target.value))}
                    className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                    <option value={7}>Últimos 7 dias</option>
                    <option value={30}>Últimos 30 dias</option>
                    <option value={90}>Últimos 90 dias</option>
                  </select>
                </div>
              </div>

              {dashboardLoading ? (
                <p className="py-8 text-center text-sm text-gray-500">Carregando movimentações...</p>
              ) : dashboardError ? (
                <p className="py-8 text-center text-sm text-rose-700">Movimentações indisponíveis.</p>
              ) : recentMovements.length === 0 ? (
                <p className="py-8 text-center text-sm text-gray-500">Nenhum gasto ou pagamento neste período.</p>
              ) : (
                <ul className="mt-3 divide-y divide-gray-100">
                  {recentMovements.map(movement => (
                    <li key={movement.id} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 py-3 sm:grid-cols-[76px_1fr_150px_auto]">
                      <span className="text-xs tabular-nums text-gray-500">{fmtDate(movement.date)}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-gray-800">{movement.description}</span>
                        <span className="block truncate text-xs text-gray-500">
                          {movement.kind === 'gasto' ? 'Gasto' : 'Pagamento'} · {movement.category} · {movement.reference}
                        </span>
                      </span>
                      <span className="hidden truncate text-sm text-gray-500 sm:block">{movement.registeredBy}</span>
                      <span className="whitespace-nowrap text-right text-sm font-bold tabular-nums text-gray-800">
                        R$ {fmtBRL(movement.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs text-gray-500">
                Receitas de pedidos são estimadas separadamente na seção Repasses; estes registros não incluem saldo bancário.
              </p>
            </section>
          </div>
        )}

        {tab === 'saldo' && <SettlementHistory />}
        {tab === 'repasses' && <OrderSettlement />}

        {/* ── gastos ── */}
        {tab === 'gastos' && (
          <>
            <div className="mb-4 grid grid-cols-3 gap-2">
              {[
                { l: 'Total',       v: totalExpenses,          c: 'text-gray-800'   },
                { l: 'Pessoal',     v: byCategory('pessoal'),  c: 'text-indigo-700' },
                { l: 'Empresarial', v: byCategory('empresarial'), c: 'text-emerald-700' },
              ].map(r => (
                <Card key={r.l} className="text-center py-3">
                  <p className="text-xs text-gray-400">{r.l}</p>
                  <p className={`text-base font-bold ${r.c}`}>R$ {fmtBRL(r.v)}</p>
                </Card>
              ))}
            </div>
            <Filters showMethod />
            {expensesError && <ErrorMsg message={`Erro ao carregar gastos: ${expensesError}`} />}
            {loading && <p className="text-sm text-gray-400">Carregando...</p>}
            {!loading && !expensesError && visibleExpenses.length === 0 && <EmptyState message="Nenhum gasto registrado ainda." />}
            <div className="space-y-3">
              {visibleExpenses.map(e => {
                const isDebt = e.payment_method === 'emprestado' || e.payment_method === 'emprestimo';
                const remaining = e.payment_method === 'emprestado'
                  ? lenderOwed(e.lender_name, expenses, payments)
                  : undefined;
                return (
                  <ExpenseCard key={e.id} expense={e}
                    remaining={isDebt ? remaining : undefined}
                    onPay={isDebt ? openPayExpense : undefined} />
                );
              })}
            </div>
          </>
        )}

        {/* ── pagamentos ── */}
        {tab === 'pagamentos' && (
          <>
            <div className="mb-4 grid grid-cols-2 gap-2">
              <Card className="text-center py-3">
                <p className="text-xs text-gray-400">Total pago</p>
                <p className="text-base font-bold text-green-700">R$ {fmtBRL(totalPayments)}</p>
              </Card>
              <Card className="text-center py-3">
                <p className="text-xs text-gray-400">Registros</p>
                <p className="text-base font-bold text-gray-700">{payments.length}</p>
              </Card>
            </div>
            <Filters />
            {paymentsError && <ErrorMsg message={`Erro ao carregar pagamentos: ${paymentsError}`} />}
            {paymentsLoading && <p className="text-sm text-gray-400">Carregando...</p>}
            {!paymentsLoading && !paymentsError && visiblePayments.length === 0 && <EmptyState message="Nenhum pagamento registrado ainda." />}
            <div className="space-y-3">{visiblePayments.map(p => <PaymentCard key={p.id} payment={p} />)}</div>
          </>
        )}

        {/* ── cartões ── */}
        {tab === 'cartoes' && (
          <div className="space-y-3">
            <SectionLabel>Fechamento, vencimento e saldo dos cartões</SectionLabel>
            {CARDS.map(key => {
              const info = CARD_INFO[key];
              const d = cardDueDates(key);
              if (!d) return null;
              const owed = cardOwed(key, expenses, payments);
              return (
                <Card key={key}>
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <p className="font-semibold text-gray-800">{info.label}</p>
                    <div className="text-right">
                      <p className="text-xs text-gray-400 leading-none mb-0.5">A pagar</p>
                      <p className="text-lg font-bold text-gray-900 leading-none">R$ {fmtBRL(owed)}</p>
                    </div>
                  </div>
                  <div className="mb-3 grid grid-cols-2 gap-3">
                    <div className={`rounded-xl p-3 text-center ${d.daysToClose <= 3 ? 'bg-red-50' : 'bg-gray-50'}`}>
                      <p className="text-xs text-gray-400 mb-0.5">Fecha em</p>
                      <p className="text-sm font-bold text-gray-800">{fmtDateShort(d.closeDate)}</p>
                      <p className={`text-xs font-medium mt-0.5 ${d.daysToClose <= 3 ? 'text-red-600' : 'text-gray-400'}`}>
                        {d.daysToClose <= 0 ? 'Hoje!' : `${d.daysToClose} dias`}
                      </p>
                    </div>
                    <div className={`rounded-xl p-3 text-center ${d.daysToDue <= 5 ? 'bg-amber-50' : 'bg-gray-50'}`}>
                      <p className="text-xs text-gray-400 mb-0.5">Vence em</p>
                      <p className="text-sm font-bold text-gray-800">{fmtDateShort(d.dueDate)}</p>
                      <p className={`text-xs font-medium mt-0.5 ${d.daysToDue <= 5 ? 'text-amber-600' : 'text-gray-400'}`}>
                        {d.daysToDue <= 0 ? 'Vencido!' : `${d.daysToDue} dias`}
                      </p>
                    </div>
                  </div>
                  <Button variant="success" size="sm" type="button"
                    disabled={owed <= 0.005} onClick={() => openPayCard(key)}>
                    💸 Pagar fatura
                  </Button>
                </Card>
              );
            })}
            <p className="text-xs text-gray-400 text-center pt-1">Datas ajustadas para o próximo dia útil quando caem em fim de semana.</p>
          </div>
        )}
      </main>

      {/* botões flutuantes: + Gasto / Pagar */}
      <FloatingActions
        onNewExpense={() => setExpenseSheetOpen(true)}
        onPay={() => setPaymentPreset(null)}
      />

      {/* formulário de novo gasto */}
      <Sheet open={expenseSheetOpen} onClose={() => setExpenseSheetOpen(false)} title="Novo gasto">
        <ExpenseForm onSaved={() => { reloadAll(); setExpenseSheetOpen(false); setTab('gastos'); }} />
      </Sheet>

      {/* formulário de pagamento — paymentPreset === null: livre; objeto: pré-preenchido/travado */}
      <Sheet open={paymentPreset !== undefined} onClose={() => setPaymentPreset(undefined)}
        title={paymentPreset ? 'Pagar' : 'Novo pagamento'}>
        <PaymentForm preset={paymentPreset || undefined}
          onSaved={() => { reloadAll(); setPaymentPreset(undefined); setTab('pagamentos'); }} />
      </Sheet>
    </div>
  );
}
