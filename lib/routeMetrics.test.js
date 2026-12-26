import test from 'node:test';
import assert from 'node:assert/strict';
import { getMatchingRouteFee, getMatchingRouteMetrics, getRouteMetricsCoordinateKey, hasCompleteRouteMetrics } from './routeMetrics.js';

test('métricas em cache só correspondem às coordenadas efetivas do pedido', () => {
  const order = { latitude: -7.2, longitude: -35.8 };
  const metrics = { distanceKm: 5.6, durationMinutes: 11 };
  const cachedMetrics = {
    metric: metrics,
    coordinateKey: getRouteMetricsCoordinateKey(order)
  };

  assert.equal(getMatchingRouteMetrics(order, cachedMetrics), metrics);
  assert.equal(getMatchingRouteMetrics({
    ...order, route_latitude: -7.3, route_longitude: -35.9
  }, cachedMetrics), undefined);
  assert.equal(getMatchingRouteMetrics({ ...order, latitude: null, longitude: null }, cachedMetrics), undefined);
  assert.equal(hasCompleteRouteMetrics(metrics), true);
  assert.equal(hasCompleteRouteMetrics({ distanceKm: 5.6 }), false);
});

test('repasse estimado acompanha coordenadas, mas repasse histórico é preservado', () => {
  const order = { latitude: -7.2, longitude: -35.8 };
  const changed = { ...order, route_latitude: -7.3, route_longitude: -35.9 };
  const fee = { amount: 5, source: 'estimate' };
  const cached = { fee, coordinateKey: getRouteMetricsCoordinateKey(order) };
  assert.equal(getMatchingRouteFee(order, cached), fee);
  assert.equal(getMatchingRouteFee(changed, cached), undefined);
  const recorded = { amount: 6, source: 'history' };
  assert.equal(getMatchingRouteFee(changed, { ...cached, fee: recorded }), recorded);
});
