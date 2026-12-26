import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getStoreRouteMetricsGraceDeadline,
  isStoreRouteMetricsPending,
  STORE_ROUTE_METRICS_GRACE_MS
} from './storeRouteMetricsGrace.js';

test('janela inicial oculta pedidos novos e libera backfill após 60 segundos', () => {
  const now = Date.now();
  assert.equal(STORE_ROUTE_METRICS_GRACE_MS, 60000);
  assert.equal(isStoreRouteMetricsPending({
    created_at: new Date(now - STORE_ROUTE_METRICS_GRACE_MS + 1).toISOString()
  }, now), true);
  assert.equal(isStoreRouteMetricsPending({
    created_at: new Date(now - STORE_ROUTE_METRICS_GRACE_MS).toISOString()
  }, now), false);
  assert.equal(isStoreRouteMetricsPending({ created_at: 'data inválida' }, now), false);
  assert.equal(getStoreRouteMetricsGraceDeadline({ created_at: 'data inválida' }), null);
});
