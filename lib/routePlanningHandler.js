import { supabaseAdmin } from './supabaseAdmin.js';
import { STORE_COORDINATES } from './deliveryAddress.js';
import {
  bestRoute,
  routeMetricsFromOrigin,
  shortestDistanceMatrix,
  suggestGroups
} from './routePlanning.js';
import {
  ensureStoreMetrics,
  getCachedStoreMetrics,
  StoreRouteMetricsPendingError
} from './storeRouteMetrics.js';
import { getStoredDeliveryCodeCredentials } from './storedDeliveryCode.js';
import { isStoreRouteMetricsPending } from './storeRouteMetricsGrace.js';

const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export async function handleRoutePlanning(req, res, {
  db = supabaseAdmin, apiKey = process.env.ORS_API_KEY, fetchImpl = fetch
} = {}) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth?.user) return res.status(401).json({ error: 'Não autenticado' });
  const { data: profile, error: profileError } = await db.from('profiles')
    .select('role').eq('id', auth.user.id).single();
  if (profileError || !['admin', 'driver'].includes(profile?.role)) {
    return res.status(403).json({ error: 'Acesso não autorizado' });
  }

  const { action } = req.body;
  if (!['suggest_delivery_groups', 'suggest_delivery_order', 'recalculate_route_distances', 'get_store_metrics', 'backfill_store_metrics'].includes(action)) {
    return res.status(400).json({ error: 'Ação de rota não suportada.' });
  }
  const { orderIds } = req.body;
  const grouping = action === 'suggest_delivery_groups';
  const recalculating = action === 'recalculate_route_distances';
  const gettingStoreMetrics = action === 'get_store_metrics';
  const backfillingStoreMetrics = action === 'backfill_store_metrics';
  if (backfillingStoreMetrics && profile.role !== 'admin') {
    return res.status(403).json({ error: 'Apenas administradores podem recalcular métricas antigas.' });
  }
  if (recalculating && profile.role !== 'driver') {
    return res.status(403).json({ error: 'Apenas entregadores podem recalcular suas rotas.' });
  }
  if (!apiKey?.trim() && action !== 'get_store_metrics') {
    return res.status(503).json({ error: 'Serviço de rotas não configurado.' });
  }
  const maxOrders = grouping || backfillingStoreMetrics || (gettingStoreMetrics && profile.role === 'admin') ? 6 : 3;
  if (!Array.isArray(orderIds) || orderIds.length < 1 || orderIds.length > maxOrders ||
      orderIds.some(id => !uuid(id)) || new Set(orderIds).size !== orderIds.length) {
    return res.status(400).json({ error: `Selecione de 1 a ${maxOrders} pedidos válidos.` });
  }
  const { data, error } = await db.from('orders')
    .select('id, driver_id, status, created_at, ifood_customer_id, ifood_dispatched_at, ifood_dispatching_at, latitude, longitude, route_latitude, route_longitude')
    .in('id', orderIds);
  if (error) {
    console.error('Falha ao buscar pedidos para rotas', error);
    return res.status(500).json({ error: 'Não foi possível consultar os pedidos.' });
  }
  const byId = new Map((data || []).map(order => [order.id, order]));
  const orders = orderIds.map(id => byId.get(id));
  const eligible = order => {
    if (!order) return false;
    if (backfillingStoreMetrics) {
      return profile.role === 'admin' && order.status !== 'cancelado' &&
        !isStoreRouteMetricsPending(order);
    }
    if (gettingStoreMetrics) {
      if (profile.role === 'admin') return ['recebido', 'em_preparo', 'pronto', 'em_rota', 'entregue', 'cancelado'].includes(order.status);
      return ['recebido', 'em_preparo', 'pronto', 'em_rota'].includes(order.status) &&
        (!order.driver_id || order.driver_id === auth.user.id);
    }
    if (!grouping) return profile.role === 'driver' && order.driver_id === auth.user.id && order.status === 'em_rota';
    return !order.driver_id && !order.ifood_dispatching_at &&
      ((['recebido', 'em_preparo', 'pronto'].includes(order.status) && !order.ifood_dispatched_at) ||
       (order.status === 'em_rota' && Boolean(order.ifood_dispatched_at)));
  };
  if (!orders.every(eligible)) return res.status(409).json({ error: 'Os pedidos mudaram ou não estão disponíveis para esta operação. Atualize a tela.' });
  try {
    if (gettingStoreMetrics) {
      const metrics = await getCachedStoreMetrics(db, orders);
      const credentials = profile.role === 'driver'
        ? await getStoredDeliveryCodeCredentials(db, orders.filter(order => order.status === 'em_rota'), auth.user.id)
        : new Map();
      if (typeof res.setHeader === 'function') res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        metrics,
        storedCodes: [...credentials].map(([orderId, credential]) => ({ orderId, ...credential }))
      });
    }

    if (backfillingStoreMetrics) {
      const metrics = await ensureStoreMetrics(db, orders, apiKey, fetchImpl);
      return res.status(200).json({ metrics });
    }

    if (recalculating) {
      const { data: previousOrders, error: previousError } = await db.from('orders')
        .select('latitude, longitude')
        .eq('driver_id', auth.user.id)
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
      const metrics = await routeMetricsFromOrigin(origin, orders, apiKey, fetchImpl);
      return res.status(200).json({
        metrics: metrics.map(({ orderId, distanceKm, durationMinutes }) => ({
          orderId,
          distanceKm,
          durationMinutes
        }))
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
    if (routeError instanceof StoreRouteMetricsPendingError) {
      return res.status(409).json({ error: routeError.message });
    }
    return res.status(502).json({ error: `Não foi possível calcular a rota: ${routeError.message}` });
  }

}

export default handleRoutePlanning;
