import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const { handleRoutePlanning } = await import('./routePlanningHandler.js');

const orderId = '123e4567-e89b-42d3-a456-426614174000';
const driverId = '123e4567-e89b-42d3-a456-426614174001';

function metricsDatabase(role, orders, initialMetrics = []) {
  let savedMetrics = initialMetrics;
  const db = {
    get savedMetrics() { return savedMetrics; },
    auth: { getUser: async () => ({ data: { user: { id: driverId } } }) },
    from: table => {
      if (table === 'profiles') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { role } }) }) }) };
      }
      if (table === 'orders') {
        return { select: () => ({ in: async () => ({ data: orders, error: null }) }) };
      }
      return {
        select: () => ({
          in: async (_column, ids) => ({
            data: savedMetrics.filter(metric => ids.includes(metric.order_id)),
            error: null
          })
        }),
        upsert: async rows => {
          savedMetrics = [
            ...savedMetrics.filter(metric => !rows.some(row => row.order_id === metric.order_id)),
            ...rows
          ];
          return { error: null };
        }
      };
    }
  };
  return db;
}

function database(role, orders) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: driverId } } }) },
    from: table => ({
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

test('métricas salvas são servidas sem novas requisições ORS', async () => {
  const order = {
    id: orderId,
    status: 'recebido',
    latitude: -7.2,
    longitude: -35.8
  };
  const db = metricsDatabase('admin', [order], [{
    order_id: orderId,
    origin_latitude: -7.224483,
    origin_longitude: -35.868339,
    destination_latitude: -7.2,
    destination_longitude: -35.8,
    matrix_distance_meters: 4300,
    shortest_distance_meters: 4100,
    shortest_duration_seconds: 900
  }]);
  const res = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'get_store_metrics', orderIds: [orderId] }
  }, res, { db, apiKey: '', fetchImpl: async () => assert.fail('não deve consultar o ORS') });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.metrics, [{ orderId, distanceKm: 4.1, durationMinutes: 15 }]);
});

test('leituras repetidas após recarregar a tela não consultam o ORS quando a métrica está ausente', async () => {
  const order = {
    id: orderId,
    status: 'recebido',
    latitude: -7.2,
    longitude: -35.8
  };
  const db = metricsDatabase('admin', [order]);
  let orsCalls = 0;
  for (let reload = 0; reload < 2; reload += 1) {
    const res = response();
    await handleRoutePlanning({
      headers: {},
      body: { action: 'get_store_metrics', orderIds: [orderId] }
    }, res, {
      db,
      apiKey: 'key',
      fetchImpl: async () => {
        orsCalls += 1;
        throw new Error('Uma leitura de tela não deve acessar o ORS');
      }
    });
    assert.equal(res.code, 200);
    assert.deepEqual(res.body.metrics, []);
  }
  assert.equal(orsCalls, 0);
});

test('métricas ausentes permanecem ocultas até serem persistidas no banco', async () => {
  const order = {
    id: orderId,
    status: 'recebido',
    latitude: -7.2,
    longitude: -35.8,
    route_latitude: -7.21,
    route_longitude: -35.81
  };
  const db = metricsDatabase('admin', [order]);
  let orsCalls = 0;
  const res = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'get_store_metrics', orderIds: [orderId] }
  }, res, {
    db,
    apiKey: 'key',
    fetchImpl: async () => {
      orsCalls += 1;
      throw new Error('Uma leitura de tela não deve acessar o ORS');
    }
  });
  assert.equal(res.code, 200);
  assert.equal(orsCalls, 0);
  assert.deepEqual(res.body.metrics, []);
  assert.deepEqual(db.savedMetrics, []);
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
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, body });
    return url.includes('/matrix/')
      ? { ok: true, json: async () => ({ distances: [[1300]] }) }
      : { ok: true, json: async () => ({ routes: [{ summary: { distance: 1250, duration: 600 } }] }) };
  };
  await handleRoutePlanning({ headers: {}, body: { action: 'recalculate_route_distances', orderIds: [orderId] } }, res,
    { db, apiKey: 'key', fetchImpl });
  assert.equal(res.code, 200);
  assert.equal(orderQuery, 2);
  assert.deepEqual(calls[0].body.locations[0], [-35.9, -7.3]);
  assert.deepEqual(calls[0].body.locations[1], [-35.81, -7.21]);
  assert.deepEqual(res.body.metrics, [{ orderId, distanceKm: 1.25, durationMinutes: 10 }]);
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
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, body });
    return url.includes('/matrix/')
      ? { ok: true, json: async () => ({ distances: [[1100]] }) }
      : { ok: true, json: async () => ({ routes: [{ summary: { distance: 1000, duration: 480 } }] }) };
  };
  await handleRoutePlanning({ headers: {}, body: { action: 'recalculate_route_distances', orderIds: [orderId] } }, res,
    { db, apiKey: 'key', fetchImpl });
  assert.equal(res.code, 200);
  assert.deepEqual(calls[0].body.locations[0], [-35.868339, -7.224483]);
  assert.deepEqual(res.body.metrics, [{ orderId, distanceKm: 1, durationMinutes: 8 }]);
});
