// src/pages/DriverPage.jsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import { useAuth } from '../context/AuthContext';
import DeliveryCard from '../components/DeliveryCard';
import ConfirmDeliveryModal from '../components/ConfirmDeliveryModal';
import AvailableOrderCard from '../components/AvailableOrderCard';
import DriverMenu from '../components/DriverMenu';
import NavigationIcon from '../components/NavigationIcon';
import { useApi } from '../lib/useApi';
import { fmtBRL } from '../lib/constants';
import { calculateDriverBalance } from '../lib/driverBalance';
import { dispatchOrdersInBatches } from '../lib/dispatchOrders';
import { getDispatchPaymentWarnings } from '../lib/dispatchPaymentWarnings';
import {
  buildGoogleMapsDestinationUrl,
  buildWazeDestinationUrl,
  getGoogleMapsDestination,
  getOrderDestinationCoordinates,
  STORE_COORDINATES,
  STORE_RETURN_ADDRESS
} from '../../lib/deliveryAddress';
import { isOwnDelivery } from '../../lib/orderFulfillment.js';

const NAVIGATION_APP_STORAGE_KEY = 'delivery-navigation-app';

function routeMetricsKey(order) {
  if (!isOwnDelivery(order)) return null;
  const coordinates = getOrderDestinationCoordinates(order);
  return coordinates ? `${coordinates.latitude}:${coordinates.longitude}` : null;
}

function getPreferredNavigationApp() {
  try {
    return window.localStorage.getItem(NAVIGATION_APP_STORAGE_KEY) === 'waze' ? 'waze' : 'google-maps';
  } catch (error) {
    console.warn('Não foi possível ler a preferência de aplicativo de navegação', error);
    return 'google-maps';
  }
}

