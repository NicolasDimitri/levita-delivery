import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const { handleRoutePlanning } = await import('./routePlanningHandler.js');

const orderId = '123e4567-e89b-42d3-a456-426614174000';
const driverId = '123e4567-e89b-42d3-a456-426614174001';

function database(role, orders) {
  const cache = new Map();
  return {
    auth: { getUser: async () => ({ data: { user: { id: driverId } } }) },
    cache,
    from: table => table === 'order_store_route_metrics' ? {
      select: () => ({ in: async (_field, ids) => ({ data: ids.map(id => cache.get(id)).filter(Boolean) }) }),
      upsert: async rows => {
        rows.forEach(row => cache.set(row.order_id, row));
        return { error: null };
      }
    } : ({
      select: () => table === 'profiles'
        ? { eq: () => ({ single: async () => ({ data: { role } }) }) }
        : { in: async () => ({ data: orders }) }
    })
  };
}

function response() {
  return {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test('entregador não pode calcular pedidos de outro entregador nem usar ação removida de geocodificação', async () => {
  const res = response();
  const db = database('driver', [{ id: orderId, status: 'em_rota', driver_id: 'outro' }]);
  await handleRoutePlanning({ headers: {}, body: { action: 'suggest_delivery_order', orderIds: [orderId] } }, res,
    { db, apiKey: 'key' });
  assert.equal(res.code, 409);
  const geo = response();
  await handleRoutePlanning({ headers: {}, body: { action: 'geocode_address', address: 'Rua A' } }, geo,
    { db, apiKey: 'key' });
  assert.equal(geo.code, 400);
});

test('agrupamento rejeita pedidos que deixaram de estar disponíveis', async () => {
  const res = response();
  const db = database('admin', [{ id: orderId, status: 'pronto', driver_id: driverId }]);
  await handleRoutePlanning({ headers: {}, body: { action: 'suggest_delivery_groups', orderIds: [orderId] } }, res,
    { db, apiKey: 'key' });
  assert.equal(res.code, 409);
});

test('métricas da loja retornam distância e tempo da mesma rota shortest', async () => {
  const res = response();
  const db = database('driver', [{
    id: orderId, status: 'em_rota', driver_id: driverId,
    latitude: -7.2, longitude: -35.8
  }]);
  const fetchImpl = async (url, options) => {
    if (url.includes('/matrix/')) {
      return { ok: true, json: async () => ({ distances: [[4300]] }) };
    }
    assert.equal(JSON.parse(options.body).preference, 'shortest');
    return { ok: true, json: async () => ({ routes: [{ summary: { distance: 3000.1, duration: 900 } }] }) };
  };
  await handleRoutePlanning({ headers: {}, body: { action: 'get_store_metrics', orderIds: [orderId] } }, res,
    { db, apiKey: 'key', fetchImpl });
  assert.equal(res.code, 200);
  assert.equal(res.body.metrics[0].orderId, orderId);
  assert.ok(Math.abs(res.body.metrics[0].distanceKm - 3.0001) < 1e-10);
  assert.equal(res.body.metrics[0].durationMinutes, 15);
  assert.equal(db.cache.get(orderId).matrix_distance_meters, 4300);
  assert.equal(db.cache.get(orderId).shortest_distance_meters, 3000.1);
});

test('reutiliza métricas após recarregar e recalcula apenas destinos ou origem alterados', async () => {
  const secondId = '123e4567-e89b-42d3-a456-426614174002';
  const orders = [
    { id: orderId, status: 'pronto', latitude: -7.2, longitude: -35.8 },
    { id: secondId, status: 'pronto', latitude: -7.3, longitude: -35.9 }
  ];
  const db = database('admin', orders);
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, body });
    if (url.includes('/matrix/')) {
      return { ok: true, json: async () => ({ distances: [body.destinations.map(() => 4300)] }) };
    }
    return { ok: true, json: async () => ({ routes: [{ summary: { distance: 3000, duration: 900 } }] }) };
  };
  const request = async (apiKey = 'key') => {
    const res = response();
    await handleRoutePlanning({ headers: {}, body: { action: 'get_store_metrics', orderIds: [orderId, secondId] } },
      res, { db, apiKey, fetchImpl });
    assert.equal(res.code, 200);
    return res.body.metrics;
  };
  const first = await request();
  assert.equal(calls.length, 3);
  assert.deepEqual(await request(''), first);
  assert.equal(calls.length, 3);
  orders[0].route_latitude = -7.21;
  orders[0].route_longitude = -35.81;
  await request();
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[3].body.locations[1], [-35.81, -7.21]);
  assert.equal(calls[3].body.locations.length, 2);
  orders[0].latitude = -7.25;
  await request();
  assert.equal(calls.length, 5);
  db.cache.get(secondId).origin_longitude = -35;
  await request();
  assert.equal(calls.length, 7);
  assert.deepEqual(calls[5].body.locations[1], [-35.9, -7.3]);
});

