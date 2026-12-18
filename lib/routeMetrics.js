import { getOrderDestinationCoordinates } from './deliveryAddress.js';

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
