import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { adaptWebhookRequest } from '../supabase/functions/ifood-webhook/adapter.js';
import { STORE_COORDINATES } from './deliveryAddress.js';

const SECRET = 'webhook-fulfillment-secret';
const HOST = 'webhook-fulfillment.supabase.co';
Object.assign(process.env, {
  VITE_SUPABASE_URL: `https://${HOST}`,
  SUPABASE_SERVICE_ROLE_KEY: 'service-role',
  IFOOD_CLIENT_ID: 'client',
  IFOOD_CLIENT_SECRET: SECRET,
  ORS_API_KEY: 'ors-key'
});

function matches(row, params) {
  for (const [column, raw] of params) {
    if (['select', 'on_conflict', 'order', 'limit', 'columns'].includes(column)) continue;
    const [op, ...rest] = raw.split('.');
    const value = rest.join('.');
    const current = row[column];
    if (op === 'eq' && String(current) !== value) return false;
    if (op === 'neq' && String(current) === value) return false;
    if (op === 'is' && value === 'null' && current != null) return false;
    if (op === 'in' && !value.slice(1, -1).split(',').includes(String(current))) return false;
  }
  return true;
}

function createBackend({ orders = [], ifoodOrders = {} }) {
  const tables = { orders, delivery_history: [], order_store_route_metrics: [], webhook_events: [], order_items: [] };
  const calls = { ors: 0, ifoodDetails: 0 };
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init.method || 'GET';
    if (url.hostname === 'merchant-api.ifood.com.br') {
      if (url.pathname.endsWith('/oauth/token')) return Response.json({ accessToken: 't', expiresIn: 3600 });
      const id = url.pathname.split('/').pop();
      calls.ifoodDetails += 1;
      return ifoodOrders[id] ? Response.json(ifoodOrders[id]) : new Response('', { status: 404 });
    }
    if (url.hostname === 'api.heigit.org') {
      calls.ors += 1;
      return Response.json(url.pathname.includes('/matrix/')
        ? { distances: [[1500]] }
        : { routes: [{ summary: { distance: 1400, duration: 300 } }] });
    }
    assert.equal(url.hostname, HOST);
    const name = url.pathname.split('/').pop();
    if (url.pathname.includes('/rpc/')) {
      if (name === 'claim_order_store_route_metrics') {
        return Response.json(JSON.parse(String(init.body)).p_order_ids.map(order_id => ({ order_id })));
      }
      if (name === 'record_dispatched_driver_earning') {
        const order = orders.find(item => item.id === JSON.parse(String(init.body)).p_order_id);
        if (!order) return Response.json('not_found');
        if (!['entregue', 'cancelado'].includes(order.status) || order.fulfillment_type !== 'delivery' ||
            !order.driver_id || !order.ifood_dispatched_at) return Response.json('skipped');
        if (order.delivery_verification_token) return Response.json('uncertain');
        const existing = tables.delivery_history.find(item => item.order_id === order.id);
        if (existing && existing.driver_id !== order.driver_id) return Response.json('driver_changed');
        if (!existing) tables.delivery_history.push({ id: `history-${tables.delivery_history.length + 1}`,
          order_id: order.id, driver_id: order.driver_id, valor_entrega: null });
        return Response.json('recorded');
      }
      throw new Error(`RPC inesperada ${name}`);
    }
    if (name === 'ifood_webhook_attempts' || name === 'order_store_route_metric_claims') return new Response(null, { status: 201 });
    const table = tables[name] ??= [];
    const params = [...url.searchParams.entries()];
    const headers = new Headers(init.headers);
    const wantsObject = (headers.get('accept') || '').includes('vnd.pgrst.object');
    const respond = rows => {
      if (!wantsObject) return Response.json(rows);
      if (rows.length === 1) return Response.json(rows[0]);
      return Response.json({ code: 'PGRST116', details: 'The result contains 0 rows', message: 'no rows' }, { status: 406 });
    };
    if (method === 'GET') return respond(table.filter(row => matches(row, params)));
    if (method === 'POST') {
      const body = JSON.parse(String(init.body));
      const inserted = [];
      for (const row of Array.isArray(body) ? body : [body]) {
        const key = name === 'delivery_history' || name === 'order_store_route_metrics' ? 'order_id' : 'id';
        const existing = row[key] && table.find(item => item[key] === row[key]);
        if (existing) {
          if (!(headers.get('prefer') || '').includes('ignore-duplicates')) Object.assign(existing, row);
          continue;
        }
        const saved = { id: row.id || `${name}-${table.length + 1}`, ...row };
        if (name === 'delivery_history') saved.id = `history-${table.length + 1}`;
        table.push(saved);
        inserted.push(saved);
      }
      return respond(inserted);
    }
    if (method === 'PATCH') {
      const values = JSON.parse(String(init.body));
      const rows = table.filter(row => matches(row, params));
      rows.forEach(row => Object.assign(row, values));
      return respond(rows);
    }
    throw new Error(`Requisição inesperada ${method} ${url.pathname}`);
  };
  return { tables, calls, fetchImpl };
}

function metricsRow(orderId) {
  return {
    order_id: orderId,
    origin_longitude: STORE_COORDINATES[0],
    origin_latitude: STORE_COORDINATES[1],
    destination_latitude: -7.23,
    destination_longitude: -35.87,
    matrix_distance_meters: 3000,
    shortest_distance_meters: 3600,
    shortest_duration_seconds: 600
  };
}

