import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileStoreRouteMetrics, handleStoreRouteMetricsReconciliation } from './reconcileStoreRouteMetrics.js';
import { ensureStoreMetrics } from './storeRouteMetrics.js';
import { STORE_COORDINATES } from './deliveryAddress.js';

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

function realMetricsDatabase(orders) {
  const rows = new Map();
  let token = null;
  return {
    rows,
    dropWrites: false,
    async rpc(name, args) {
      assert.equal(name, 'claim_order_store_route_metrics');
      if (token) return { data: [], error: null };
      token = args.p_claim_token;
      return { data: args.p_order_ids.map(id => ({ order_id: id })), error: null };
    },
    from(table) {
      if (table === 'orders') {
        const query = {
          select: () => query, eq: () => query, in: () => query, gte: () => query, lt: () => query,
          order: () => query, limit: async () => ({ data: orders, error: null })
        };
        return query;
      }
      if (table === 'order_store_route_metrics') return {
        select: () => ({ in: async (_field, ids) => ({ data: ids.map(id => rows.get(id)).filter(Boolean), error: null }) }),
        upsert: async values => {
          if (!this.dropWrites) values.forEach(value => rows.set(value.order_id, value));
          return { error: null };
        }
      };
      if (table === 'delivery_history') return {
        select: () => ({ in: () => ({ is: async () => ({ data: [], error: null }) }) })
      };
      assert.equal(table, 'order_store_route_metric_claims');
      return { delete: () => ({ eq: async (_field, value) => {
        if (value === token) token = null;
        return { error: null };
      } }) };
    }
  };
}

test('bounded reconciliation retries after failure and honors the initial grace window', async () => {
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

test('batch rotates past failures and unclaimed orders remain pending', async () => {
  const db = database(Array.from({ length: 7 }, (_, index) => order(String(index))));
  const seen = new Set();
  for (let tick = 0; tick < 7; tick += 1) {
    const result = await reconcileStoreRouteMetrics(db, 'key', {
      now: now + tick * 600000,
      ensure: async (_db, orders) => { seen.add(orders[0].id); return []; }
    });
    assert.equal(result.attempted, 2);
    assert.equal(result.pending, 7);
    assert.deepEqual(result.failures, []);
  }
  assert.equal(seen.size, 7);
});

test('one failed order does not prevent the second order from being reconciled', async () => {
  const result = await reconcileStoreRouteMetrics(database([order('one'), order('two')]), 'key', {
    now,
    ensure: async (_db, orders) => {
      if (orders[0].id === 'one') throw new Error('ORS failure');
      return [{ orderId: orders[0].id }];
    }
  });
  assert.equal(result.attempted, 2);
  assert.equal(result.persisted, 1);
  assert.equal(result.pending, 1);
  assert.deepEqual(result.failures, [{ orderId: 'one', error: 'ORS failure' }]);
});

test('real metric helper retries failures and verifies persisted results', async () => {
  const db = realMetricsDatabase([order('one')]);
  let fail = true;
  let calls = 0;
  const fetchImpl = async url => {
    calls += 1;
    if (fail) return new Response(null, { status: 503 });
    if (url.includes('/matrix/')) return Response.json({ distances: [[4300]] });
    return Response.json({ routes: [{ summary: { distance: 3000, duration: 900 } }] });
  };
  const ensure = (db, orders, key) => ensureStoreMetrics(db, orders, key, fetchImpl);
  const first = await reconcileStoreRouteMetrics(db, 'key', { now, ensure });
  assert.equal(first.failures.length, 1);
  fail = false;
  db.dropWrites = true;
  const unsaved = await reconcileStoreRouteMetrics(db, 'key', { now: now + 600000, ensure });
  assert.equal(unsaved.failures.length, 1);
  assert.equal(unsaved.persisted, 0);
  db.dropWrites = false;
  const retry = await reconcileStoreRouteMetrics(db, 'key', { now: now + 1200000, ensure });
  assert.equal(retry.persisted, 1);
  assert.equal(db.rows.size, 1);
  const previousCalls = calls;
  const next = await reconcileStoreRouteMetrics(db, 'key', { now: now + 1800000, ensure });
  assert.equal(next.attempted, 0);
  assert.equal(calls, previousCalls);
});

test('concurrent reconciliation and another calculation share the existing claim', async () => {
  const db = realMetricsDatabase([order('one')]);
  let unblock;
  let started;
  const waiting = new Promise(resolve => { unblock = resolve; });
  const startedFetch = new Promise(resolve => { started = resolve; });
  let calls = 0;
  const fetchImpl = async url => {
    calls += 1;
    if (url.includes('/matrix/')) {
      started();
      await waiting;
      return Response.json({ distances: [[4300]] });
    }
    return Response.json({ routes: [{ summary: { distance: 3000, duration: 900 } }] });
  };
  const ensure = (db, orders, key) => ensureStoreMetrics(db, orders, key, fetchImpl);
  const first = reconcileStoreRouteMetrics(db, 'key', { now, ensure });
  await startedFetch;
  const concurrent = await reconcileStoreRouteMetrics(db, 'key', { now, ensure });
  assert.equal(concurrent.pending, 1);
  assert.equal(concurrent.persisted, 0);
  assert.deepEqual(concurrent.failures, []);
  assert.equal(calls, 1);
  unblock();
  assert.equal((await first).persisted, 1);
  assert.equal(calls, 2);
  assert.equal(db.rows.size, 1);
});

test('database errors propagate and endpoint requires a configured secret and GET', async () => {
  await assert.rejects(reconcileStoreRouteMetrics(database([], [], new Error('db unavailable')), 'key', { now }), /db unavailable/);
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
