import { getOrderDestinationCoordinates, STORE_COORDINATES } from './deliveryAddress.js';
import { routeMetricsFromOrigin } from './routePlanning.js';

export function matchesStoreRoute(order, row) {
  const destination = getOrderDestinationCoordinates(order);
  return Boolean(destination && row &&
    Number(row.origin_longitude) === STORE_COORDINATES[0] &&
    Number(row.origin_latitude) === STORE_COORDINATES[1] &&
    Number(row.destination_longitude) === destination.longitude &&
    Number(row.destination_latitude) === destination.latitude &&
    [row.matrix_distance_meters, row.shortest_distance_meters, row.shortest_duration_seconds]
      .every(value => value != null && Number.isFinite(Number(value)) && Number(value) >= 0));
}

export async function getCachedStoreRoute(db, order) {
  const { data, error } = await db.from('order_store_route_metrics')
    .select('*').eq('order_id', order.id).maybeSingle();
  if (error) throw error;
  return matchesStoreRoute(order, data) ? data : null;
}

function metricsForOrder(order, row) {
  if (!matchesStoreRoute(order, row)) return null;
  return {
    orderId: order.id,
    distanceKm: Number(row.shortest_distance_meters) / 1000,
    durationMinutes: Number(row.shortest_duration_seconds) / 60
  };
}

export async function getStoreMetrics(db, orders) {
  const { data, error } = await db.from('order_store_route_metrics')
    .select('*').in('order_id', orders.map(order => order.id));
  if (error) throw error;
  const cached = new Map((data || []).map(row => [row.order_id, row]));

  return orders.map(order => metricsForOrder(order, cached.get(order.id))).filter(Boolean);
}

export async function ensureStoreMetrics(db, orders, apiKey, fetchImpl) {
  const { data, error } = await db.from('order_store_route_metrics')
    .select('*').in('order_id', orders.map(order => order.id));
  if (error) throw error;
  const cached = new Map((data || []).map(row => [row.order_id, row]));
  const missing = orders.filter(order => !matchesStoreRoute(order, cached.get(order.id)));
  const measurable = missing.filter(order => getOrderDestinationCoordinates(order));
  if (measurable.length) {
    const origin = { latitude: STORE_COORDINATES[1], longitude: STORE_COORDINATES[0] };
    const metrics = await routeMetricsFromOrigin(origin, measurable, apiKey, fetchImpl);
    const rows = metrics.map((metric, index) => {
      const destination = getOrderDestinationCoordinates(measurable[index]);
      return {
        order_id: metric.orderId,
        origin_latitude: STORE_COORDINATES[1],
        origin_longitude: STORE_COORDINATES[0],
        destination_latitude: destination.latitude,
        destination_longitude: destination.longitude,
        matrix_distance_meters: metric.matrixDistanceMeters,
        shortest_distance_meters: metric.shortestDistanceMeters,
        shortest_duration_seconds: metric.durationMinutes * 60
      };
    });
    const { error: saveError } = await db.from('order_store_route_metrics').upsert(rows, { onConflict: 'order_id' });
    if (saveError) throw saveError;
    for (const row of rows) cached.set(row.order_id, row);
  }

  return orders.map(order => metricsForOrder(order, cached.get(order.id))).filter(Boolean);
}
