import { getOrderDestinationCoordinates, STORE_COORDINATES } from './deliveryAddress.js';
import { routeMetricsFromOrigin } from './routePlanning.js';
import { randomUUID } from 'node:crypto';
import { isOwnDelivery } from './orderFulfillment.js';

export class StoreRouteMetricsPendingError extends Error {
  constructor(orderIds) {
    super('As métricas destes pedidos já estão sendo calculadas por outra solicitação.');
    this.name = 'StoreRouteMetricsPendingError';
    this.orderIds = orderIds;
  }
}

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

async function loadStoreRouteRows(db, orders) {
  if (!orders.length) return new Map();
  const { data, error } = await db.from('order_store_route_metrics')
    .select('*').in('order_id', orders.map(order => order.id));
  if (error) throw error;
  return new Map((data || []).map(row => [row.order_id, row]));
}

function metricsForOrders(orders, rows) {
  return orders.filter(isOwnDelivery).flatMap(order => {
    const row = rows.get(order.id);
    if (!matchesStoreRoute(order, row)) return [];
    return [{
      orderId: order.id,
      distanceKm: Number(row.matrix_distance_meters) / 1000,
      shortestDistanceKm: Number(row.shortest_distance_meters) / 1000,
      shortestDistanceMeters: Number(row.shortest_distance_meters),
      durationMinutes: Number(row.shortest_duration_seconds) / 60
    }];
  });
}

export async function getCachedStoreMetrics(db, orders) {
  const rows = await loadStoreRouteRows(db, orders);
  return metricsForOrders(orders, rows);
}

export async function ensureStoreMetrics(db, orders, apiKey, fetchImpl) {
  const cached = await loadStoreRouteRows(db, orders);
  // Retirada e logística do iFood nunca consultam o ORS.
  const missing = orders.filter(order =>
    isOwnDelivery(order) &&
    getOrderDestinationCoordinates(order) && !matchesStoreRoute(order, cached.get(order.id))
  );
  if (!missing.length) return metricsForOrders(orders, cached);

  const claimToken = randomUUID();
  const { data: claims, error: claimError } = await db.rpc('claim_order_store_route_metrics', {
    p_order_ids: missing.map(order => order.id),
    p_claim_token: claimToken
  });
  if (claimError) throw claimError;
  const claimedIds = new Set((claims || []).map(claim =>
    typeof claim === 'string' ? claim : claim.order_id
  ).filter(id => missing.some(order => order.id === id)));
  const claimedOrders = missing.filter(order => claimedIds.has(order.id));

  try {
    if (claimedOrders.length) {
      const claimedRows = await loadStoreRouteRows(db, claimedOrders);
      const stillMissing = claimedOrders.filter(order =>
        !matchesStoreRoute(order, claimedRows.get(order.id))
      );
      if (stillMissing.length) {
        const origin = { latitude: STORE_COORDINATES[1], longitude: STORE_COORDINATES[0] };
        const metrics = await routeMetricsFromOrigin(origin, stillMissing, apiKey, fetchImpl);
        const metricsById = new Map(metrics.map(metric => [metric.orderId, metric]));
        if (stillMissing.some(order => !metricsById.has(order.id))) {
          throw new Error('O serviço de rotas não retornou métricas para todos os pedidos.');
        }
        const rows = stillMissing.map(order => {
          const metric = metricsById.get(order.id);
          return {
            order_id: metric.orderId,
            origin_latitude: STORE_COORDINATES[1],
            origin_longitude: STORE_COORDINATES[0],
            destination_latitude: metric.destinationLatitude,
            destination_longitude: metric.destinationLongitude,
            matrix_distance_meters: metric.distanceMeters,
            shortest_distance_meters: metric.shortestDistanceMeters,
            shortest_duration_seconds: metric.durationMinutes * 60
          };
        });
        const { error: saveError } = await db.from('order_store_route_metrics')
          .upsert(rows, { onConflict: 'order_id' });
        if (saveError) throw saveError;
      }
    }

    const persistedRows = await loadStoreRouteRows(db, missing);
    for (const [orderId, row] of persistedRows) cached.set(orderId, row);
    const notPersisted = missing.filter(order =>
      !matchesStoreRoute(order, persistedRows.get(order.id))
    );
    if (notPersisted.length) {
      if (notPersisted.some(order => claimedIds.has(order.id))) {
        throw new Error('As métricas calculadas não foram confirmadas no banco de dados.');
      }
      throw new StoreRouteMetricsPendingError(notPersisted.map(order => order.id));
    }

    return metricsForOrders(orders, cached);
  } finally {
    if (claimedIds.size) {
      const { error: releaseError } = await db.from('order_store_route_metric_claims')
        .delete().in('order_id', [...claimedIds]).eq('claim_token', claimToken);
      if (releaseError) throw releaseError;
    }
  }
}
