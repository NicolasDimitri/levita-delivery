import { supabaseAdmin } from './supabaseAdmin.js';
import { canAccessDeliveries } from './deliveryAccess.js';
import { STORE_COORDINATES } from './deliveryAddress.js';
import { bestRoute, routeMetricsFromOrigin, shortestDistanceMatrix, suggestGroups } from './routePlanning.js';
import { ensureStoreMetrics, getStoreMetrics } from './storeRouteMetrics.js';
import { isRouteMetricsBackfillEligible } from './routeMetrics.js';

const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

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

  const { action } = req.body;
  if (!['suggest_delivery_groups', 'suggest_delivery_order', 'recalculate_route_distances', 'get_store_metrics', 'calculate_store_metrics'].includes(action)) {
    return res.status(400).json({ error: 'Ação de rota não suportada.' });
  }
  if (['recalculate_route_distances', 'calculate_store_metrics'].includes(action) && !apiKey?.trim()) {
    return res.status(503).json({ error: 'Serviço de rotas não configurado.' });
  }

  const { orderIds } = req.body;
  const grouping = action === 'suggest_delivery_groups';
  const recalculating = action === 'recalculate_route_distances';
  const calculatingStoreMetrics = action === 'calculate_store_metrics';
  if (recalculating && profile.role !== 'driver') {
    return res.status(403).json({ error: 'Apenas entregadores podem recalcular suas rotas.' });
  }
  if (calculatingStoreMetrics && profile.role !== 'admin') {
    return res.status(403).json({ error: 'Apenas administradores podem atualizar métricas de rota.' });
  }
  const maxOrders = grouping ? 6 : action === 'get_store_metrics' ? 100 : 3;
  if (!Array.isArray(orderIds) || orderIds.length < 1 || orderIds.length > maxOrders ||
      orderIds.some(id => !uuid(id)) || new Set(orderIds).size !== orderIds.length) {
    return res.status(400).json({ error: `Selecione de 1 a ${maxOrders} pedidos válidos.` });
  }
  const { data, error } = await db.from('orders')
    .select('id, fulfillment_type, driver_id, status, created_at, ifood_dispatched_at, ifood_dispatching_at, latitude, longitude, route_latitude, route_longitude')
    .in('id', orderIds);
  if (error) {
    console.error('Falha ao buscar pedidos para rotas', error);
    return res.status(500).json({ error: 'Não foi possível consultar os pedidos.' });
  }
  const byId = new Map((data || []).map(order => [order.id, order]));
  const orders = orderIds.map(id => byId.get(id));
  if (calculatingStoreMetrics && profile.role === 'admin' &&
      orders.some(order => order && !isRouteMetricsBackfillEligible(order))) {
    return res.status(409).json({
      error: 'Aguarde 60 segundos após a criação do pedido para solicitar o cálculo manual das métricas.'
    });
  }
  const eligible = order => {
    if (order?.fulfillment_type !== 'delivery') return false;
    if (['get_store_metrics', 'calculate_store_metrics'].includes(action)) {
      if (profile.role === 'admin') {
        return ['recebido', 'em_preparo', 'pronto', 'em_rota'].includes(order.status) ||
          (action === 'get_store_metrics' && ['entregue', 'cancelado'].includes(order.status));
      }
      if (calculatingStoreMetrics) return false;
      if (order.driver_id === auth.user.id) {
        return ['recebido', 'em_preparo', 'pronto', 'em_rota'].includes(order.status);
      }
      return !order.driver_id && !order.ifood_dispatching_at &&
        ((['recebido', 'em_preparo', 'pronto'].includes(order.status) && !order.ifood_dispatched_at) ||
         (order.status === 'em_rota' && Boolean(order.ifood_dispatched_at)));
    }
    if (!grouping) return profile.role === 'driver' && order.driver_id === auth.user.id && order.status === 'em_rota';
    return !order.driver_id && !order.ifood_dispatching_at &&
      ((['recebido', 'em_preparo', 'pronto'].includes(order.status) && !order.ifood_dispatched_at) ||
       (order.status === 'em_rota' && Boolean(order.ifood_dispatched_at)));
  };
  if (!orders.every(eligible)) return res.status(409).json({ error: 'Os pedidos mudaram ou não estão disponíveis para esta operação. Atualize a tela.' });
  try {
    if (action === 'get_store_metrics') {
      const metrics = await getStoreMetrics(db, orders);
      return res.status(200).json({ metrics });
    }

    if (calculatingStoreMetrics) {
      const metrics = await ensureStoreMetrics(db, orders, apiKey, fetchImpl);
      return res.status(200).json({ metrics });
    }

    if (recalculating) {
      const { data: previousOrders, error: previousError } = await db.from('orders')
        .select('latitude, longitude, route_latitude, route_longitude')
        .eq('driver_id', auth.user.id)
        .eq('fulfillment_type', 'delivery')
        .eq('status', 'entregue')
        .not('delivered_at', 'is', null)
        .order('delivered_at', { ascending: false })
        .limit(1);
      if (previousError) {
        console.error('Falha ao buscar a última entrega concluída', previousError);
        return res.status(500).json({ error: 'Não foi possível determinar a origem da rota.' });
      }
      const previous = previousOrders?.[0];
      const origin = previous || {
        latitude: STORE_COORDINATES[1],
        longitude: STORE_COORDINATES[0]
      };
      if (previous && (previous.latitude === null || previous.latitude === undefined ||
          String(previous.latitude).trim() === '' || previous.longitude === null ||
          previous.longitude === undefined || String(previous.longitude).trim() === '' ||
          !Number.isFinite(Number(previous.latitude)) ||
          Math.abs(Number(previous.latitude)) > 90 ||
          !Number.isFinite(Number(previous.longitude)) ||
          Math.abs(Number(previous.longitude)) > 180)) {
        return res.status(409).json({ error: 'A última entrega concluída não tem coordenadas originais válidas.' });
      }
      const metrics = (await routeMetricsFromOrigin(origin, orders, apiKey, fetchImpl))
        .map(({ orderId, distanceKm, durationMinutes }) => ({ orderId, distanceKm, durationMinutes }));
      return res.status(200).json({
        distances: metrics.map(metric => ({
          orderId: metric.orderId,
          distanceKm: metric.distanceKm
        })),
        metrics
      });
    }

    const distances = await shortestDistanceMatrix(orders, apiKey, fetchImpl);
    const plans = grouping ? suggestGroups(orders.length, distances) : [bestRoute(orders.map((_, i) => i + 1), distances)];
    if (plans.some(plan => !plan)) throw new Error('Percurso indisponível.');
    return res.status(200).json({
      groups: plans.map(plan => ({ orderIds: plan.sequence.map(index => orders[index - 1].id), distance: plan.distance }))
    });
  } catch (routeError) {
    console.error('Falha ao planejar rota', routeError.message);
    return res.status(502).json({ error: `Não foi possível calcular a rota: ${routeError.message}` });
  }

}

export default handleRoutePlanning;
