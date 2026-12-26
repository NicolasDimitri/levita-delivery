import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { STORE_COORDINATES } from './deliveryAddress.js';
import { handleOrderAdjustment } from './orderAdjustments.js';

const KEYED_BY_ORDER = ['delivery_history', 'order_store_route_metrics', 'order_disputes'];

function matches(row, params) {
  for (const [column, raw] of params) {
    if (['select', 'on_conflict', 'columns'].includes(column)) continue;
    const [op, ...rest] = raw.split('.');
    const value = rest.join('.');
    if (op === 'eq' && String(row[column]) !== value) return false;
    if (op === 'is' && value === 'null' && row[column] != null) return false;
  }
  return true;
}

function database(seed, { concurrentHistory = null } = {}) {
  const tables = { delivery_history: [], order_disputes: [], order_store_route_metrics: [], profiles: [], ...seed };
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    const name = url.pathname.split('/').pop();
    const table = tables[name] ??= [];
    const params = [...url.searchParams.entries()];
    const headers = new Headers(init.headers);
    const single = (headers.get('accept') || '').includes('vnd.pgrst.object');
    const respond = rows => !single ? Response.json(rows)
      : rows.length === 1 ? Response.json(rows[0])
        : Response.json({ code: 'PGRST116', message: 'no rows' }, { status: 406 });
    const method = init.method || 'GET';
    if (method === 'GET') return respond(table.filter(row => matches(row, params)));
    if (method === 'POST') {
      const inserted = [];
      for (const row of [JSON.parse(String(init.body))].flat()) {
        if (name === 'delivery_history' && concurrentHistory) {
          table.push(concurrentHistory);
          concurrentHistory = null;
        }
        const key = KEYED_BY_ORDER.includes(name) ? 'order_id' : 'id';
        if (table.find(item => item[key] === row[key])) continue;
        const saved = { id: `${name}-${table.length + 1}`, ...row };
        table.push(saved);
        inserted.push(saved);
      }
      return respond(inserted);
    }
    if (method === 'PATCH') {
      const rows = table.filter(row => matches(row, params));
      rows.forEach(row => Object.assign(row, JSON.parse(String(init.body))));
      return respond(rows);
    }
    throw new Error(`Requisição inesperada ${method} ${name}`);
  };
  const db = createClient('https://adjust.supabase.co', 'service-role', {
    auth: { persistSession: false }, global: { fetch: fetchImpl }
  });
  return { db, tables };
}

const metrics = {
  order_id: 'order-1',
  origin_longitude: STORE_COORDINATES[0],
  origin_latitude: STORE_COORDINATES[1],
  destination_latitude: -7.23,
  destination_longitude: -35.87,
  matrix_distance_meters: 3000,
  shortest_distance_meters: 3600,
  shortest_duration_seconds: 600
};

function order(overrides = {}) {
  return {
    id: 'order-1', status: 'cancelado', fulfillment_type: 'delivery', driver_id: 'driver-1',
    ifood_dispatched_at: null, latitude: -7.23, longitude: -35.87, ...overrides
  };
}

test('repasse manual credita o entregador escolhido pelo cache e não sobrescreve histórico', async () => {
  const { db, tables } = database({
    orders: [order()],
    order_store_route_metrics: [metrics],
    profiles: [{ id: 'driver-1', role: 'driver', driver_approved: true },
      { id: 'driver-2', role: 'driver', driver_approved: true }, { id: 'admin-1', role: 'admin' }]
  });
  const invalid = await handleOrderAdjustment(db, { action: 'credit_driver', orderId: 'order-1', body: { driverId: 'admin-1' } });
  assert.equal(invalid.status, 400);
  tables.profiles[1].driver_approved = false;
  assert.equal((await handleOrderAdjustment(db, { action: 'credit_driver', orderId: 'order-1', body: { driverId: 'driver-2' } })).status, 400);
  tables.profiles[1].driver_approved = true;

  const credited = await handleOrderAdjustment(db, { action: 'credit_driver', orderId: 'order-1', body: { driverId: 'driver-2' } });
  assert.equal(credited.status, 200);
  assert.equal(credited.body.pending, false);
  assert.equal(tables.delivery_history.length, 1);
  assert.equal(tables.delivery_history[0].driver_id, 'driver-2');
  assert.equal(tables.delivery_history[0].valor_entrega, 7);

  const again = await handleOrderAdjustment(db, { action: 'credit_driver', orderId: 'order-1', body: {} });
  assert.equal(again.status, 409);
  assert.equal(tables.delivery_history[0].driver_id, 'driver-2');
});

