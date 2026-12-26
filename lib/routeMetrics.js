import { getOrderDestinationCoordinates } from './deliveryAddress.js';

export const ROUTE_METRICS_INITIAL_GRACE_MS = 60 * 1000;

export function isRouteMetricsBackfillEligible(order, now = Date.now()) {
  const createdAt = Date.parse(order?.created_at || '');
  return Number.isFinite(createdAt) && now - createdAt >= ROUTE_METRICS_INITIAL_GRACE_MS;
}

export function getRouteMetricsCoordinateKey(order) {
  if (!order) return null;
  const coordinates = getOrderDestinationCoordinates(order);
  return coordinates ? `${coordinates.latitude}:${coordinates.longitude}` : null;
}

export function hasCompleteRouteMetrics(metrics) {
  return Number.isFinite(metrics?.distanceKm) && Number.isFinite(metrics?.durationMinutes);
}

export function getMatchingRouteMetrics(order, cachedMetrics) {
  const coordinateKey = getRouteMetricsCoordinateKey(order);
  return coordinateKey && cachedMetrics?.coordinateKey === coordinateKey
    ? cachedMetrics.metric
    : undefined;
}

export function getMatchingRouteFee(order, cachedMetrics) {
  if (cachedMetrics?.fee?.source === 'history') return cachedMetrics.fee;
  const coordinateKey = getRouteMetricsCoordinateKey(order);
  return coordinateKey && cachedMetrics?.coordinateKey === coordinateKey
    ? cachedMetrics.fee
    : undefined;
}
