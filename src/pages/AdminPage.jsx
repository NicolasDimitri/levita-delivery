// src/pages/AdminPage.jsx
import { useEffect, useState, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { useAuth } from '../context/AuthContext';
import { TabBar, Button, EmptyState, Badge, ErrorMsg, Sheet, CurrencyInput, Input, ToggleGroup } from '../lib/ui';
import { fmtBRL } from '../lib/constants';
import { ordersForActiveColumn } from '../lib/activeOrders';
import { getOrderDestinationCoordinates } from '../../lib/deliveryAddress.js';
import { isOwnDelivery } from '../../lib/orderFulfillment.js';
import {
  getStoreRouteMetricsGraceDeadline,
  isStoreRouteMetricsPending
} from '../../lib/storeRouteMetricsGrace.js';
import { useDriverBalances } from '../lib/useDriverBalances';
import DriverRideHistory from '../components/DriverRideHistory';
import DriverPayment from '../components/DriverPayment';
import { useApi } from '../lib/useApi';
import OrderCard from '../components/OrderCard';
import OrderDetails from '../components/OrderDetails';
import DeliverySupportToggle from '../components/DeliverySupportToggle';
import IfoodChatWidget from '../components/IfoodChatWidget';
import NavigationIcon from '../components/NavigationIcon';
import { IFOOD_HOMOLOGATION_ENABLED } from '../lib/featureFlags';

const ACTIVE_COLUMNS = [
  { status: 'recebido',   title: 'Novos pedidos' },
  { status: 'em_preparo', title: 'Em preparo'    },
  { status: 'pronto',     title: 'Pronto'        },
  { status: 'em_rota',    title: 'Em rota'       },
];

const TABS = [
  { id: 'ativos',      label: 'Ativos'      },
  { id: 'finalizados', label: 'Finalizados' },
  { id: 'entregadores', label: 'Entregadores' },
];

const ORDER_SELECT = '*, cliente:clientes(problematic, motivo_problematico), order_items(*, order_item_additions(*)), order_driver_acceptances(id, driver_name, accepted_at, assignment_type)';

function routeMetricsKey(order) {
  if (!isOwnDelivery(order)) return null;
  const coordinates = getOrderDestinationCoordinates(order);
  return coordinates ? `${coordinates.latitude}:${coordinates.longitude}` : null;
}

export default function AdminPage() {
  const { signOut, profile } = useAuth();
  const { call } = useApi();
  const [tab, setTab] = useState('ativos');
  const [mobileStatus, setMobileStatus] = useState('todos');
  const [openOrderId, setOpenOrderId] = useState(null);
  const [supportStatus, setSupportStatus] = useState(null);
  const [showMore, setShowMore] = useState(false);
  const [orders, setOrders] = useState([]);
  const [todaySummary, setTodaySummary] = useState(null);
  const [summaryError, setSummaryError] = useState('');
  const [finalOrders, setFinalOrders] = useState([]);
  const [registrations, setRegistrations] = useState([]);
  const drivers = registrations.filter(driver => driver.driver_approved);
  const [approving, setApproving] = useState(null);
  const [historyDriver, setHistoryDriver] = useState(null);
  const [driversLoaded, setDriversLoaded] = useState(false);
  const [driversError, setDriversError] = useState('');
  const { balances, loadBalances: loadDriverBalances, balanceError } = useDriverBalances();
  const [retryingEarnings, setRetryingEarnings] = useState(null);
  const [retryError, setRetryError] = useState('');
  const [adjustmentDriver, setAdjustmentDriver] = useState(null);
  const [adjustmentType, setAdjustmentType] = useState('credit');
  const [adjustmentAmount, setAdjustmentAmount] = useState('');
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [adjustmentError, setAdjustmentError] = useState('');
  const [adjustmentSaving, setAdjustmentSaving] = useState(false);
  const [copiedPixDriver, setCopiedPixDriver] = useState(null);
  const [withdrawError, setWithdrawError] = useState('');
  const [loading, setLoading] = useState(true);
  const [ordersError, setOrdersError] = useState('');
  const [routeMetricsBackfillBusy, setRouteMetricsBackfillBusy] = useState(false);
  const [routeMetricsBackfillMessage, setRouteMetricsBackfillMessage] = useState('');
  const [routeMetricsGraceTime, setRouteMetricsGraceTime] = useState(Date.now());
  const [finalOrdersError, setFinalOrdersError] = useState('');
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [storeRouteMetrics, setStoreRouteMetrics] = useState({});
  const routeMetricsRequests = useRef({});
  const routeMetricsRequestId = useRef(0);
  const driversRequest = useRef(0);
  const summaryRequest = useRef(0);
  const ordersRequest = useRef(0);
  const finalOrdersRequest = useRef(0);

  const loadStoreRouteMetrics = useCallback(async (ordersToMeasure) => {
    const orders = (ordersToMeasure || []).filter(order => order?.id);
    if (!orders.length) return;
    const requestId = ++routeMetricsRequestId.current;
    orders.forEach(order => { routeMetricsRequests.current[order.id] = requestId; });
    setStoreRouteMetrics(previous => {
      const next = { ...previous };
      orders.forEach(order => {
        const key = routeMetricsKey(order);
        const existing = next[order.id];
        if (key && existing?.key === key && existing.metrics) return;
        next[order.id] = { key };
      });
      return next;
    });
    for (let start = 0; start < orders.length; start += 6) {
      const batch = orders.slice(start, start + 6);
      try {
        const response = await call('/api/driver/request-withdrawal', {
          body: { action: 'get_store_metrics', orderIds: batch.map(order => order.id) }
        });
        const metricsById = new Map((response.metrics || []).map(metric => [metric.orderId, metric]));
        const feesById = new Map((response.fees || []).map(fee => [fee.orderId, fee]));
        setStoreRouteMetrics(previous => {
          const next = { ...previous };
          batch.forEach(order => {
            if (routeMetricsRequests.current[order.id] !== requestId) return;
            const key = routeMetricsKey(order);
            const existing = next[order.id];
            const metric = metricsById.get(order.id);
            next[order.id] = {
              key,
              metrics: metric || (existing?.key === key ? existing.metrics : undefined),
              fee: feesById.get(order.id) ?? (existing?.key === key && existing.fee ? existing.fee : null)
            };
          });
          return next;
        });
      } catch (error) {
        setStoreRouteMetrics(previous => {
          const next = { ...previous };
          batch.forEach(order => {
            if (routeMetricsRequests.current[order.id] === requestId) {
              const key = routeMetricsKey(order);
              const existing = next[order.id];
              if (!existing || existing.key !== key) next[order.id] = { key };
            }
          });
          return next;
        });
        console.error('Não foi possível carregar métricas de rota dos pedidos', error);
      }
    }
  }, [call]);

  const loadOrders = useCallback(async () => {
    const requestId = ++ordersRequest.current;
    const { data, error } = await supabase
      .from('orders').select(ORDER_SELECT)
      .not('status', 'in', '("entregue","cancelado")')
      .order('created_at', { ascending: false });
    if (requestId !== ordersRequest.current) return;
    if (error) {
      console.error('Não foi possível carregar os pedidos do administrador', error);
      setOrdersError('Não foi possível atualizar os pedidos. Verifique a conexão e tente novamente.');
    } else {
      setOrdersError('');
      await loadStoreRouteMetrics(data || []);
      if (requestId !== ordersRequest.current) return;
      setOrders(data || []);
    }
    setLoading(false);
  }, [loadStoreRouteMetrics]);

  async function backfillMissingRouteMetrics() {
    const missing = orders.filter(order =>
      routeMetricsKey(order) && !isStoreRouteMetricsPending(order) &&
      storeRouteMetrics[order.id]?.key === routeMetricsKey(order) &&
      !storeRouteMetrics[order.id]?.metrics && order.status !== 'cancelado'
    );
    if (!missing.length) return;

    setRouteMetricsBackfillBusy(true);
    setRouteMetricsBackfillMessage('');
    try {
      let updated = 0;
      for (let start = 0; start < missing.length; start += 6) {
        const batch = missing.slice(start, start + 6);
        const result = await call('/api/driver/request-withdrawal', {
          body: { action: 'backfill_store_metrics', orderIds: batch.map(order => order.id) }
        });
        updated += result.metrics?.length || 0;
      }
      await loadOrders();
      setRouteMetricsBackfillMessage(`${updated} pedido(s) processado(s).`);
    } catch (error) {
      setRouteMetricsBackfillMessage(`Não foi possível calcular as métricas antigas: ${error.message}`);
    } finally {
      setRouteMetricsBackfillBusy(false);
    }
  }

  const loadFinalOrders = useCallback(async () => {
    const requestId = ++finalOrdersRequest.current;
    const { data, error } = await supabase
      .from('orders').select(ORDER_SELECT)
      .in('status', ['entregue', 'cancelado'])
      .order('created_at', { ascending: false }).limit(50);
    if (requestId !== finalOrdersRequest.current) return;
    if (error) {
      console.error('Não foi possível carregar os pedidos finalizados', error);
      setFinalOrdersError('Não foi possível atualizar os pedidos finalizados. Verifique a conexão e tente novamente.');
      return;
    }
    const pending = [];
    let pendingError = null;
    for (let offset = 0; ; offset += 500) {
      const { data: page, error: pageError } = await supabase.from('orders').select(ORDER_SELECT)
        .in('status', ['entregue', 'cancelado'])
        .or('delivery_verification_token.not.is.null,delivery_credit_manual_required.eq.true')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 499);
      if (pageError) { pendingError = pageError; break; }
      pending.push(...(page || []));
      if ((page || []).length < 500) break;
    }
    if (requestId !== finalOrdersRequest.current) return;
    if (pendingError) console.error('Não foi possível carregar confirmações pendentes', pendingError);
    setFinalOrdersError(pendingError ? 'Não foi possível carregar todos os pedidos que exigem revisão manual.' : '');
    const orders = [...new Map([...(data || []), ...pending].map(order => [order.id, order])).values()]
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    await loadStoreRouteMetrics(orders);
    if (requestId !== finalOrdersRequest.current) return;
    setFinalOrders(orders);
  }, [loadStoreRouteMetrics]);

  const loadTodaySummary = useCallback(async () => {
    const requestId = ++summaryRequest.current;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    let count = 0;
    let total = 0;
    let offset = 0;
    const pageSize = 1000;
    while (true) {
      const { data, error } = await supabase.from('orders')
        .select('id, total_value')
        .gte('created_at', start.toISOString())
        .lt('created_at', end.toISOString())
        .neq('status', 'cancelado')
        .order('id')
        .range(offset, offset + pageSize - 1);
      if (requestId !== summaryRequest.current) return;
      if (error) {
        console.error('Não foi possível carregar o resumo de pedidos de hoje', error);
        setSummaryError('Não foi possível atualizar o resumo de hoje.');
        setTodaySummary(null);
        return;
      }
      count += data.length;
      total += data.reduce((sum, order) => sum + Number(order.total_value), 0);
      if (data.length < pageSize) break;
      offset += pageSize;
    }
    setSummaryError('');
    setTodaySummary({ count, total });
  }, []);

  const loadDrivers = useCallback(async () => {
    const requestId = ++driversRequest.current;
    const { data, error } = await supabase.from('profiles')
      .select('id, name, phone, pix_key, driver_approved').eq('role', 'driver')
      .order('driver_approved').order('name');
    if (requestId !== driversRequest.current) return;
    if (error) {
      console.error('Não foi possível carregar os entregadores', error);
      setDriversError('Não foi possível carregar os entregadores.');
      setDriversLoaded(false);
      return;
    }
    setDriversError('');
    setRegistrations(data || []);
    setDriversLoaded(true);
  }, []);

  async function approveDriver(id) {
    setApproving(id);
    setWithdrawError('');
    try {
      const { error } = await supabase.rpc('approve_driver', { p_driver_id: id });
      if (error) throw error;
    } catch (error) {
      setWithdrawError(`Não foi possível confirmar a aprovação: ${error.message}`);
    } finally {
      await Promise.all([loadDrivers(), loadDriverBalances()]);
      setApproving(null);
    }
  }

  useEffect(() => { loadOrders(); loadDrivers(); loadTodaySummary(); }, [loadOrders, loadDrivers, loadTodaySummary]);
  useEffect(() => {
    const intervalId = window.setInterval(() => { loadTodaySummary(); loadDrivers(); }, 60000);
    return () => window.clearInterval(intervalId);
  }, [loadTodaySummary, loadDrivers]);
  useEffect(() => { if (tab === 'finalizados') loadFinalOrders(); }, [tab, loadFinalOrders]);
  useEffect(() => { loadDriverBalances(); }, [loadDriverBalances]);
  useEffect(() => {
    const deadline = orders
      .map(getStoreRouteMetricsGraceDeadline)
      .filter(time => time !== null && time > routeMetricsGraceTime)
      .sort((a, b) => a - b)[0];
    if (deadline === undefined) return undefined;
    const timeoutId = window.setTimeout(
      () => setRouteMetricsGraceTime(Date.now()),
      deadline - routeMetricsGraceTime
    );
    return () => window.clearTimeout(timeoutId);
  }, [orders, routeMetricsGraceTime]);

  const hasPendingDispatch = orders.some(order =>
    order.status === 'pronto' && (order.ifood_dispatched_at || order.ifood_dispatching_at)
  );
  const missingRouteMetrics = orders.filter(order =>
    routeMetricsKey(order) && !isStoreRouteMetricsPending(order, routeMetricsGraceTime) && (
      storeRouteMetrics[order.id]?.key !== routeMetricsKey(order) ||
      !storeRouteMetrics[order.id]?.metrics
    )
  );
  const missingRouteMetricsSignature = missingRouteMetrics
    .map(order => `${order.id}:${routeMetricsKey(order)}`)
    .join('|');
  const hasPendingInitialRouteMetrics = orders.some(order =>
    routeMetricsKey(order) && isStoreRouteMetricsPending(order, routeMetricsGraceTime) &&
    (storeRouteMetrics[order.id]?.key !== routeMetricsKey(order) ||
      !storeRouteMetrics[order.id]?.metrics)
  );
  useEffect(() => {
    if (tab !== 'ativos' ||
        (realtimeConnected && !hasPendingDispatch && !hasPendingInitialRouteMetrics)) return undefined;
    const intervalId = window.setInterval(loadOrders, 10000);
    return () => window.clearInterval(intervalId);
  }, [tab, loadOrders, realtimeConnected, hasPendingDispatch, hasPendingInitialRouteMetrics]);

  useEffect(() => {
    if (tab !== 'ativos' || !missingRouteMetricsSignature) return undefined;
    const intervalId = window.setInterval(
      () => loadStoreRouteMetrics(missingRouteMetrics),
      30000
    );
    return () => window.clearInterval(intervalId);
  }, [tab, missingRouteMetricsSignature, loadStoreRouteMetrics]);

  useEffect(() => {
    if (tab !== 'finalizados' || realtimeConnected) return undefined;
    const intervalId = window.setInterval(loadFinalOrders, 10000);
    return () => window.clearInterval(intervalId);
  }, [tab, loadFinalOrders, realtimeConnected]);

  useEffect(() => {
    const ch = supabase.channel('admin-orders')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        loadOrders();
        loadTodaySummary();
        if (tab === 'finalizados') loadFinalOrders();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
        loadDrivers();
        loadDriverBalances();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_history' }, loadDriverBalances)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'withdrawals' }, loadDriverBalances)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'driver_balance_adjustments' }, loadDriverBalances)
      .subscribe((status, error) => {
        const connected = status === 'SUBSCRIBED';
        setRealtimeConnected(connected);
        if (connected) {
          loadOrders();
          loadDrivers();
          loadDriverBalances();
          if (tab === 'finalizados') loadFinalOrders();
        }
        if (error || ['CHANNEL_ERROR', 'TIMED_OUT'].includes(status)) {
          console.error('Realtime de pedidos do administrador indisponível; atualização periódica continuará ativa', {
            status,
            error: error?.message || null
          });
        }
      });
    return () => {
      setRealtimeConnected(false);
      supabase.removeChannel(ch);
    };
  }, [loadOrders, loadFinalOrders, loadDrivers, loadDriverBalances, loadTodaySummary, tab]);

  async function retryEarnings(item) {
    setRetryingEarnings(item.id);
    setRetryError('');
    try {
      await call('/api/driver/request-withdrawal', {
        body: { action: 'retry_route_earnings', orderId: item.order_id }
      });
    } catch (error) {
      setRetryError(`Pedido ${item.display_id || item.order_id}: ${error.message}`);
    } finally {
      await loadDriverBalances();
      setRetryingEarnings(null);
    }
  }

  function openAdjustment(driver) {
    setAdjustmentDriver(driver);
    setAdjustmentType('credit');
    setAdjustmentAmount('');
    setAdjustmentReason('');
    setAdjustmentError('');
  }

  async function saveAdjustment(event) {
    event.preventDefault();
    if (adjustmentSaving || !adjustmentDriver) return;
    const amount = Number(adjustmentAmount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 99999999.99) {
      setAdjustmentError('Informe um valor válido maior que zero.');
      return;
    }
    if (!adjustmentReason.trim()) {
      setAdjustmentError('Informe o motivo do ajuste.');
      return;
    }

    setAdjustmentSaving(true);
    setAdjustmentError('');
    try {
      const { error } = await supabase.rpc('adjust_driver_balance', {
        p_driver_id: adjustmentDriver.id,
        p_amount: adjustmentType === 'debit' ? -amount : amount,
        p_reason: adjustmentReason.trim(),
      });
      if (error) {
        setAdjustmentError('Não foi possível confirmar o ajuste. Confira o histórico antes de tentar novamente: ' + error.message);
        return;
      }
      setAdjustmentDriver(null);
      await loadDriverBalances();
    } catch (error) {
      console.error('Não foi possível registrar o ajuste de saldo', error);
      setAdjustmentError('Não foi possível registrar o ajuste. Confira o saldo antes de tentar novamente.');
    } finally {
      setAdjustmentSaving(false);
    }
  }

  async function copyDriverPix(driver) {
    setWithdrawError('');
    if (!driver.pix_key) {
      setWithdrawError(`O entregador ${driver.name} ainda não cadastrou uma chave PIX.`);
      return;
    }

    try {
      await navigator.clipboard.writeText(driver.pix_key);
      setCopiedPixDriver(driver.id);
      window.setTimeout(() => {
        setCopiedPixDriver((current) => current === driver.id ? null : current);
      }, 2000);
    } catch (error) {
      console.error('Não foi possível copiar a chave PIX', error);
      setWithdrawError('Não foi possível copiar a chave PIX. Verifique a permissão da área de transferência do navegador.');
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f5f2] pb-24 lg:pb-10 lg:pl-56">
      <aside className="fixed inset-y-0 left-0 hidden w-56 flex-col bg-[#17181c] p-4 text-white lg:flex">
        <p className="mb-7 px-2 text-xl font-bold tracking-tight">Levita</p>
        <nav className="space-y-2" aria-label="Navegação principal">
          <button type="button" onClick={() => setTab('ativos')} className={`w-full rounded-xl px-4 py-3 text-left text-sm font-semibold ${tab !== 'entregadores' ? 'bg-[#2a2d35]' : 'text-slate-300 hover:bg-white/10'}`}>Pedidos</button>
          <Link to="/estoque" className="block rounded-xl px-4 py-3 text-sm text-slate-300 hover:bg-white/10">Estoque</Link>
          <div className="h-10" aria-hidden="true" />
          <Link to="/financeiro" className="block rounded-xl px-4 py-3 text-sm text-slate-300 hover:bg-white/10">Financeiro</Link>
          <button type="button" onClick={() => setTab('entregadores')} className={`w-full rounded-xl px-4 py-3 text-left text-sm ${tab === 'entregadores' ? 'bg-[#2a2d35] text-white' : 'text-slate-300 hover:bg-white/10'}`}>Entregadores</button>
          {IFOOD_HOMOLOGATION_ENABLED && <Link to="/homologacao-ifood" className="block rounded-xl px-4 py-3 text-sm text-slate-300 hover:bg-white/10">Gestão da loja</Link>}
        </nav>
        <button type="button" onClick={signOut} className="mt-auto rounded-xl px-4 py-3 text-left text-sm text-slate-300 hover:bg-white/10">Sair</button>
      </aside>
      <div className="border-b border-[#e4e1dc] bg-white lg:border-0 lg:bg-transparent">
        <div className="mx-auto max-w-[1600px] px-4 pt-5 sm:px-6 lg:px-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Pedidos</p>
              <p className="mt-1 hidden text-xs text-gray-500 lg:block">{new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
              <p className="mt-1 text-xs text-gray-500 lg:hidden">{supportStatus === null ? 'Apoio indisponível' : supportStatus ? 'Apoio aberto' : 'Apoio fechado'} · {todaySummary ? todaySummary.count : '—'} hoje</p>
            </div>
            <div className="flex items-center gap-3">
              <DeliverySupportToggle drivers={drivers} driversLoaded={driversLoaded} driversError={driversError} onStatusChange={setSupportStatus} />
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1600px] px-4 pt-3 sm:px-6 lg:px-8 lg:pt-1">
        <div className="mb-5 hidden grid-cols-4 gap-4 lg:grid">
          {[
            { label: 'Pedidos hoje', value: todaySummary ? todaySummary.count : '—' },
            { label: 'Ticket médio', value: todaySummary ? `R$ ${fmtBRL(todaySummary.count ? todaySummary.total / todaySummary.count : 0)}` : '—' },
            { label: 'Valor em vendas', value: todaySummary ? `R$ ${fmtBRL(todaySummary.total)}` : '—' },
            { label: 'Repasses a pagar', value: !driversLoaded || balanceError || drivers.some(driver => !balances[driver.id]) ? '—' : `R$ ${fmtBRL(drivers.reduce((sum, driver) => sum + Math.max(0, balances[driver.id].balance), 0))}` }
          ].map(metric => (
            <div key={metric.label} className="rounded-2xl border border-[#e4e1dc] bg-white p-4 shadow-sm">
              <p className="text-sm font-medium text-slate-500">{metric.label}</p>
              <p className={`mt-1 text-2xl font-bold ${metric.label === 'Repasses a pagar' ? 'text-brand-600' : 'text-slate-900'}`}>{metric.value}</p>
            </div>
          ))}
        </div>
        {summaryError && <p role="alert" className="mb-3 text-sm text-red-600">{summaryError}</p>}
        {driversError && <p role="alert" className="mb-3 text-sm text-red-600">{driversError}</p>}
        {balanceError && tab !== 'entregadores' && <p role="alert" className="mb-3 text-sm text-red-600">{balanceError}</p>}
        {Object.values(balances).some(row => row.pending_count > 0) && tab !== 'entregadores' && <p className="mb-3 text-sm text-amber-700">Repasses pendentes de cálculo não estão incluídos no saldo.</p>}
        <div className="mb-5 hidden lg:block"><TabBar tabs={TABS} active={tab} onChange={setTab} variant="pills" /></div>
        {tab !== 'ativos' && <div className="mb-4 lg:hidden"><TabBar tabs={TABS} active={tab} onChange={setTab} variant="pills" /></div>}
        {/* ativos */}
        {tab === 'ativos' && (
          <>
            <div className="mb-4 flex gap-2 overflow-x-auto pb-2 lg:hidden" aria-label="Filtrar pedidos por status">
              <button type="button" aria-pressed={mobileStatus === 'todos'} onClick={() => setMobileStatus('todos')}
                className={`shrink-0 rounded-xl border px-4 py-3 text-sm font-semibold ${mobileStatus === 'todos' ? 'border-[#D93A2B] bg-[#D93A2B] text-white' : 'border-[#E6E3DC] bg-white text-[#1a1b20]'}`}>
                Todos {orders.length}
              </button>
              {ACTIVE_COLUMNS.map(col => (
                <button key={col.status} type="button" aria-pressed={mobileStatus === col.status}
                  onClick={() => setMobileStatus(col.status)}
                  className={`shrink-0 rounded-xl border px-4 py-3 text-sm font-semibold ${mobileStatus === col.status ? 'border-[#D93A2B] bg-[#D93A2B] text-white' : 'border-[#E6E3DC] bg-white text-[#1a1b20]'}`}>
                  {col.status === 'recebido' ? 'Novos' : col.status === 'em_preparo' ? 'Preparo' : col.title} {ordersForActiveColumn(orders, col.status).length}
                </button>
              ))}
            </div>
            {!realtimeConnected && (
              <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                Atualização em tempo real indisponível; os pedidos serão sincronizados automaticamente a cada 10 segundos.
              </p>
            )}
            {ordersError && (
              <p className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-600">{ordersError}</p>
            )}
            {!loading && missingRouteMetrics.length > 0 && (
              <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm text-amber-900">
                  {missingRouteMetrics.length} pedido(s) antigo(s) sem métricas de rota.
                </p>
                <button type="button" onClick={backfillMissingRouteMetrics}
                  disabled={routeMetricsBackfillBusy}
                  className="mt-2 rounded-lg bg-amber-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
                  {routeMetricsBackfillBusy ? 'Calculando métricas...' : 'Calcular métricas antigas'}
                </button>
                {routeMetricsBackfillMessage && (
                  <p role="status" className="mt-2 text-sm text-amber-900">{routeMetricsBackfillMessage}</p>
                )}
              </div>
            )}
            {loading
              ? <p className="text-sm text-gray-400">Carregando...</p>
              : <div className="grid items-start gap-4 lg:grid-cols-4">
                {ACTIVE_COLUMNS.map(col => {
                  const colOrders = ordersForActiveColumn(orders, col.status);
                  return (
                    <div key={col.status} className={`${(mobileStatus === 'todos' ? colOrders.length === 0 : mobileStatus !== col.status) ? 'hidden lg:block' : ''} rounded-2xl lg:bg-[#EFEDE8] lg:p-3`}>
                      <p className="mb-3 hidden px-1 text-xs font-bold uppercase tracking-wide text-[#55575d] lg:block">
                        {col.title} · {colOrders.length}
                      </p>
                      {colOrders.length === 0
                        ? <EmptyState message="Nenhum pedido aqui" />
                        : <div className="space-y-3">
                            {colOrders.map(o => {
                              const entry = storeRouteMetrics[o.id];
                              const matchesOrder = entry?.key === routeMetricsKey(o);
                              return <OrderCard key={o.id} order={o}
                                metrics={matchesOrder ? entry.metrics : undefined}
                                fee={matchesOrder ? entry.fee : undefined}
                                drivers={drivers} onChanged={loadOrders} onOpen={setOpenOrderId} />;
                            })}
                          </div>
                      }
                    </div>
                  );
                })}
              </div>
            }
          </>
        )}

        {/* finalizados */}
        {tab === 'finalizados' && (
          <>
          {finalOrdersError && <p role="alert" className="mb-3 text-sm text-red-600">{finalOrdersError}</p>}
          {finalOrders.length === 0
            ? <EmptyState message="Nenhum pedido finalizado ainda." />
            : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {finalOrders.map(o => {
                  const entry = storeRouteMetrics[o.id];
                  const matchesOrder = entry?.key === routeMetricsKey(o);
                  return <OrderCard key={o.id} order={o}
                    metrics={matchesOrder ? entry.metrics : undefined}
                    fee={matchesOrder ? entry.fee : undefined}
                    drivers={drivers} onChanged={loadFinalOrders} onOpen={setOpenOrderId} />;
                })}
              </div>}
          </>
        )}

        {/* entregadores + saques */}
        {tab === 'entregadores' && (
          <div className="max-w-lg space-y-3">
            <ErrorMsg message={withdrawError} />
            <ErrorMsg message={balanceError} />
            <ErrorMsg message={retryError} />
            {driversLoaded && registrations.length === 0 && <EmptyState message="Nenhum entregador cadastrado." />}
            {registrations.map(driver => {
              if (!driver.driver_approved) return (
                <div key={driver.id} className="space-y-2 rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
                  <p className="font-semibold">{driver.name}</p>
                  <p className="text-xs text-gray-500">{driver.phone || 'Sem telefone'} · Aguardando aprovação</p>
                  <Button variant="primary" disabled={Boolean(approving)} onClick={() => approveDriver(driver.id)}>
                    {approving === driver.id ? 'Aprovando...' : 'Aprovar cadastro'}
                  </Button>
                </div>
              );
              const { balance, adjustments = [], pending = [] } = balances[driver.id] || {};
              return (
                <div key={driver.id} className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="font-semibold text-gray-800">{driver.name}</p>
                      <p className="text-xs text-gray-400">{driver.phone || 'Sem telefone'}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-gray-400">Saldo</p>
                      <p className={`text-lg font-bold ${balance < 0 ? 'text-red-700' : balance > 0 ? 'text-green-700' : 'text-gray-400'}`}>
                        {balance === undefined ? '—' : `R$ ${fmtBRL(balance)}`}
                      </p>
                    </div>
                  </div>
                  {pending.length > 0 && (
                    <div className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                      <p>{pending.length} repasse(s) pendente(s) não incluído(s) no saldo.</p>
                      {pending.map(item => (
                        <div key={item.id} className="mt-2">
                          <p>Pedido {item.display_id || item.order_id}: {item.route_error || 'cálculo pendente'}</p>
                          <Button variant="secondary" onClick={() => retryEarnings(item)} disabled={Boolean(retryingEarnings)}>
                            {retryingEarnings === item.id ? 'Calculando...' : 'Tentar calcular novamente'}
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="secondary" className="min-w-[130px] flex-1" onClick={() => openAdjustment(driver)}>
                      Ajustar saldo
                    </Button>
                    <Button
                      variant="secondary"
                      className="min-w-[130px] flex-1"
                      onClick={() => copyDriverPix(driver)}
                      disabled={!driver.pix_key}
                    >
                      {copiedPixDriver === driver.id ? 'PIX copiado!' : 'Copiar PIX'}
                    </Button>
                    <DriverPayment adminId={profile.id} driverId={driver.id} balance={balance}
                      disabled={Boolean(balanceError)} onChanged={loadDriverBalances} />
                  </div>
                  {balance === 0 && (
                    <p className="mt-2 text-center text-xs text-gray-400">Saldo zerado ✓</p>
                  )}
                  {balance < 0 && (
                    <p className="mt-2 text-center text-xs text-red-700">Saldo negativo será compensado por ganhos futuros.</p>
                  )}
                  <button type="button" className="mt-3 text-sm font-medium text-brand-600"
                    aria-expanded={historyDriver === driver.id}
                    onClick={() => setHistoryDriver(historyDriver === driver.id ? null : driver.id)}>
                    {historyDriver === driver.id ? 'Ocultar corridas' : 'Histórico de corridas'}
                  </button>
                  {historyDriver === driver.id && <DriverRideHistory driverId={driver.id} revision={balances[driver.id]} />}
                  {adjustments.length > 0 && (
                    <details className="mt-3 text-sm text-gray-600">
                      <summary className="cursor-pointer font-medium">Histórico de ajustes</summary>
                      <ul className="mt-2 space-y-2">
                        {adjustments.map(item => (
                          <li key={item.id} className="flex justify-between gap-2">
                            <span>{item.reason} <span className="text-xs text-gray-400">({new Date(item.created_at).toLocaleDateString('pt-BR')})</span></span>
                            <span className="shrink-0">{Number(item.amount) > 0 ? '+' : '−'} R$ {fmtBRL(Math.abs(Number(item.amount)))}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {showMore && (
        <div className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-3 z-30 w-48 rounded-2xl border border-[#dedbd6] bg-white p-2 shadow-lg lg:hidden">
          <button type="button" onClick={() => { setTab('finalizados'); setShowMore(false); }} className="block w-full rounded-lg px-3 py-3 text-left text-sm hover:bg-gray-50">Finalizados</button>
          <button type="button" onClick={() => { setTab('entregadores'); setShowMore(false); }} className="block w-full rounded-lg px-3 py-3 text-left text-sm hover:bg-gray-50">Entregadores</button>
          {IFOOD_HOMOLOGATION_ENABLED && <Link to="/homologacao-ifood" className="block rounded-lg px-3 py-3 text-sm hover:bg-gray-50">Gestão da loja</Link>}
          <button type="button" onClick={signOut} className="block w-full rounded-lg px-3 py-3 text-left text-sm hover:bg-gray-50">Sair</button>
        </div>
      )}
      <nav className="fixed inset-x-0 bottom-0 z-20 flex h-[calc(4.5rem+env(safe-area-inset-bottom))] items-start border-t border-[#e4e1dc] bg-white pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Navegação principal">
        <button type="button" onClick={() => { setTab('ativos'); setShowMore(false); }} className="flex w-1/5 flex-col items-center gap-1 py-2 text-xs font-semibold text-brand-600"><NavigationIcon name="orders" />Pedidos</button>
        <Link to="/estoque" className="flex w-1/5 flex-col items-center gap-1 py-2 text-xs font-semibold text-[#68696e]"><NavigationIcon name="inventory" />Estoque</Link>
        <span className="w-1/5" aria-hidden="true" />
        <Link to="/financeiro" className="flex w-1/5 flex-col items-center gap-1 py-2 text-xs font-semibold text-[#68696e]"><NavigationIcon name="finance" />Financeiro</Link>
        <button type="button" aria-expanded={showMore} onClick={() => setShowMore(value => !value)} className="flex w-1/5 flex-col items-center gap-1 py-2 text-xs font-semibold text-[#68696e]"><NavigationIcon name="more" />Mais</button>
      </nav>
      <div className="fixed bottom-[calc(1.25rem+env(safe-area-inset-bottom))] left-[40%] z-30 w-1/5 lg:bottom-auto lg:left-4 lg:top-[11rem] lg:w-48">
        <IfoodChatWidget variant="navigation" autoShow />
      </div>
      <Sheet open={Boolean(adjustmentDriver)} onClose={() => { if (!adjustmentSaving) setAdjustmentDriver(null); }}
        title={`Ajustar saldo${adjustmentDriver ? ` — ${adjustmentDriver.name}` : ''}`}>
        <form onSubmit={saveAdjustment} className="space-y-4">
          <ToggleGroup value={adjustmentType} onChange={setAdjustmentType} options={[
            { value: 'credit', label: 'Somar' },
            { value: 'debit', label: 'Subtrair' },
          ]} />
          <CurrencyInput label="Valor do ajuste" required value={adjustmentAmount} onChange={setAdjustmentAmount} />
          <Input label="Motivo" required maxLength={300} value={adjustmentReason}
            onChange={event => setAdjustmentReason(event.target.value)} placeholder="Ex.: entrega refeita ou troco" />
          <ErrorMsg message={adjustmentError} />
          <Button type="submit" disabled={adjustmentSaving}>
            {adjustmentSaving ? 'Salvando...' : 'Registrar ajuste'}
          </Button>
        </form>
      </Sheet>
      {(() => {
        const detailOrder = openOrderId && (orders.find(o => o.id === openOrderId) || finalOrders.find(o => o.id === openOrderId));
        if (!detailOrder) return null;
        return <OrderDetails order={detailOrder} drivers={drivers} onClose={() => setOpenOrderId(null)}
          fee={storeRouteMetrics[detailOrder.id]?.key === routeMetricsKey(detailOrder) ? storeRouteMetrics[detailOrder.id]?.fee : undefined}
          onChanged={detailOrder.status === 'entregue' || detailOrder.status === 'cancelado' ? loadFinalOrders : loadOrders} />;
      })()}
    </div>
  );
}
