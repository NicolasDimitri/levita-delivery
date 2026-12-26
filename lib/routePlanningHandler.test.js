import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const { handleRoutePlanning } = await import('./routePlanningHandler.js');
const { ROUTE_METRICS_INITIAL_GRACE_MS, isRouteMetricsBackfillEligible } = await import('./routeMetrics.js');

const orderId = '123e4567-e89b-42d3-a456-426614174000';
const driverId = '123e4567-e89b-42d3-a456-426614174001';

function database(role, orders, approved = true) {
  const cache = new Map();
  return {
    auth: { getUser: async () => ({ data: { user: { id: driverId } } }) },
    cache,
    rpc: async (_name, args) => ({ data: args.p_order_ids.map(id => ({ order_id: id })), error: null }),
    from: table => table === 'order_store_route_metrics' ? {
      select: () => ({ in: async (_field, ids) => ({ data: ids.map(id => cache.get(id)).filter(Boolean) }) }),
      upsert: async rows => {
        rows.forEach(row => cache.set(row.order_id, row));
        return { error: null };
      }
    } : table === 'order_store_route_metric_claims' ? {
      delete: () => ({ eq: async () => ({ error: null }) })
    } : ({
      select: () => table === 'profiles'
        ? { eq: () => ({ single: async () => ({ data: { role, driver_approved: approved } }) }) }
        : { in: async () => ({
          data: orders.map(order => ({
            fulfillment_type: 'delivery',
            created_at: new Date(Date.now() - ROUTE_METRICS_INITIAL_GRACE_MS - 1).toISOString(),
            ...order
          }))
        }) }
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

test('métricas exigem aprovação e entrega própria; rota antiga não aceita saque', async () => {
  const handler = (await import('../api/driver/request-withdrawal.js')).default;
  const invalid = response();
  await handler({ method: 'POST', body: {} }, invalid);
  assert.equal(invalid.code, 400);
  for (const [approved, fulfillment_type, status] of [[false, 'delivery', 403], [true, 'pickup', 409], [true, 'external', 409]]) {
    const res = response();
    const db = database('driver', [{ id: orderId, status: 'pronto', fulfillment_type }], approved);
    await handleRoutePlanning({ headers: {}, body: { action: 'get_store_metrics', orderIds: [orderId] } }, res, { db });
    assert.equal(res.code, status);
  }
});

test('agrupamento rejeita pedidos que deixaram de estar disponíveis', async () => {
  const res = response();
  const db = database('admin', [{ id: orderId, status: 'pronto', driver_id: driverId }]);
  await handleRoutePlanning({ headers: {}, body: { action: 'suggest_delivery_groups', orderIds: [orderId] } }, res,
    { db, apiKey: 'key' });
  assert.equal(res.code, 409);
});

test('backfill de métricas é restrito a administradores', async () => {
  const res = response();
  const db = database('driver', [{ id: orderId, status: 'pronto', driver_id: null }]);
  let orsCalls = 0;
  await handleRoutePlanning({ headers: {}, body: { action: 'calculate_store_metrics', orderIds: [orderId] } }, res,
    { db, apiKey: 'key', fetchImpl: async () => { orsCalls++; } });
  assert.equal(res.code, 403);
  assert.equal(orsCalls, 0);
});

test('backfill manual bloqueia pedidos novos durante 60 segundos e libera pedidos antigos', async () => {
  const recentOrder = {
    id: orderId, status: 'pronto', latitude: -7.2, longitude: -35.8,
    created_at: new Date(Date.now() - ROUTE_METRICS_INITIAL_GRACE_MS + 5000).toISOString()
  };
  const db = database('admin', [recentOrder]);
  const recentResponse = response();
  let orsCalls = 0;
  const fetchImpl = async () => { orsCalls++; throw new Error('O cálculo não deve iniciar antes do fim da janela'); };

  await handleRoutePlanning({
    headers: {},
    body: { action: 'calculate_store_metrics', orderIds: [orderId] }
  }, recentResponse, { db, apiKey: 'key', fetchImpl });
  assert.equal(recentResponse.code, 409);
  assert.match(recentResponse.body.error, /60 segundos/);
  assert.equal(orsCalls, 0);

  recentOrder.created_at = new Date(Date.now() - ROUTE_METRICS_INITIAL_GRACE_MS - 1).toISOString();
  assert.equal(isRouteMetricsBackfillEligible(recentOrder), true);
});

test('consulta de métricas só lê o cache e não chama o ORS', async () => {
  const res = response();
  const db = database('driver', [{
    id: orderId, status: 'em_rota', driver_id: driverId,
    latitude: -7.2, longitude: -35.8
  }]);
  let orsCalls = 0;
  const fetchImpl = async () => { orsCalls++; throw new Error('Uma leitura não deve chamar o ORS'); };

  await handleRoutePlanning({ headers: {}, body: { action: 'get_store_metrics', orderIds: [orderId] } }, res,
    { db, fetchImpl });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.metrics, []);
  await handleRoutePlanning({ headers: {}, body: { action: 'get_store_metrics', orderIds: [orderId] } }, res,
    { db, fetchImpl });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.metrics, []);
  assert.equal(orsCalls, 0);
});

test('administrador pode ler métricas persistidas de pedidos finalizados sem chamar o ORS', async () => {
  const canceledOrderId = '123e4567-e89b-42d3-a456-426614174002';
  const orders = [
    { id: orderId, status: 'entregue', latitude: -7.2, longitude: -35.8 },
    { id: canceledOrderId, status: 'cancelado', latitude: -7.3, longitude: -35.9 }
  ];
  const db = database('admin', orders);
  db.cache.set(orderId, {
    order_id: orderId,
    origin_latitude: -7.224483,
    origin_longitude: -35.868339,
    destination_latitude: -7.2,
    destination_longitude: -35.8,
    matrix_distance_meters: 4300,
    shortest_distance_meters: 3000,
    shortest_duration_seconds: 900
  });
  db.cache.set(canceledOrderId, {
    order_id: canceledOrderId,
    origin_latitude: -7.224483,
    origin_longitude: -35.868339,
    destination_latitude: -7.3,
    destination_longitude: -35.9,
    matrix_distance_meters: 5200,
    shortest_distance_meters: 4800,
    shortest_duration_seconds: 1200
  });
  let orsCalls = 0;
  const res = response();

  await handleRoutePlanning({
    headers: {},
    body: { action: 'get_store_metrics', orderIds: [orderId, canceledOrderId] }
  }, res, { db, fetchImpl: async () => { orsCalls++; throw new Error('Uma leitura não deve chamar o ORS'); } });

  assert.equal(res.code, 200);
  assert.deepEqual(res.body.metrics, [
    { orderId, distanceKm: 4.3, durationMinutes: 15 },
    { orderId: canceledOrderId, distanceKm: 5.2, durationMinutes: 20 }
  ]);
  assert.equal(orsCalls, 0);
});

test('entregador não pode ler métricas de pedidos finalizados', async () => {
  const res = response();
  const db = database('driver', [{ id: orderId, status: 'entregue', driver_id: driverId }]);
  db.cache.set(orderId, {
    order_id: orderId,
    origin_latitude: -7.224483,
    origin_longitude: -35.868339,
    destination_latitude: -7.2,
    destination_longitude: -35.8,
    matrix_distance_meters: 4300,
    shortest_distance_meters: 3000,
    shortest_duration_seconds: 900
  });

  await handleRoutePlanning({
    headers: {},
    body: { action: 'get_store_metrics', orderIds: [orderId] }
  }, res, { db });

  assert.equal(res.code, 409);
  assert.deepEqual(res.body.metrics, undefined);
});

test('entregador lê métricas próprias em todos os status ativos e não de outros entregadores', async () => {
  const statuses = ['recebido', 'em_preparo', 'pronto', 'em_rota'];
  const orders = statuses.map((status, index) => ({
    id: `123e4567-e89b-42d3-a456-42661417400${index}`,
    status,
    driver_id: driverId,
    latitude: -7.2,
    longitude: -35.8
  }));
  const db = database('driver', orders);
  const cachedMetric = {
    origin_latitude: -7.224483,
    origin_longitude: -35.868339,
    matrix_distance_meters: 4300,
    shortest_distance_meters: 3000,
    shortest_duration_seconds: 900
  };
  orders.forEach(order => db.cache.set(order.id, {
    ...cachedMetric, order_id: order.id, destination_latitude: -7.2, destination_longitude: -35.8
  }));
  const res = response();

  await handleRoutePlanning({
    headers: {},
    body: { action: 'get_store_metrics', orderIds: orders.map(order => order.id) }
  }, res, { db, fetchImpl: async () => { throw new Error('Leitura não deve chamar ORS'); } });

  assert.equal(res.code, 200);
  assert.deepEqual(res.body.metrics.map(metric => metric.orderId), orders.map(order => order.id));
  assert.equal(JSON.stringify(res.body).includes('credential'), false);

  const otherDriverDb = database('driver', [{
    id: orderId, status: 'pronto', driver_id: 'another-driver'
  }]);
  const unauthorized = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'get_store_metrics', orderIds: [orderId] }
  }, unauthorized, { db: otherDriverDb });
  assert.equal(unauthorized.code, 409);
});