export default function DriverPage() {
  const { signOut, profile, session } = useAuth();
  const { call } = useApi();
  const [tab, setTab] = useState('ativas');
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const [orders, setOrders] = useState([]);
  const [availableOrders, setAvailableOrders] = useState([]);
  const [finishedOrders, setFinishedOrders] = useState([]);
  const [withdrawals, setWithdrawals] = useState([]);
  const [adjustments, setAdjustments] = useState([]);
  const [balance, setBalance] = useState(null);
  const [pendingEarningsCount, setPendingEarningsCount] = useState(0);
  const [totalWithdrawn, setTotalWithdrawn] = useState(0);
  const [loading, setLoading] = useState(true);
  const [withdrawNote, setWithdrawNote] = useState('');
  const [ordersError, setOrdersError] = useState('');
  const [availableOrdersError, setAvailableOrdersError] = useState('');
  const [balanceError, setBalanceError] = useState('');
  const [dispatching, setDispatching] = useState(false);
  const [dispatchMessage, setDispatchMessage] = useState('');
  const [confirmingDelivery, setConfirmingDelivery] = useState(null);
  const [showDispatchWarning, setShowDispatchWarning] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [navigationApp, setNavigationApp] = useState(getPreferredNavigationApp);
  const [storeRouteMetrics, setStoreRouteMetrics] = useState({});
  const routeMetricsRequests = useRef({});
  const routeMetricsRequestId = useRef(0);
  const balanceRequest = useRef(0);
  const ordersRequest = useRef(0);
  const availableOrdersRequest = useRef(0);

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
        if (key && existing?.key === key && (existing.metrics || existing.hasStoredCode)) return;
        next[order.id] = { key };
      });
      return next;
    });
    for (let start = 0; start < orders.length; start += 3) {
      const batch = orders.slice(start, start + 3);
      try {
        const response = await call('/api/driver/request-withdrawal', {
          body: { action: 'get_store_metrics', orderIds: batch.map(order => order.id) }
        });
        const metricsById = new Map((response.metrics || []).map(metric => [metric.orderId, metric]));
        const feesById = new Map((response.fees || []).map(fee => [fee.orderId, fee]));
        const codesById = new Map((response.storedCodes || []).map(code => [code.orderId, code]));
        setStoreRouteMetrics(previous => {
          const next = { ...previous };
          batch.forEach(order => {
            if (routeMetricsRequests.current[order.id] !== requestId) return;
            const key = routeMetricsKey(order);
            const existing = next[order.id];
            const metric = metricsById.get(order.id);
            const storedCode = codesById.get(order.id);
            next[order.id] = {
              key,
              metrics: metric || (existing?.key === key ? existing.metrics : undefined),
              fee: feesById.get(order.id) ?? (existing?.key === key && existing.fee ? existing.fee : null),
              hasStoredCode: storedCode?.hasStoredCode ?? existing?.hasStoredCode ?? false,
              storedCodeCredential: storedCode?.storedCodeCredential ??
                (existing?.key === key ? existing.storedCodeCredential : null)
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
      .from('orders')
      .select('*, order_items(*)')
      .eq('driver_id', session.user.id)
      .in('status', ['recebido', 'em_preparo', 'pronto', 'em_rota'])
      .order('assigned_at', { ascending: true });
    if (requestId !== ordersRequest.current) return;
    if (error) {
      console.error('Não foi possível carregar as entregas do entregador', error);
      setOrdersError('Não foi possível carregar suas entregas. Atualize a página ou tente novamente.');
      setLoading(false);
      return;
    }
    setOrdersError('');
    await loadStoreRouteMetrics(data || []);
    if (requestId !== ordersRequest.current) return;
    setOrders(data || []);
    setLoading(false);
  }, [session, loadStoreRouteMetrics]);

  const loadAvailableOrders = useCallback(async () => {
    const requestId = ++availableOrdersRequest.current;
    const [{ data, error }, { data: directions, error: directionsError }] = await Promise.all([
      supabase.rpc('get_available_delivery_orders'),
      supabase.rpc('get_available_order_metadata')
    ]);
    if (requestId !== availableOrdersRequest.current) return;
    if (error || directionsError) {
      console.error('Não foi possível carregar os pedidos disponíveis', error || directionsError);
      setAvailableOrdersError('Não foi possível carregar os pedidos disponíveis. Atualize a página ou tente novamente.');
      return;
    }
    setAvailableOrdersError('');
    const coordinatesById = new Map((directions || []).map(row => [row.id, row]));
    const loadedOrders = (data || []).map(order => ({
      ...order,
      ...(coordinatesById.get(order.id) || {})
    }));
    await loadStoreRouteMetrics(loadedOrders);
    if (requestId !== availableOrdersRequest.current) return;
    setAvailableOrders(loadedOrders);
  }, [loadStoreRouteMetrics]);

  const loadFinishedOrders = useCallback(async () => {
    const { data } = await supabase
      .from('orders')
      .select('*, order_items(*)')
      .eq('driver_id', session.user.id)
      .eq('status', 'entregue')
      .order('delivered_at', { ascending: false })
      .limit(30);
    setFinishedOrders(data || []);
  }, [session]);

  const loadBalance = useCallback(async () => {
    const requestId = ++balanceRequest.current;
    const [{ data: hist, error: historyError }, { data: wdr, error: withdrawalsError }, { data: adj, error: adjustmentsError }] = await Promise.all([
      supabase
        .from('delivery_history')
        .select('valor_entrega')
        .eq('driver_id', session.user.id),
      supabase
        .from('withdrawals')
        .select('valor')
        .eq('driver_id', session.user.id),
      supabase
        .from('driver_balance_adjustments')
        .select('id, amount, reason, created_at')
        .eq('driver_id', session.user.id)
        .order('created_at', { ascending: false })
    ]);

    if (requestId !== balanceRequest.current) return;
    if (historyError || withdrawalsError || adjustmentsError) {
      console.error('Não foi possível carregar o saldo do entregador', historyError || withdrawalsError || adjustmentsError);
      setBalanceError('Não foi possível atualizar o saldo. Tente atualizar a página.');
      return;
    }

    const withdrawn = (wdr || []).reduce((s, r) => s + Number(r.valor), 0);

    setBalanceError('');
    setTotalWithdrawn(withdrawn);
    setAdjustments(adj || []);
    setPendingEarningsCount((hist || []).filter(row => row.valor_entrega === null).length);
    setBalance(calculateDriverBalance(hist || [], wdr || [], adj || []));
  }, [session]);

  const loadWithdrawals = useCallback(async () => {
    const { data } = await supabase
      .from('withdrawals')
      .select('*')
      .eq('driver_id', session.user.id)
      .order('paid_at', { ascending: false })
      .limit(20);
    setWithdrawals(data || []);
  }, [session]);

  useEffect(() => {
    loadOrders();
    loadAvailableOrders();
    loadBalance();
    const channel = supabase
      .channel('driver-orders')
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        () => {
          loadOrders();
          loadAvailableOrders();
          loadBalance();
          if (tab === 'finalizadas') loadFinishedOrders();
          if (tab === 'saque') loadWithdrawals();
        }
      )
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'driver_balance_adjustments', filter: `driver_id=eq.${session.user.id}` },
        () => loadBalance()
      )
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'driver_order_notifications', filter: `driver_id=eq.${session.user.id}` },
        () => {
          loadOrders();
          loadAvailableOrders();
        }
      )
      .subscribe((status, error) => {
        const connected = status === 'SUBSCRIBED';
        setRealtimeConnected(connected);
        if (connected) {
          loadOrders();
          loadAvailableOrders();
        }
        if (error || ['CHANNEL_ERROR', 'TIMED_OUT'].includes(status)) {
          console.error('Realtime de entregas indisponível; sincronização periódica continuará ativa', {
            status,
            error: error?.message || null
          });
        }
      });
    return () => {
      ordersRequest.current++;
      availableOrdersRequest.current++;
      setRealtimeConnected(false);
      supabase.removeChannel(channel);
    };
  }, [loadOrders, loadAvailableOrders, loadBalance, loadFinishedOrders, loadWithdrawals, session, tab]);

  useEffect(() => {
    if (tab === 'finalizadas') loadFinishedOrders();
    if (tab === 'saque') loadWithdrawals();
  }, [tab, loadFinishedOrders, loadWithdrawals]);

  const hasPendingDispatch = orders.some(order =>
    order.status === 'pronto' && (order.ifood_dispatched_at || order.ifood_dispatching_at)
  );

  useEffect(() => {
    if (tab !== 'disponiveis') return undefined;
    const intervalId = window.setInterval(loadAvailableOrders, 10000);
    return () => window.clearInterval(intervalId);
  }, [tab, loadAvailableOrders]);

  useEffect(() => {
    if (tab !== 'ativas' || (realtimeConnected && !hasPendingDispatch)) return undefined;
    const intervalId = window.setInterval(loadOrders, 10000);
    return () => window.clearInterval(intervalId);
  }, [tab, loadOrders, realtimeConnected, hasPendingDispatch]);

  useEffect(() => {
    const missingMetrics = orders.filter(order =>
      routeMetricsKey(order) &&
      (storeRouteMetrics[order.id]?.key !== routeMetricsKey(order) ||
        !storeRouteMetrics[order.id]?.metrics)
    );
    if (tab !== 'ativas' || missingMetrics.length === 0) return undefined;
    const intervalId = window.setInterval(() => loadStoreRouteMetrics(missingMetrics), 30000);
    return () => window.clearInterval(intervalId);
  }, [tab, orders, storeRouteMetrics, loadStoreRouteMetrics]);

  const tabs = [
    { id: 'disponiveis', label: `Disponíveis${availableOrders.length > 0 ? ` (${availableOrders.length})` : ''}` },
    { id: 'ativas',     label: `Entregas${orders.length > 0 ? ` (${orders.length})` : ''}` },
    { id: 'finalizadas', label: 'Finalizadas' },
    { id: 'saque',      label: 'Carteira' },
  ];

  const routeOrders = orders.filter((order) => order.status === 'em_rota');
  const routeOrderKey = routeMetricsKey;
  const readyOrdersToDispatch = orders.filter((order) =>
    order.status === 'pronto' && !order.ifood_dispatched_at && !order.ifood_dispatching_at
  );
  const ordersWaitingForReady = orders.filter((order) => ['recebido', 'em_preparo'].includes(order.status));
  const paymentWarnings = getDispatchPaymentWarnings(orders);
  const ordersWithoutCoordinates = routeOrders.filter((order) => !getGoogleMapsDestination(order).destination).length;
  const showFixedActions = tab === 'ativas' && readyOrdersToDispatch.length > 0;
  const routeMetricsFor = order => storeRouteMetrics[order.id]?.key === routeOrderKey(order)
    ? storeRouteMetrics[order.id]
    : undefined;

  function selectNavigationApp(app) {
    setNavigationApp(app);
    try {
      window.localStorage.setItem(NAVIGATION_APP_STORAGE_KEY, app);
    } catch (error) {
      console.warn('Não foi possível salvar a preferência de aplicativo de navegação', error);
    }
  }

  async function dispatchReadyOrders() {
    const orderIds = readyOrdersToDispatch.map((order) => order.id);
    if (orderIds.length === 0) return;

    setDispatching(true);
    setDispatchMessage('');
    try {
      const { results, failedBatch } = await dispatchOrdersInBatches(
        orderIds,
        (batch) => call('/api/ifood/dispatch', { body: { orderIds: batch } })
      );
      const dispatchedCount = results.filter((result) => result.status === 'dispatched').length;
      const pendingResults = results.filter((result) => result.status === 'pending' || result.status === 'uncertain');
      const failedResults = results.filter((result) => result.status === 'failed');
      const parts = [`Despachados ao iFood: ${dispatchedCount}.`];
      if (pendingResults.length) {
        parts.push(`${pendingResults.length} aguardando conferência no iFood.`);
      }
      if (failedResults.length) {
        parts.push(`${failedResults.length} falha(s): ${failedResults.map((item) => item.error).join(' ')}`);
      }
      if (failedBatch) {
        parts.push(`Não foi possível confirmar o resultado de um lote: ${failedBatch.error.message}. Confira o estado dos pedidos antes de tentar novamente.`);
        if (failedBatch.remaining) parts.push(`${failedBatch.remaining} pedido(s) ainda não enviados.`);
      }
      setDispatchMessage(parts.join(' '));
      await loadOrders();
      await loadAvailableOrders();
    } catch (error) {
      setDispatchMessage(error.message);
    } finally {
      setDispatching(false);
    }
  }

  function requestDispatch() {
    if (paymentWarnings.cash.length || paymentWarnings.card.length) {
      setShowDispatchWarning(true);
    } else {
      dispatchReadyOrders();
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f5f2] pb-24">
      {/* cabeçalho */}
      <div className="border-b border-gray-200 bg-white px-4 py-5 shadow-sm">
        <div className="mx-auto flex max-w-md items-center justify-between">
          <div>
            <p className="text-xl font-bold leading-tight tracking-tight text-slate-900">Minhas entregas</p>
            <p className="mt-1 text-xs text-gray-500">Olá, {profile?.name}</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <p className="text-xs text-gray-400">Saldo</p>
              <p className="text-base font-bold text-green-700">{balance === null ? '—' : `R$ ${fmtBRL(balance)}`}</p>
              {balanceError && <p className="max-w-32 text-xs text-red-600">{balanceError}</p>}
            </div>
          </div>
        </div>

      </div>

      <div className={`mx-auto max-w-md px-4 pt-5 ${showFixedActions ? 'pb-48' : 'pb-8'}`}>
        {tab === 'disponiveis' && (
          <div className="space-y-3">
            {availableOrdersError && (
              <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{availableOrdersError}</p>
            )}
            {availableOrders.length === 0
              ? <div className="mt-8 rounded-2xl border border-dashed border-gray-300 p-10 text-center">
                  <p className="text-sm text-gray-400">Nenhum pedido disponível no momento.</p>
                </div>
              : availableOrders.map((order) => (
                  <AvailableOrderCard
                    key={order.id}
                    order={order}
                    metrics={routeMetricsFor(order)?.metrics}
                    fee={routeMetricsFor(order)?.fee}
                    onAccepted={() => { loadOrders(); loadAvailableOrders(); }}
                  />
                ))}
          </div>
        )}

        {/* aba: em rota */}
        {tab === 'ativas' && (
          <>
            {ordersError && (
              <p className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-600">{ordersError}</p>
            )}
            {!realtimeConnected && (
              <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                Atualização em tempo real indisponível; sincronizando automaticamente a cada 10 segundos.
              </p>
            )}
            {loading && <p className="text-sm text-gray-400">Carregando...</p>}
            {orders.length > 0 && (
              <div className="mb-3">
                {dispatchMessage && (
                  <p className="mb-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{dispatchMessage}</p>
                )}
                {ordersWithoutCoordinates > 0 && (
                  <p className="mt-1 text-center text-xs text-red-600">
                    {ordersWithoutCoordinates} entrega(s) sem endereço de navegação válido. Avise o administrador.
                  </p>
                )}
                {ordersWaitingForReady.length > 0 && (
                  <p className="mt-1 text-center text-xs text-amber-700">
                    {ordersWaitingForReady.length} pedido(s) aguardando o despacho marcar como pronto.
                  </p>
                )}
              </div>
            )}
            {!loading && orders.length === 0 && (
              <div className="mt-8 rounded-2xl border border-dashed border-gray-300 p-10 text-center">
                <p className="text-sm text-gray-400">Você ainda não aceitou entregas.</p>
              </div>
            )}
            <div className="space-y-3">
              {[...routeOrders, ...orders.filter(order => order.status !== 'em_rota')].map(o => (
                <DeliveryCard
                  key={o.id}
                  order={o}
                  navigationApp={navigationApp}
                  metrics={routeMetricsFor(o)?.metrics}
                  fee={routeMetricsFor(o)?.fee}
                  hasStoredCode={routeMetricsFor(o)?.hasStoredCode ?? false}
                  storedCodeCredential={routeMetricsFor(o)?.storedCodeCredential ?? null}
                  onConfirmDelivery={(order, hasStoredCode, storedCodeCredential) => setConfirmingDelivery({ order, hasStoredCode, storedCodeCredential })}
                />
              ))}
            </div>
          </>
        )}

        {/* aba: finalizadas */}
        {tab === 'finalizadas' && (
          <div className="space-y-2">
            {finishedOrders.length === 0 && (
              <div className="mt-8 rounded-2xl border border-dashed border-gray-300 p-10 text-center">
                <p className="text-sm text-gray-400">Nenhuma entrega finalizada ainda.</p>
              </div>
            )}
            {finishedOrders.map(o => (
              <div key={o.id} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-sm">{o.customer_name}</p>
                    <p className="truncate text-xs text-gray-400">{o.street}, {o.street_number} — {o.neighborhood}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">
                    Entregue
                  </span>
                </div>
                {o.delivered_at && (
                  <p className="mt-1.5 text-xs text-gray-400">
                    {new Date(o.delivered_at).toLocaleString('pt-BR')}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* aba: carteira / saque */}
        {tab === 'saque' && (
          <div className="space-y-4">
            {/* resumo */}
            <div className="rounded-2xl bg-green-600 p-5 text-white shadow">
              <p className="text-xs font-medium uppercase tracking-wide opacity-80">Saldo</p>
              <p className="mt-1 text-4xl font-bold">{balance === null ? '—' : `R$ ${fmtBRL(balance)}`}</p>
              <p className="mt-1 text-xs opacity-70">Total sacado: R$ {fmtBRL(totalWithdrawn)}</p>
              {balance < 0 && <p className="mt-1 text-xs">Saldo negativo será compensado por ganhos futuros.</p>}
              {balanceError && <p className="mt-2 text-sm text-white">{balanceError}</p>}
              {pendingEarningsCount > 0 && (
                <p className="mt-2 text-sm">{pendingEarningsCount} entrega(s) com repasse pendente de cálculo, ainda não incluído no saldo.</p>
              )}
            </div>

            {/* instrução */}
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
              Para solicitar o saque, informe seu nome e envie uma mensagem para o administrador. O valor será transferido manualmente e seu saldo será zerado.
            </div>

            {adjustments.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Ajustes de saldo</p>
                {adjustments.map(item => (
                  <div key={item.id} className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-gray-800">{item.reason}</p>
                      <p className="text-xs text-gray-400">{new Date(item.created_at).toLocaleDateString('pt-BR')}</p>
                    </div>
                    <span className="shrink-0 text-sm font-medium">{Number(item.amount) > 0 ? '+' : '−'} R$ {fmtBRL(Math.abs(Number(item.amount)))}</span>
                  </div>
                ))}
              </div>
            )}

            {/* histórico de saques */}
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Histórico de saques</p>
              {withdrawals.length === 0 && (
                <p className="text-sm text-gray-400">Nenhum saque realizado ainda.</p>
              )}
              {withdrawals.map(w => (
                <div key={w.id} className="mb-2 flex items-center justify-between rounded-xl border border-gray-200 bg-white px-4 py-3">
                  <div>
                    <p className="text-sm font-medium text-gray-800">R$ {Number(w.valor).toFixed(2)}</p>
                    <p className="text-xs text-gray-400">
                      {new Date(w.paid_at).toLocaleDateString('pt-BR')}
                    </p>
                  </div>
                  <span className="rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-700">Pago</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {showFixedActions && (
        <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 border-t border-gray-200 bg-white/95 px-4 pt-3 pb-3 shadow-[0_-4px_12px_rgba(0,0,0,0.08)] backdrop-blur">
          <div className="mx-auto max-w-md space-y-2">
            {readyOrdersToDispatch.length > 0 && (
              <button
                type="button"
                onClick={requestDispatch}
                disabled={dispatching}
                className="w-full rounded-lg bg-purple-600 py-3 text-sm font-semibold text-white hover:bg-purple-700 disabled:opacity-60"
              >
                {dispatching ? 'Despachando pedidos...' : 'Despachar pedidos prontos'}
              </button>
            )}
          </div>
        </div>
      )}
      {confirmingDelivery && (
        <ConfirmDeliveryModal
          order={confirmingDelivery.order}
          hasStoredCode={confirmingDelivery.hasStoredCode}
          storedCodeCredential={confirmingDelivery.storedCodeCredential}
          onClose={() => setConfirmingDelivery(null)}
          onConfirmed={() => { loadOrders(); loadBalance(); }}
        />
      )}
      {showDispatchWarning && (
        <div role="dialog" aria-modal="true" aria-labelledby="dispatch-warning-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-lg">
            <h2 id="dispatch-warning-title" className="text-lg font-semibold">Antes de despachar</h2>
            <p className="mt-2 text-sm text-gray-600">Há pagamentos na entrega entre seus pedidos:</p>
            {paymentWarnings.cash.length > 0 && <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Pegue o troco para pagamento em dinheiro: {paymentWarnings.cash.join(', ')}.</p>}
            {paymentWarnings.card.length > 0 && <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Pegue a maquininha para pagamento com cartão: {paymentWarnings.card.join(', ')}.</p>}
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={() => setShowDispatchWarning(false)} className="flex-1 rounded-lg border border-gray-300 py-2 text-sm font-medium text-gray-600">Cancelar</button>
              <button type="button" onClick={() => { setShowDispatchWarning(false); dispatchReadyOrders(); }} disabled={dispatching || readyOrdersToDispatch.length === 0} className="flex-1 rounded-lg bg-brand-500 py-2 text-sm font-semibold text-white disabled:opacity-60">Despachar</button>
            </div>
          </div>
        </div>
      )}
      <DriverMenu
        open={menuOpen}
        onClose={closeMenu}
        navigationApp={navigationApp}
        onSelectNavigationApp={selectNavigationApp}
        returnToStoreUrl={navigationApp === 'waze'
          ? buildWazeDestinationUrl(`${STORE_COORDINATES[1]},${STORE_COORDINATES[0]}`)
          : buildGoogleMapsDestinationUrl(STORE_RETURN_ADDRESS)}
        onSignOut={signOut}
      />
      <nav className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(4.5rem+env(safe-area-inset-bottom))] justify-around border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)]" aria-label="Navegação das entregas">
        {tabs.map(t => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}
            className={`flex flex-1 flex-col items-center gap-1 px-1 py-2 text-xs font-semibold ${tab === t.id ? 'text-brand-600' : 'text-slate-500'}`}>
            <NavigationIcon name={{ disponiveis: 'available', ativas: 'deliveries', finalizadas: 'finished', saque: 'wallet' }[t.id]} />
            {t.label}
          </button>
        ))}
        <button type="button" onClick={() => setMenuOpen(true)} aria-haspopup="dialog" aria-expanded={menuOpen}
          className="flex flex-1 flex-col items-center gap-1 px-1 py-2 text-xs font-semibold text-slate-500">
          <NavigationIcon name="more" />
          Menu
        </button>
      </nav>
    </div>
  );
}