function baseOrder(overrides = {}) {
  return {
    id: 'order-1',
    ifood_order_id: 'ifood-1',
    status: 'em_rota',
    fulfillment_type: 'delivery',
    driver_id: 'driver-new',
    ifood_dispatched_at: '2026-12-20T10:00:00Z',
    latitude: -7.23,
    longitude: -35.87,
    subtotal: { total: { orderAmount: 30 } },
    ...overrides
  };
}

async function send(backend, event) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = backend.fetchImpl;
  try {
    const { default: handler } = await import('../api/ifood/webhook.js');
    const body = JSON.stringify(event);
    const signature = createHmac('sha256', SECRET).update(body).digest('hex');
    const response = await adaptWebhookRequest(new Request('https://example.test/webhook', {
      method: 'POST', headers: { 'x-ifood-signature': signature }, body
    }), handler);
    return response.status;
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('cancelamento após despacho credita o entregador atual pela métrica salva, sem ORS', async () => {
  const backend = createBackend({ orders: [baseOrder()] });
  backend.tables.order_store_route_metrics.push(metricsRow('order-1'));
  assert.equal(await send(backend, { id: 'evt-can-1', code: 'CAN', orderId: 'ifood-1' }), 202);
  assert.equal(backend.tables.orders[0].status, 'cancelado');
  assert.equal(backend.tables.delivery_history.length, 1);
  assert.equal(backend.tables.delivery_history[0].driver_id, 'driver-new');
  assert.equal(backend.tables.delivery_history[0].valor_entrega, 7);
  assert.equal(backend.calls.ors, 0);
});

test('conclusão sem despacho ou de retirada não credita por atribuição', async () => {
  for (const order of [
    baseOrder({ ifood_dispatched_at: null }),
    baseOrder({ fulfillment_type: 'pickup' })
  ]) {
    const backend = createBackend({ orders: [order] });
    backend.tables.order_store_route_metrics.push(metricsRow('order-1'));
    assert.equal(await send(backend, { id: `evt-con-${order.fulfillment_type}-${order.ifood_dispatched_at}`, code: 'CON', orderId: 'ifood-1' }), 202);
    assert.equal(backend.tables.orders[0].status, 'entregue');
    assert.equal(backend.tables.delivery_history.length, 0);
  }
});

test('conclusão sem métrica deixa o repasse pendente e não consulta o ORS', async () => {
  const backend = createBackend({ orders: [baseOrder()] });
  assert.equal(await send(backend, { id: 'evt-con-pending', code: 'CON', orderId: 'ifood-1' }), 202);
  assert.equal(backend.tables.delivery_history[0].valor_entrega, null);
  assert.ok(backend.tables.delivery_history[0].route_error);
  assert.equal(backend.calls.ors, 0);
});

test('eventos fora de ordem não regridem e DSP atrasado registra prova de saída', async () => {
  const delivered = createBackend({ orders: [baseOrder({ status: 'entregue' })] });
  assert.equal(await send(delivered, { id: 'evt-rtp-late', code: 'RTP', orderId: 'ifood-1' }), 202);
  assert.equal(await send(delivered, { id: 'evt-can-late', code: 'CAN', orderId: 'ifood-1' }), 202);
  assert.equal(delivered.tables.orders[0].status, 'entregue');

  const early = createBackend({ orders: [baseOrder({ status: 'recebido', ifood_dispatched_at: null, driver_id: null })] });
  assert.equal(await send(early, { id: 'evt-dsp-early', code: 'DSP', orderId: 'ifood-1' }), 202);
  assert.equal(early.tables.orders[0].status, 'em_rota');
  assert.ok(early.tables.orders[0].ifood_dispatched_at);

  const cancelled = createBackend({ orders: [baseOrder({ status: 'cancelado', ifood_dispatched_at: null })] });
  cancelled.tables.order_store_route_metrics.push(metricsRow('order-1'));
  assert.equal(await send(cancelled, { id: 'evt-dsp-late', code: 'DSP', orderId: 'ifood-1' }), 202);
  assert.equal(cancelled.tables.orders[0].status, 'cancelado');
  assert.ok(cancelled.tables.orders[0].ifood_dispatched_at);
  assert.equal(cancelled.tables.delivery_history[0].driver_id, 'driver-new');
});

test('evento de pedido desconhecido importa o pedido e classifica retirada sem ORS', async () => {
  const backend = createBackend({
    ifoodOrders: {
      'ifood-9': {
        id: 'ifood-9', displayId: '9', orderType: 'TAKEOUT', merchant: { id: 'm' },
        customer: {}, total: { orderAmount: 20 }, items: []
      }
    }
  });
  assert.equal(await send(backend, { id: 'evt-cfm-first', code: 'CFM', orderId: 'ifood-9' }), 202);
  assert.equal(backend.tables.orders.length, 1);
  assert.equal(backend.tables.orders[0].fulfillment_type, 'pickup');
  assert.equal(backend.tables.orders[0].status, 'em_preparo');
  assert.equal(backend.calls.ors, 0);
});

test('PLC de pedido antigo sincroniza tipo antes de tentar calcular rotas', async () => {
  const backend = createBackend({
    orders: [baseOrder({ status: 'recebido', subtotal: {} })],
    ifoodOrders: { 'ifood-1': { id: 'ifood-1', orderType: 'TAKEOUT', total: { orderAmount: 20 } } }
  });
  assert.equal(await send(backend, { id: 'evt-placed-old', code: 'PLC', orderId: 'ifood-1' }), 202);
  assert.equal(backend.tables.orders[0].fulfillment_type, 'pickup');
  assert.equal(backend.calls.ors, 0);
});
