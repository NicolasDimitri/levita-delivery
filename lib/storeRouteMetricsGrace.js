export const STORE_ROUTE_METRICS_GRACE_MS = 60 * 1000;

export function getStoreRouteMetricsGraceDeadline(order) {
  const createdAt = Date.parse(order?.created_at || '');
  return Number.isFinite(createdAt) ? createdAt + STORE_ROUTE_METRICS_GRACE_MS : null;
}

export function isStoreRouteMetricsPending(order, now = Date.now()) {
  const deadline = getStoreRouteMetricsGraceDeadline(order);
  return deadline !== null && deadline > now;
}
