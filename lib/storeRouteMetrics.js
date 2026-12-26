import { randomUUID } from 'node:crypto';
import { getOrderDestinationCoordinates, STORE_COORDINATES } from './deliveryAddress.js';
import { routeMetricsFromOrigin } from './routePlanning.js';
import { isOwnDelivery } from './orderFulfillment.js';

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
    distanceKm: Number(row.matrix_distance_meters) / 1000,
    shortestDistanceMeters: Number(row.shortest_distance_meters),
    shortestDistanceKm: Number(row.shortest_distance_meters) / 1000,
    durationMinutes: Number(row.shortest_duration_seconds) / 60
  };
}

export async function getStoreMetrics(db, orders) {
  const { data, error } = await db.from('order_store_route_metrics')
    .select('*').in('order_id', orders.map(order => order.id));
  if (error) throw error;
  const cached = new Map((data || []).map(row => [row.order_id, row]));

  return orders.filter(isOwnDelivery).map(order => metricsForOrder(order, cached.get(order.id))).filter(Boolean);
}

export async function ensureStoreMetrics(db, orders, apiKey, fetchImpl) {
  orders = orders.filter(isOwnDelivery);
  if (!orders.length) return [];
  let claimedIds = new Set();
  const { data, error } = await db.from('order_store_route_metrics')
    .select('*').in('order_id', orders.map(order => order.id));
  if (error) throw error;
  const cached = new Map((data || []).map(row => [row.order_id, row]));
  const missing = orders.filter(order => !matchesStoreRoute(order, cached.get(order.id)));
  const measurable = missing.filter(order => getOrderDestinationCoordinates(order));
  if (measurable.length) {
    const claimToken = randomUUID();
    const { data: claims, error: claimError } = await db.rpc('claim_order_store_route_metrics', {
      p_order_ids: measurable.map(order => order.id),
      p_claim_token: claimToken
    });
    if (claimError) throw claimError;
    claimedIds = new Set((claims || []).map(claim => claim.order_id));
    const claimed = measurable.filter(order => claimedIds.has(order.id));

    try {
      if (claimed.length) {
        const { data: latest, error: latestError } = await db.from('order_store_route_metrics')
          .select('*').in('order_id', claimed.map(order => order.id));
        if (latestError) throw latestError;
        const completed = new Map((latest || []).map(row => [row.order_id, row]));
        const stillMissing = claimed.filter(order => !matchesStoreRoute(order, completed.get(order.id)));
        const origin = { latitude: STORE_COORDINATES[1], longitude: STORE_COORDINATES[0] };
        const metrics = stillMissing.length
          ? await routeMetricsFromOrigin(origin, stillMissing, apiKey, fetchImpl)
          : [];
        const rows = metrics.map((metric, index) => {
          const destination = getOrderDestinationCoordinates(stillMissing[index]);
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
        if (rows.length) {
          const { error: saveError } = await db.from('order_store_route_metrics').upsert(rows, { onConflict: 'order_id' });
          if (saveError) throw saveError;
        }
      }
    } finally {
      const { error: releaseError } = await db.from('order_store_route_metric_claims')
        .delete().eq('claim_token', claimToken);
      if (releaseError) {
        console.error('Não foi possível liberar a reserva das métricas de rota', {
          orderIds: claimed.map(order => order.id),
          error: releaseError.message
        });
        throw releaseError;
      }
    }
  }

  const { data: finalRows, error: finalError } = await db.from('order_store_route_metrics')
    .select('*').in('order_id', orders.map(order => order.id));
  if (finalError) throw finalError;
  const finalCached = new Map((finalRows || []).map(row => [row.order_id, row]));
  if (orders.some(order => claimedIds.has(order.id) && !matchesStoreRoute(order, finalCached.get(order.id)))) {
    throw new Error('As métricas calculadas não foram confirmadas no banco de dados.');
  }
  return orders.map(order => metricsForOrder(order, finalCached.get(order.id))).filter(Boolean);
}
