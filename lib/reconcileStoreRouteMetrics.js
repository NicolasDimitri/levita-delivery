import { getOrderDestinationCoordinates } from './deliveryAddress.js';
import { ensureStoreMetrics, matchesStoreRoute, StoreRouteMetricsPendingError } from './storeRouteMetrics.js';

export async function reconcileStoreRouteMetrics(db, apiKey, { now = Date.now(), ensure = ensureStoreMetrics } = {}) {
  if (!apiKey?.trim()) throw new Error('ORS_API_KEY nao configurada');
  const { data: orders, error } = await db.from('orders')
    .select('id, created_at, latitude, longitude, route_latitude, route_longitude')
    .in('status', ['recebido', 'em_preparo', 'pronto', 'em_rota', 'entregue'])
    .gte('created_at', new Date(now - 48 * 60 * 60 * 1000).toISOString())
    .lt('created_at', new Date(now - 60 * 1000).toISOString())
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(200);
  if (error) throw error;
  if (!orders?.length) return { scanned: 0, attempted: 0, persisted: 0, pending: 0, failures: [] };

  const { data: rows, error: cacheError } = await db.from('order_store_route_metrics')
    .select('*').in('order_id', orders.map(order => order.id));
  if (cacheError) throw cacheError;
  const cached = new Map((rows || []).map(row => [row.order_id, row]));
  const missing = orders.filter(order =>
    getOrderDestinationCoordinates(order) && !matchesStoreRoute(order, cached.get(order.id)));
  const result = { scanned: orders.length, attempted: 0, persisted: 0, pending: missing.length, failures: [] };
  if (!missing.length) return result;

  // Rotate the bounded batch so a permanently failing destination cannot monopolize retries.
  const offset = Math.floor(now / (10 * 60 * 1000)) % missing.length;
  for (let index = 0; index < Math.min(2, missing.length); index += 1) {
    const order = missing[(offset + index) % missing.length];
    result.attempted += 1;
    try {
      const metrics = await ensure(db, [order], apiKey);
      if (!metrics.some(metric => metric.orderId === order.id)) {
        throw new Error('Metrica nao confirmada no banco');
      }
      result.persisted += 1;
      result.pending -= 1;
    } catch (routeError) {
      if (routeError instanceof StoreRouteMetricsPendingError) continue;
      console.error('Falha ao reconciliar metrica de rota', { orderId: order.id, error: routeError.message });
      result.failures.push({ orderId: order.id, error: routeError.message });
    }
  }
  return result;
}

export async function handleStoreRouteMetricsReconciliation(req, res, { db, secret, apiKey, reconcile = reconcileStoreRouteMetrics }) {
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Nao autorizado' });
  }
  if (req.method !== 'GET') return res.status(405).json({ error: 'Metodo nao permitido' });
  try {
    const result = await reconcile(db, apiKey);
    console.info('Reconciliacao de metricas de rota', result);
    return res.status(result.failures.length ? 502 : 200).json(result);
  } catch (error) {
    console.error('Falha na reconciliacao de metricas de rota', error.message);
    return res.status(500).json({ error: error.message });
  }
}