test('repasse manual não informa sucesso quando outro crédito vence a disputa', async () => {
  const { db, tables } = database({
    orders: [order()], profiles: [{ id: 'driver-1', role: 'driver', driver_approved: true }]
  }, { concurrentHistory: { id: 'h', order_id: 'order-1', driver_id: 'driver-2', valor_entrega: null } });
  const result = await handleOrderAdjustment(db, { action: 'credit_driver', orderId: 'order-1' });
  assert.equal(result.status, 409);
  assert.equal(tables.delivery_history.length, 1);
  assert.equal(tables.delivery_history[0].driver_id, 'driver-2');
});

test('repasse manual recusa pedidos ativos e sem entrega própria; sem métrica fica pendente', async () => {
  const { db, tables } = database({
    profiles: [{ id: 'driver-1', role: 'driver', driver_approved: true }],
    orders: [
      order({ id: 'active', status: 'em_rota' }),
      order({ id: 'pickup', fulfillment_type: 'pickup' }),
      order({ id: 'order-1', status: 'entregue' })
    ]
  });
  assert.equal((await handleOrderAdjustment(db, { action: 'credit_driver', orderId: 'active' })).status, 409);
  assert.equal((await handleOrderAdjustment(db, { action: 'credit_driver', orderId: 'pickup' })).status, 409);
  const pending = await handleOrderAdjustment(db, { action: 'credit_driver', orderId: 'order-1' });
  assert.equal(pending.status, 200);
  assert.equal(pending.body.pending, true);
  assert.equal(tables.delivery_history[0].valor_entrega, null);
  assert.equal(tables.delivery_history[0].route_error, 'Métricas de rota pendentes');
});

test('contestação é local, só em cancelados, e o ressarcimento exige valor confirmado', async () => {
  const { db, tables } = database({ orders: [order(), order({ id: 'done', status: 'entregue' })] });
  assert.equal((await handleOrderAdjustment(db, { action: 'open_dispute', orderId: 'done', userId: 'admin' })).status, 409);
  const opened = await handleOrderAdjustment(db, { action: 'open_dispute', orderId: 'order-1', userId: 'admin', body: { reason: ' cliente recebeu ' } });
  assert.equal(opened.status, 200);
  assert.deepEqual(tables.order_disputes.map(({ status, reason }) => ({ status, reason })), [{ status: 'open', reason: 'cliente recebeu' }]);
  assert.equal((await handleOrderAdjustment(db, { action: 'open_dispute', orderId: 'order-1', userId: 'admin' })).status, 409);

  const missingAmount = await handleOrderAdjustment(db, { action: 'resolve_dispute', orderId: 'order-1', userId: 'admin', body: { outcome: 'reimbursed', amount: '' } });
  assert.equal(missingAmount.status, 400);
  assert.equal(tables.order_disputes[0].status, 'open');

  const resolved = await handleOrderAdjustment(db, { action: 'resolve_dispute', orderId: 'order-1', userId: 'admin', body: { outcome: 'reimbursed', amount: '18.404' } });
  assert.equal(resolved.status, 200);
  assert.equal(tables.order_disputes[0].status, 'reimbursed');
  assert.equal(tables.order_disputes[0].reimbursed_amount, 18.4);
  assert.equal(tables.delivery_history.length, 0);
  const twice = await handleOrderAdjustment(db, { action: 'resolve_dispute', orderId: 'order-1', userId: 'admin', body: { outcome: 'rejected' } });
  assert.equal(twice.status, 409);
});
