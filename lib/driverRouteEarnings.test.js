import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePendingEarnings,
  earningsForDistance,
  ensureMetricsAndFillEarnings,
  fillPendingEarningsFromCache,
  MISSING_ROUTE_METRICS_ERROR,
  recordDriverEarnings
} from './driverRouteEarnings.js';
import { STORE_COORDINATES } from './deliveryAddress.js';
import { classifyFulfillment, isEligibleForDriverCredit } from './orderFulfillment.js';

const cachedRoute = {
  order_id: 'order-1',
  origin_latitude: STORE_COORDINATES[1],
  origin_longitude: STORE_COORDINATES[0],
  destination_latitude: -7.23,
  destination_longitude: -35.87,
  matrix_distance_meters: 3600,
  shortest_distance_meters: 3500.1,
  shortest_duration_seconds: 900
};

function deliveredOrder(overrides = {}) {
  return {
    id: 'order-1',
    status: 'entregue',
    driver_id: 'driver-1',
    fulfillment_type: 'delivery',
    ifood_dispatched_at: '2026-12-20T10:00:00Z',
    latitude: -7.23,
    longitude: -35.87,
    ...overrides
  };
}

function fakeDb({ order = deliveredOrder(), history = null, route = null, routeError = null } = {}) {
  const state = { order, history, route, upserts: 0 };
  return {
    state,
    async rpc(name, args) {
      assert.equal(name, 'record_dispatched_driver_earning');
      assert.equal(args.p_order_id, state.order.id);
      if (!['entregue', 'cancelado'].includes(order.status) || !isEligibleForDriverCredit(order)) return { data: 'skipped' };
      if (order.delivery_verification_token) return { data: 'uncertain' };
      if (state.history && state.history.driver_id !== order.driver_id) return { data: 'driver_changed' };
      state.upserts += 1;
      if (!state.history) state.history = { id: 'history-1', order_id: order.id, driver_id: order.driver_id, valor_entrega: null };
      return { data: 'recorded' };
    },
    from(table) {
      const filters = [];
      const query = {
        select() { return query; },
        eq(field, value) { filters.push([field, value]); return query; },
        in() { return query; },
        async upsert(data) {
          state.upserts += 1;
          if (!state.history) state.history = { ...data, id: 'history-1' };
          return { error: null };
        },
        update(values) { query.values = values; return query; },
        async is() {
          if (table === 'delivery_history' && query.values) {
            if (filters.every(([field, value]) => state.history[field] === value || field === 'id') &&
                state.history.valor_entrega === null) {
              Object.assign(state.history, query.values);
            }
            return { error: null };
          }
          return { data: state.history && state.history.valor_entrega === null ? [state.history] : [], error: null };
        },
        async maybeSingle() {
          if (table === 'orders') return { data: state.order, error: null };
          if (table === 'order_store_route_metrics') return { data: state.route, error: routeError };
          return { data: state.history, error: null };
        }
      };
      return query;
    }
  };
}

test('usa a distância exata nos limites de cada faixa', () => {
  for (const [meters, amount] of [[0, 5], [2500, 5], [2500.1, 6], [3500, 6], [3500.1, 7], [4500, 7], [4500.1, 8], [8845, 8]]) {
    assert.equal(earningsForDistance(meters), amount);
  }
  for (const invalid of [-1, NaN, Infinity, null, '2500']) {
    assert.throws(() => earningsForDistance(invalid));
  }
});

test('classifica retirada, logística do iFood e entrega própria pelo snapshot', () => {
  assert.equal(classifyFulfillment({ orderType: 'TAKEOUT' }), 'pickup');
  assert.equal(classifyFulfillment({ orderType: 'DINE_IN' }), 'pickup');
  assert.equal(classifyFulfillment({ orderType: 'DELIVERY', delivery: { deliveredBy: 'MERCHANT' } }), 'delivery');
  assert.equal(classifyFulfillment({ orderType: 'DELIVERY', delivery: { deliveredBy: 'IFOOD' } }), 'external');
  assert.equal(classifyFulfillment({ orderType: 'DELIVERY' }), 'delivery');
  assert.equal(classifyFulfillment({}), 'delivery');
  assert.equal(classifyFulfillment(null), 'delivery');
});

test('atribuição sem despacho, retirada e logística externa não geram crédito', () => {
  assert.equal(isEligibleForDriverCredit(deliveredOrder()), true);
  assert.equal(isEligibleForDriverCredit(deliveredOrder({ ifood_dispatched_at: null })), false);
  assert.equal(isEligibleForDriverCredit(deliveredOrder({ fulfillment_type: 'pickup' })), false);
  assert.equal(isEligibleForDriverCredit(deliveredOrder({ fulfillment_type: 'external' })), false);
  assert.equal(isEligibleForDriverCredit(deliveredOrder({ driver_id: null })), false);
});

test('credita pela métrica shortest salva sem chamar rota', async () => {
  const db = fakeDb({ route: cachedRoute });
  const result = await recordDriverEarnings(db, { id: 'order-1' });
  assert.deepEqual(result, { pending: false });
  assert.equal(db.state.history.valor_entrega, 7);
  assert.equal(db.state.history.route_distance_meters, 3500.1);
  assert.equal(db.state.history.driver_id, 'driver-1');
});