test('entregador pode ler pedidos disponíveis, mas não pedidos indisponíveis ou atribuídos a terceiros', async () => {
  for (const order of [
    { status: 'recebido' }, { status: 'em_preparo' }, { status: 'pronto' },
    { status: 'em_rota', ifood_dispatched_at: '2026-01-01T00:00:00Z' }
  ]) {
    const res = response();
    const db = database('driver', [{ id: orderId, driver_id: null, ...order }]);
    await handleRoutePlanning({ headers: {}, body: { action: 'get_store_metrics', orderIds: [orderId] } }, res, { db });
    assert.equal(res.code, 200);
  }
  for (const order of [
    { status: 'pronto', ifood_dispatching_at: '2026-01-01T00:00:00Z' },
    { status: 'pronto', ifood_dispatched_at: '2026-01-01T00:00:00Z' },
    { status: 'em_rota' },
    { status: 'recebido', driver_id: 'outro' }
  ]) {
    const res = response();
    const db = database('driver', [{ id: orderId, driver_id: null, ...order }]);
    await handleRoutePlanning({ headers: {}, body: { action: 'get_store_metrics', orderIds: [orderId] } }, res, { db });
    assert.equal(res.code, 409);
  }
});

test('métricas do backfill administrativo ficam disponíveis na próxima leitura do entregador sem ORS', async () => {
  const order = {
    id: orderId, status: 'pronto', driver_id: driverId, latitude: -7.2, longitude: -35.8,
    created_at: new Date(Date.now() - 120000).toISOString()
  };
  const db = database('admin', [order]);
  let role = 'admin';
  const from = db.from;
  db.from = table => table === 'profiles'
    ? { select: () => ({ eq: () => ({ single: async () => ({ data: { role, driver_approved: true } }) }) }) }
    : from(table);
  let calls = 0;
  const fetchImpl = async url => {
    calls++;
    return url.includes('/matrix/')
      ? { ok: true, json: async () => ({ distances: [[4300]] }) }
      : { ok: true, json: async () => ({ routes: [{ summary: { distance: 3000, duration: 900 } }] }) };
  };
  const calculate = response();
  await handleRoutePlanning({ headers: {}, body: { action: 'calculate_store_metrics', orderIds: [orderId] } },
    calculate, { db, apiKey: 'key', fetchImpl });
  assert.equal(calculate.code, 200);
  assert.equal(calls, 2);
  role = 'driver';
  const read = response();
  await handleRoutePlanning({ headers: {}, body: { action: 'get_store_metrics', orderIds: [orderId] } },
    read, { db, fetchImpl });
  assert.equal(read.code, 200);
  assert.deepEqual(read.body.metrics, [{ orderId, distanceKm: 4.3, durationMinutes: 15 }]);
  assert.equal(calls, 2);
});

