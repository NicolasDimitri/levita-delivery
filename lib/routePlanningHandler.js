import { supabaseAdmin } from './supabaseAdmin.js';
import { getStoreMetrics } from './storeRouteMetrics.js';
import { canAccessDeliveries } from './deliveryAccess.js';
import { earningsForDistance, ensureMetricsAndFillEarnings } from './driverRouteEarnings.js';
import { isRouteMetricsBackfillEligible } from './routeMetrics.js';
import { isOwnDelivery } from './orderFulfillment.js';

export const ROUTE_ACTIONS = ['get_store_metrics', 'backfill_store_metrics', 'calculate_store_metrics'];

const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

// Repasse exibido: valor registrado no histórico tem prioridade; sem histórico, a faixa da
// distância shortest salva. Sem métrica salva, nenhum valor é informado.
export function deliveryFees(orders, metrics, histories) {
  const metricById = new Map(metrics.map(metric => [metric.orderId, metric]));
  const historyById = new Map(histories.map(history => [history.order_id, history]));
  return orders.filter(isOwnDelivery).flatMap(order => {
    const history = historyById.get(order.id);
    if (history && history.valor_entrega !== null && history.valor_entrega !== undefined) {
      return [{ orderId: order.id, amount: Number(history.valor_entrega), source: 'history' }];
    }
    const metric = metricById.get(order.id);
    if (!metric) return [];
    try {
      return [{ orderId: order.id, amount: earningsForDistance(metric.shortestDistanceMeters), source: 'estimate' }];
    } catch {
      return [];
    }
  });
}

export async function handleRoutePlanning(req, res, {
  db = supabaseAdmin, apiKey = process.env.ORS_API_KEY, fetchImpl = fetch
} = {}) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth?.user) return res.status(401).json({ error: 'Não autenticado' });
  const { data: profile, error: profileError } = await db.from('profiles')
    .select('role, driver_approved').eq('id', auth.user.id).single();
  if (profileError || !canAccessDeliveries(profile)) {
    return res.status(403).json({ error: 'Acesso não autorizado' });
  }

  const { action, orderIds } = req.body;
  if (!ROUTE_ACTIONS.includes(action)) {
    return res.status(400).json({ error: 'Ação de rota não suportada.' });
  }
  const backfilling = action === 'backfill_store_metrics' || action === 'calculate_store_metrics';
  if (backfilling && profile.role !== 'admin') {
    return res.status(403).json({ error: 'Apenas administradores podem recalcular métricas antigas.' });
  }
  if (backfilling && !apiKey?.trim()) {
    return res.status(503).json({ error: 'Serviço de rotas não configurado.' });
  }
  const maxOrders = action === 'get_store_metrics' ? 100 : 6;
  if (!Array.isArray(orderIds) || orderIds.length < 1 || orderIds.length > maxOrders ||
      orderIds.some(id => !uuid(id)) || new Set(orderIds).size !== orderIds.length) {
    return res.status(400).json({ error: `Selecione de 1 a ${maxOrders} pedidos válidos.` });
  }
  const { data, error } = await db.from('orders')
    .select('id, driver_id, status, created_at, fulfillment_type, ifood_dispatched_at, ifood_dispatching_at, latitude, longitude, route_latitude, route_longitude')
    .in('id', orderIds);
  if (error) {
    console.error('Falha ao buscar pedidos para métricas', error);
    return res.status(500).json({ error: 'Não foi possível consultar os pedidos.' });
  }
  const byId = new Map((data || []).map(order => [order.id, order]));
  const orders = orderIds.map(id => byId.get(id));
  const eligible = order => {
    if (!order) return false;
    if (backfilling) {
      return isOwnDelivery(order) && order.status !== 'cancelado' && isRouteMetricsBackfillEligible(order);
    }
    if (profile.role === 'admin') return ['recebido', 'em_preparo', 'pronto', 'em_rota', 'entregue', 'cancelado'].includes(order.status);
    if (!isOwnDelivery(order)) return false;
    if (order.driver_id === auth.user.id) return ['recebido', 'em_preparo', 'pronto', 'em_rota'].includes(order.status);
    return !order.driver_id && !order.ifood_dispatching_at &&
      ((['recebido', 'em_preparo', 'pronto'].includes(order.status) && !order.ifood_dispatched_at) ||
       (order.status === 'em_rota' && Boolean(order.ifood_dispatched_at)));
  };
  if (!orders.every(eligible)) return res.status(409).json({ error: 'Os pedidos mudaram ou não estão disponíveis para esta operação. Atualize a tela.' });
  try {
    if (backfilling) {
      // Recuperação explícita do administrador: exceção documentada ao uso do ORS só na criação.
      const metrics = await ensureMetricsAndFillEarnings(db, orders, apiKey, { fetchImpl });
      if (orders.some(order => !metrics.some(metric => metric.orderId === order.id))) {
        return res.status(409).json({ error: 'As métricas destes pedidos já estão sendo calculadas ou ainda não foram persistidas.' });
      }
      return res.status(200).json({ metrics });
    }

    const metrics = await getStoreMetrics(db, orders);
    const { data: histories, error: historyError } = await db.from('delivery_history')
      .select('order_id, valor_entrega')
      .in('order_id', orders.map(order => order.id));
    if (historyError) throw historyError;
    if (typeof res.setHeader === 'function') res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      metrics,
      fees: deliveryFees(orders, metrics, histories || [])
    });
  } catch (routeError) {
    console.error('Falha ao obter métricas de rota', routeError.message);
    return res.status(502).json({ error: `Não foi possível obter as métricas: ${routeError.message}` });
  }
}

export default handleRoutePlanning;