test('relê o pedido e credita o entregador atual, não o do evento', async () => {
  const db = fakeDb({ order: deliveredOrder({ driver_id: 'driver-new' }), route: cachedRoute });
  await recordDriverEarnings(db, { id: 'order-1', driver_id: 'driver-old' });
  assert.equal(db.state.history.driver_id, 'driver-new');
});

test('cancelado depois do despacho credita quem saiu; sem despacho não credita', async () => {
  const dispatched = fakeDb({ order: deliveredOrder({ status: 'cancelado' }), route: cachedRoute });
  await recordDriverEarnings(dispatched, { id: 'order-1' });
  assert.equal(dispatched.state.history.valor_entrega, 7);

  const notDispatched = fakeDb({ order: deliveredOrder({ status: 'cancelado', ifood_dispatched_at: null }), route: cachedRoute });
  assert.deepEqual(await recordDriverEarnings(notDispatched, { id: 'order-1' }), { skipped: true });
  assert.equal(notDispatched.state.upserts, 0);
});

test('retirada e pedido em andamento não criam histórico', async () => {
  for (const order of [deliveredOrder({ fulfillment_type: 'pickup' }), deliveredOrder({ status: 'em_rota' })]) {
    const db = fakeDb({ order, route: cachedRoute });
    assert.deepEqual(await recordDriverEarnings(db, { id: 'order-1' }), { skipped: true });
    assert.equal(db.state.upserts, 0);
  }
});

test('confirmação incerta impede criar crédito automático', async () => {
  const db = fakeDb({ order: deliveredOrder({ delivery_verification_token: 'pending' }) });
  assert.equal((await recordDriverEarnings(db, { id: 'order-1' })).pending, true);
  assert.equal(db.state.history, null);
});

test('sem métrica salva o repasse fica pendente sem nova consulta de rota', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => assert.fail('a conclusão não pode consultar o ORS');
  try {
    const db = fakeDb();
    const result = await recordDriverEarnings(db, { id: 'order-1' });
    assert.equal(result.pending, true);
    assert.equal(db.state.history.valor_entrega, null);
    assert.equal(db.state.history.route_error, MISSING_ROUTE_METRICS_ERROR);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('crédito repetido não sobrescreve valor já registrado', async () => {
  const db = fakeDb({
    route: cachedRoute,
    history: { id: 'old', order_id: 'order-1', driver_id: 'driver-1', valor_entrega: 5 }
  });
  await recordDriverEarnings(db, { id: 'order-1' });
  assert.equal(db.state.history.valor_entrega, 5);
});

test('falha transitória ao ler métricas mantém o repasse pendente', async () => {
  const db = fakeDb({ routeError: new Error('database unavailable') });
  const result = await recordDriverEarnings(db, { id: 'order-1' });
  assert.equal(result.pending, true);
  assert.equal(db.state.history.route_error, 'database unavailable');
});

test('não calcula histórico pertencente a outro entregador', async () => {
  const db = fakeDb({
    route: cachedRoute,
    history: { id: 'existing', order_id: 'order-1', driver_id: 'other', valor_entrega: null }
  });
  await assert.rejects(recordDriverEarnings(db, { id: 'order-1' }), /outro entregador/);
  assert.equal(db.state.history.valor_entrega, null);
  await assert.rejects(calculatePendingEarnings(db, deliveredOrder()), /outro entregador/);
});

test('métrica salva depois completa repasse pendente pelo cache', async () => {
  const db = fakeDb({ history: { id: 'h', order_id: 'order-1', driver_id: 'driver-1', valor_entrega: null } });
  db.state.route = cachedRoute;
  const result = await fillPendingEarningsFromCache(db, ['order-1']);
  assert.deepEqual(result, { filled: 1, pending: 0 });
  assert.equal(db.state.history.valor_entrega, 7);
});

test('recuperação usa entregador do histórico manual, mesmo após reatribuição', async () => {
  const db = fakeDb({
    order: deliveredOrder({ driver_id: 'driver-new' }),
    history: { id: 'h', order_id: 'order-1', driver_id: 'driver-old', valor_entrega: null },
    route: cachedRoute
  });
  assert.deepEqual(await fillPendingEarningsFromCache(db, ['order-1']), { filled: 1, pending: 0 });
  assert.equal(db.state.history.driver_id, 'driver-old');
  assert.equal(db.state.history.valor_entrega, 7);
});

test('métricas só são pedidas para entrega própria', async () => {
  const seen = [];
  await ensureMetricsAndFillEarnings(fakeDb(), [
    { id: 'pickup', fulfillment_type: 'pickup' },
    { id: 'external', fulfillment_type: 'external' },
    { id: 'delivery', fulfillment_type: 'delivery' },
    { id: 'legacy' }
  ], 'key', {
    ensure: async (_db, orders) => { seen.push(...orders.map(order => order.id)); return []; }
  });
  assert.deepEqual(seen, ['delivery', 'legacy']);
});