test('calcula métricas por destino e reutiliza no reload sem novas chamadas ORS', async () => {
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
  const request = async (action = 'calculate_store_metrics') => {
    const res = response();
    await handleRoutePlanning({ headers: {}, body: { action, orderIds: [orderId, secondId] } },
      res, { db, apiKey: 'key', fetchImpl });
    assert.equal(res.code, 200);
    return res.body.metrics;
  };
  const first = await request();
  assert.equal(calls.length, 3);
  assert.deepEqual(first, [
    { orderId, distanceKm: 4.3, durationMinutes: 15 },
    { orderId: secondId, distanceKm: 4.3, durationMinutes: 15 }
  ]);
  assert.deepEqual(await request(), first);
  assert.equal(calls.length, 3);

  assert.deepEqual(await request('get_store_metrics'), first);
  assert.equal(calls.length, 3);
  assert.deepEqual(await request('get_store_metrics'), first);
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

test('cálculo inicial e backfill não disputam chamadas ORS para o mesmo pedido', async () => {
  const order = { id: orderId, status: 'pronto', latitude: -7.2, longitude: -35.8 };
  const db = database('admin', [order]);
  const from = db.from.bind(db);
  let claimed = false;
  db.rpc = async (_name, args) => {
    if (claimed) return { data: [], error: null };
    claimed = true;
    return { data: args.p_order_ids.map(id => ({ order_id: id })), error: null };
  };
  db.from = table => table === 'order_store_route_metric_claims'
    ? { delete: () => ({ eq: async () => { claimed = false; return { error: null }; } }) }
    : from(table);

  let releaseMatrix;
  let matrixStarted;
  const matrixGate = new Promise(resolve => { releaseMatrix = resolve; });
  const started = new Promise(resolve => { matrixStarted = resolve; });
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(url);
    if (url.includes('/matrix/')) {
      matrixStarted();
      await matrixGate;
      return { ok: true, json: async () => ({ distances: [[4300]] }) };
    }
    return { ok: true, json: async () => ({ routes: [{ summary: { distance: 3000, duration: 900 } }] }) };
  };
  const request = async res => handleRoutePlanning({
    headers: {},
    body: { action: 'calculate_store_metrics', orderIds: [orderId] }
  }, res, { db, apiKey: 'key', fetchImpl });
  const initialResponse = response();
  const initialRequest = request(initialResponse);
  await started;
  const backfillResponse = response();
  await request(backfillResponse);
  assert.equal(backfillResponse.code, 200);
  assert.deepEqual(backfillResponse.body.metrics, []);
  assert.equal(calls.length, 1);

  releaseMatrix();
  await initialRequest;
  assert.deepEqual(initialResponse.body.metrics, [{ orderId, distanceKm: 4.3, durationMinutes: 15 }]);
  assert.equal(calls.length, 2);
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
    fulfillment_type: 'delivery',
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
      if (table === 'profiles') return { select: () => ({ eq: () => ({ single: async () => ({ data: { role: 'driver', driver_approved: true } }) }) }) };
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
  assert.deepEqual(res.body.distances, [{ orderId, distanceKm: 1.25 }]);
  assert.deepEqual(res.body.metrics, [{ orderId, distanceKm: 1.25, durationMinutes: 10 }]);
});

test('recalculo usa a loja quando o entregador ainda não concluiu nenhuma entrega', async () => {
  const res = response();
  const activeOrders = [{
    fulfillment_type: 'delivery',
    id: orderId,
    status: 'em_rota',
    driver_id: driverId,
    latitude: -7.2,
    longitude: -35.8
  }];
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: driverId } } }) },
    from: table => {
      if (table === 'profiles') return { select: () => ({ eq: () => ({ single: async () => ({ data: { role: 'driver', driver_approved: true } }) }) }) };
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