test('entregador recebe ordem somente para os próprios pedidos em rota', async () => {
  const res = response();
  const db = database('driver', [{
    id: orderId, status: 'em_rota', driver_id: driverId,
    latitude: -7.2, longitude: -35.8
  }]);
  const fetchImpl = async () => ({ ok: true, json: async () => ({ routes: [{ summary: { distance: 500 } }] }) });
  await handleRoutePlanning({ headers: {}, body: { action: 'suggest_delivery_order', orderIds: [orderId] } }, res,
    { db, apiKey: 'key', fetchImpl });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.groups, [{ orderIds: [orderId], distance: 500 }]);
});

test('recalculo exige pedidos em rota pertencentes ao entregador e usa uma origem recente', async () => {
  const res = response();
  const activeOrders = [{
    id: orderId,
    status: 'em_rota',
    driver_id: driverId,
    latitude: -7.2,
    longitude: -35.8,
    route_latitude: -7.21,
    route_longitude: -35.81
  }];
  const previous = { latitude: -7.3, longitude: -35.9 };
  let orderQuery = 0;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: driverId } } }) },
    from: table => {
      if (table === 'profiles') return { select: () => ({ eq: () => ({ single: async () => ({ data: { role: 'driver' } }) }) }) };
      assert.equal(table, 'orders', 'recálculo manual não deve alterar o cache da loja');
      orderQuery += 1;
      return {
        select() { return this; },
        in: async () => ({ data: activeOrders }),
        eq() { return this; },
        not() { return this; },
        order() { return this; },
        limit: async () => ({ data: [previous], error: null })
      };
    }
  };
  let matrixBody;
  const fetchImpl = async (url, options) => {
    if (url.includes('/matrix/')) {
      matrixBody = JSON.parse(options.body);
      return { ok: true, json: async () => ({ distances: [[1250]] }) };
    }
    JSON.parse(options.body);
    return { ok: true, json: async () => ({ routes: [{ summary: { distance: 1200, duration: 600 } }] }) };
  };
  await handleRoutePlanning({ headers: {}, body: { action: 'recalculate_route_distances', orderIds: [orderId] } }, res,
    { db, apiKey: 'key', fetchImpl });
  assert.equal(res.code, 200);
  assert.equal(orderQuery, 2);
  assert.deepEqual(matrixBody.locations[0], [-35.9, -7.3]);
  assert.deepEqual(matrixBody.locations[1], [-35.81, -7.21]);
  assert.deepEqual(res.body.distances, [{ orderId, distanceKm: 1.2 }]);
  assert.deepEqual(res.body.metrics, [{ orderId, distanceKm: 1.2, durationMinutes: 10 }]);
});

test('recalculo usa a loja quando o entregador ainda não concluiu nenhuma entrega', async () => {
  const res = response();
  const activeOrders = [{
    id: orderId,
    status: 'em_rota',
    driver_id: driverId,
    latitude: -7.2,
    longitude: -35.8
  }];
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: driverId } } }) },
    from: table => {
      if (table === 'profiles') return { select: () => ({ eq: () => ({ single: async () => ({ data: { role: 'driver' } }) }) }) };
      return {
        select() { return this; },
        in: async () => ({ data: activeOrders }),
        eq() { return this; },
        not() { return this; },
        order() { return this; },
        limit: async () => ({ data: [], error: null })
      };
    }
  };
  let matrixBody;
  const fetchImpl = async (url, options) => {
    if (url.includes('/matrix/')) {
      matrixBody = JSON.parse(options.body);
      return { ok: true, json: async () => ({ distances: [[1000]] }) };
    }
    JSON.parse(options.body);
    return { ok: true, json: async () => ({ routes: [{ summary: { distance: 900, duration: 600 } }] }) };
  };
  await handleRoutePlanning({ headers: {}, body: { action: 'recalculate_route_distances', orderIds: [orderId] } }, res,
    { db, apiKey: 'key', fetchImpl });
  assert.equal(res.code, 200);
  assert.deepEqual(matrixBody.locations[0], [-35.868339, -7.224483]);
});
