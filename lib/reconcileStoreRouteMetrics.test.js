import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileStoreRouteMetrics, handleStoreRouteMetricsReconciliation } from './reconcileStoreRouteMetrics.js';
import { STORE_COORDINATES } from './deliveryAddress.js';
import { StoreRouteMetricsPendingError } from './storeRouteMetrics.js';

const now = Date.parse('2026-12-20T06:00:00Z');
const order = id => ({ id, latitude: -7.2, longitude: -35.8 });
function database(orders, rows = [], failure = null) {
  const filters = [];
  return {
    filters,
    from(table) {
      const query = {
        select() { return query; },
        in(column, values) { filters.push([table, 'in', column, values]); return query; },
        eq(column, value) { filters.push([table, 'eq', column, value]); return query; },
        is() { return query; },
        gte(column, value) { filters.push([table, 'gte', column, value]); return query; },
        lt(column, value) { filters.push([table, 'lt', column, value]); return query; },
        order() { return query; },
        limit(value) { filters.push([table, 'limit', value]); return query; },
        then(resolve, reject) {
          const data = table === 'orders' ? orders : table === 'delivery_history' ? [] : rows;
          return Promise.resolve({ data, error: failure }).then(resolve, reject);
        }
      };
      return query;
    }
  };
}

test('reconciliation recovers persisted orders on the next scheduled run without event redelivery', async () => {
  const db = database([order('one')]);
  let fail = true;
  const ensure = async (_db, orders) => {
    if (fail) throw new Error('temporary ORS failure');
    return [{ orderId: orders[0].id }];
  };
  const first = await reconcileStoreRouteMetrics(db, 'key', { now, ensure });
  assert.equal(first.failures.length, 1);
  assert.equal(first.pending, 1);
  fail = false;
  const retry = await reconcileStoreRouteMetrics(db, 'key', { now: now + 600000, ensure });
  assert.equal(retry.persisted, 1);
  assert.equal(retry.pending, 0);
  assert.ok(db.filters.some(filter => filter[1] === 'lt' && filter[3] === new Date(now - 60000).toISOString()));
  assert.ok(db.filters.some(filter => filter[1] === 'gte' && filter[3] === new Date(now - 48 * 3600000).toISOString()));
  assert.ok(db.filters.some(filter => filter[1] === 'limit' && filter[2] === 200));
  assert.ok(db.filters.some(filter => filter[1] === 'eq' && filter[2] === 'fulfillment_type' && filter[3] === 'delivery'),
    'retirada e logística do iFood não entram na reconciliação de rotas');
});

test('pending earnings are completed from saved metrics without calling ORS', async () => {
  const valid = {
    order_id: 'one', origin_longitude: STORE_COORDINATES[0], origin_latitude: STORE_COORDINATES[1],
    destination_latitude: -7.2, destination_longitude: -35.8,
    matrix_distance_meters: 2000, shortest_distance_meters: 1900, shortest_duration_seconds: 300
  };
  let filledIds = null;
  const result = await reconcileStoreRouteMetrics(database([order('one')], [valid]), 'key', {
    now,
    ensure: () => assert.fail('valid metrics must not call ORS'),
    fill: async (_db, ids) => { filledIds = ids; return { filled: 1, pending: 0 }; }
  });
  assert.deepEqual(filledIds, ['one']);
  assert.equal(result.earningsFilled, 1);
});

test('valid cache and missing coordinates never trigger a calculation', async () => {
  const valid = {
    order_id: 'one', origin_longitude: STORE_COORDINATES[0], origin_latitude: STORE_COORDINATES[1],
    destination_latitude: -7.2, destination_longitude: -35.8,
    matrix_distance_meters: 2000, shortest_distance_meters: 1900, shortest_duration_seconds: 300
  };
  const result = await reconcileStoreRouteMetrics(database([order('one'), { id: 'no-coordinates' }], [valid]), 'key', {
    now, ensure: () => assert.fail('valid metrics must not call ORS')
  });
  assert.equal(result.attempted, 0);
});

test('a later run reads a reconciled metric without computing it again', async () => {
  const rows = [];
  const db = database([order('one')], rows);
  const result = await reconcileStoreRouteMetrics(db, 'key', {
    now,
    ensure: async () => {
      rows.push({
        order_id: 'one', origin_longitude: STORE_COORDINATES[0], origin_latitude: STORE_COORDINATES[1],
        destination_latitude: -7.2, destination_longitude: -35.8,
        matrix_distance_meters: 2000, shortest_distance_meters: 1900, shortest_duration_seconds: 300
      });
      return [{ orderId: 'one' }];
    }
  });
  assert.equal(result.persisted, 1);
  const next = await reconcileStoreRouteMetrics(db, 'key', {
    now: now + 600000, ensure: () => assert.fail('persisted pair must not call ORS again')
  });
  assert.equal(next.pending, 0);
  assert.equal(next.attempted, 0);
});

test('batch is bounded and rotates past failures; existing claim contention stays pending', async () => {
  const db = database(Array.from({ length: 7 }, (_, index) => order(String(index))));
  const seen = new Set();
  for (let tick = 0; tick < 7; tick += 1) {
    const result = await reconcileStoreRouteMetrics(db, 'key', {
      now: now + tick * 600000,
      ensure: async (_db, orders) => {
        seen.add(orders[0].id);
        throw new StoreRouteMetricsPendingError([orders[0].id]);
      }
    });
    assert.equal(result.attempted, 2);
    assert.equal(result.pending, 7);
    assert.deepEqual(result.failures, []);
  }
  assert.equal(seen.size, 7);
});

test('database failures propagate without calculation', async () => {
  await assert.rejects(reconcileStoreRouteMetrics(database([], [], new Error('db unavailable')), 'key', {
    now, ensure: () => assert.fail('must not calculate on DB failure')
  }), /db unavailable/);
});

test('cron requires configured bearer secret and GET; partial failure is not reported as success', async () => {
  async function run(secret, authorization, method, failures = []) {
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    let calls = 0;
    await handleStoreRouteMetricsReconciliation({ method, headers: { authorization } }, res, {
      secret, apiKey: 'key', db: {},
      reconcile: async () => { calls += 1; return { failures }; }
    });
    return { res, calls };
  }
  assert.equal((await run(undefined, 'Bearer undefined', 'GET')).res.code, 401);
  assert.equal((await run('secret', 'Bearer wrong', 'GET')).calls, 0);
  assert.equal((await run('secret', 'Bearer secret', 'POST')).res.code, 405);
  assert.equal((await run('secret', 'Bearer secret', 'GET')).res.code, 200);
  assert.equal((await run('secret', 'Bearer secret', 'GET', [{ orderId: 'one', error: 'ORS failed' }])).res.code, 502);
});
