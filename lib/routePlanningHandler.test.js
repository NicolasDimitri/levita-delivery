import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
process.env.DELIVERY_CONFIRMATION_SECRET ||= '01'.repeat(32);
const { handleRoutePlanning } = await import('./routePlanningHandler.js');

const orderId = '123e4567-e89b-42d3-a456-426614174000';
const driverId = '123e4567-e89b-42d3-a456-426614174001';

function metricsDatabase(role, orders, initialMetrics = [], histories = []) {
  let savedMetrics = initialMetrics;
  const claims = new Map();
  const db = {
    get savedMetrics() { return savedMetrics; },
    get claims() { return claims; },
    auth: { getUser: async () => ({ data: { user: { id: driverId } } }) },
    async rpc(name, { p_order_ids: orderIds, p_claim_token: token }) {
      assert.equal(name, 'claim_order_store_route_metrics');
      const acquired = orderIds.filter(id => !claims.has(id));
      acquired.forEach(id => claims.set(id, token));
      return { data: acquired.map(order_id => ({ order_id })), error: null };
    },
    from: table => {
      if (table === 'profiles') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { role, driver_approved: db.approved !== false } }) }) }) };
      }
      if (table === 'orders') {
        return { select: () => ({ in: async () => ({ data: orders, error: null }) }) };
      }
      if (table === 'delivery_history') {
        return {
          select: () => ({
            in: async (_column, ids) => ({ data: histories.filter(row => ids.includes(row.order_id)), error: null })
          })
        };
      }
      if (table === 'clientes') {
        return {
          select: () => ({
            in: async (_column, ids) => ({
              data: ids.includes('customer-1')
                ? [{ ifood_customer_id: 'customer-1', ultimo_codigo_confirmacao: '4321' }]
                : [],
              error: null
            })
          })
        };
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
        },
        delete: () => ({
          in: (_column, ids) => ({
            eq: async (_key, token) => {
              ids.forEach(id => {
                if (claims.get(id) === token) claims.delete(id);
              });
              return { error: null };
            }
          })
        })
      };
    }
  };
  return db;
}

function response() {
  return {
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

const savedRoute = (id, shortest) => ({
  order_id: id,
  origin_latitude: -7.224483,
  origin_longitude: -35.868339,
  destination_latitude: -7.2,
  destination_longitude: -35.8,
  matrix_distance_meters: shortest + 200,
  shortest_distance_meters: shortest,
  shortest_duration_seconds: 600
});

test('métricas exigem aprovação de entregador', async () => {
  const db = metricsDatabase('driver', [{ id: orderId, status: 'pronto' }]);
  db.approved = false;
  const res = response();
  await handleRoutePlanning({ headers: {}, body: { action: 'get_store_metrics', orderIds: [orderId] } }, res, { db });
  assert.equal(res.code, 403);
});

test('ações de agrupamento, ordem e recálculo de rotas foram removidas', async () => {
  for (const action of ['suggest_delivery_groups', 'suggest_delivery_order', 'recalculate_route_distances', 'geocode_address']) {
    const res = response();
    await handleRoutePlanning({ headers: {}, body: { action, orderIds: [orderId] } }, res, {
      db: metricsDatabase('driver', [{ id: orderId, status: 'em_rota', driver_id: driverId }]),
      apiKey: 'key',
      fetchImpl: async () => assert.fail('ação removida não pode consultar o ORS')
    });
    assert.equal(res.code, 400);
  }
});

test('repasse exibido prefere o histórico e usa a faixa shortest salva, sem inventar valor', async () => {
  const ids = [orderId, '123e4567-e89b-42d3-a456-426614174003', '123e4567-e89b-42d3-a456-426614174004',
    '123e4567-e89b-42d3-a456-426614174005'];
  const orders = [
    { id: ids[0], status: 'entregue', fulfillment_type: 'delivery', latitude: -7.2, longitude: -35.8 },
    { id: ids[1], status: 'recebido', fulfillment_type: 'delivery', latitude: -7.2, longitude: -35.8 },
    { id: ids[2], status: 'recebido', fulfillment_type: 'delivery', latitude: -7.2, longitude: -35.8 },
    { id: ids[3], status: 'recebido', fulfillment_type: 'pickup', latitude: -7.2, longitude: -35.8 }
  ];
  const db = metricsDatabase('admin', orders,
    [savedRoute(ids[0], 4600), savedRoute(ids[1], 2500), savedRoute(ids[3], 1000)],
    [{ order_id: ids[0], valor_entrega: 6 }]);
  const res = response();
  await handleRoutePlanning({ headers: {}, body: { action: 'get_store_metrics', orderIds: ids } }, res, {
    db, apiKey: '', fetchImpl: async () => assert.fail('leitura não consulta o ORS')
  });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.fees, [
    { orderId: ids[0], amount: 6, source: 'history' },
    { orderId: ids[1], amount: 5, source: 'estimate' }
  ]);
  assert.deepEqual(res.body.metrics.map(metric => metric.orderId), [ids[0], ids[1]],
    'retirada não exibe distância nem repasse');
});

test('backfill ignora retirada e logística do iFood', async () => {
  const res = response();
  await handleRoutePlanning({ headers: {}, body: { action: 'backfill_store_metrics', orderIds: [orderId] } }, res, {
    db: metricsDatabase('admin', [{ id: orderId, status: 'entregue', fulfillment_type: 'external', latitude: -7.2, longitude: -35.8 }]),
    apiKey: 'key',
    fetchImpl: async () => assert.fail('logística externa não consulta o ORS')
  });
  assert.equal(res.code, 409);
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
  assert.deepEqual(res.body.metrics, [{
    orderId, distanceKm: 4.3, shortestDistanceKm: 4.1, shortestDistanceMeters: 4100, durationMinutes: 15
  }]);
});

test('admin lê métricas persistidas de pedidos finalizados sem consultar o ORS', async () => {
  const canceledOrderId = '123e4567-e89b-42d3-a456-426614174002';
  const orders = [
    { id: orderId, status: 'entregue', latitude: -7.2, longitude: -35.8 },
    { id: canceledOrderId, status: 'cancelado', latitude: -7.21, longitude: -35.81 }
  ];
  const db = metricsDatabase('admin', orders, orders.map((order, index) => ({
    order_id: order.id,
    origin_latitude: -7.224483,
    origin_longitude: -35.868339,
    destination_latitude: order.latitude,
    destination_longitude: order.longitude,
    matrix_distance_meters: 4300 + index * 100,
    shortest_distance_meters: 4100 + index * 100,
    shortest_duration_seconds: 900 + index * 60
  })));
  let orsCalls = 0;
  const res = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'get_store_metrics', orderIds: orders.map(order => order.id) }
  }, res, {
    db,
    apiKey: '',
    fetchImpl: async () => {
      orsCalls += 1;
      throw new Error('Uma leitura de métricas não deve consultar o ORS');
    }
  });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.metrics, [
    { orderId, distanceKm: 4.3, shortestDistanceKm: 4.1, shortestDistanceMeters: 4100, durationMinutes: 15 },
    { orderId: canceledOrderId, distanceKm: 4.4, shortestDistanceKm: 4.2, shortestDistanceMeters: 4200, durationMinutes: 16 }
  ]);
  assert.equal(orsCalls, 0);
});

test('admin consulta até 50 métricas salvas por chamada sem ampliar limites de outras ações', async () => {
  const orders = Array.from({ length: 51 }, (_, index) => ({
    id: `123e4567-e89b-42d3-a456-${String(index).padStart(12, '0')}`,
    status: 'entregue',
    latitude: -7.2,
    longitude: -35.8
  }));
  const fetchImpl = async () => assert.fail('não deve consultar o ORS');
  const db = metricsDatabase('admin', orders.slice(0, 50));
  const accepted = response();
  await handleRoutePlanning({
    headers: {}, body: { action: 'get_store_metrics', orderIds: orders.slice(0, 50).map(order => order.id) }
  }, accepted, { db, apiKey: '', fetchImpl });
  assert.equal(accepted.code, 200);

  const tooMany = response();
  await handleRoutePlanning({
    headers: {}, body: { action: 'get_store_metrics', orderIds: orders.map(order => order.id) }
  }, tooMany, { db, apiKey: '', fetchImpl });
  assert.equal(tooMany.code, 400);

  const driver = response();
  await handleRoutePlanning({
    headers: {}, body: { action: 'get_store_metrics', orderIds: orders.slice(0, 4).map(order => order.id) }
  }, driver, { db: metricsDatabase('driver', orders), apiKey: '', fetchImpl });
  assert.equal(driver.code, 400);

  const backfill = response();
  await handleRoutePlanning({
    headers: {}, body: { action: 'backfill_store_metrics', orderIds: orders.slice(0, 7).map(order => order.id) }
  }, backfill, { db, apiKey: 'key', fetchImpl });
  assert.equal(backfill.code, 400);
});

test('entregador não pode ler métricas de pedidos finalizados', async () => {
  const order = {
    id: orderId,
    status: 'entregue',
    driver_id: driverId,
    latitude: -7.2,
    longitude: -35.8
  };
  const res = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'get_store_metrics', orderIds: [orderId] }
  }, res, {
    db: metricsDatabase('driver', [order], [{
      order_id: orderId,
      origin_latitude: -7.224483,
      origin_longitude: -35.868339,
      destination_latitude: -7.2,
      destination_longitude: -35.8,
      matrix_distance_meters: 4300,
      shortest_distance_meters: 4100,
      shortest_duration_seconds: 900
    }]),
    apiKey: ''
  });
  assert.equal(res.code, 409);
});

test('entregador lê métricas próprias em todos os status ativos sem receber códigos antes da rota', async () => {
  for (const status of ['recebido', 'em_preparo', 'pronto']) {
    const order = {
      id: orderId,
      status,
      driver_id: driverId,
      ifood_customer_id: 'customer-1',
      latitude: -7.2,
      longitude: -35.8
    };
    const res = response();
    await handleRoutePlanning({
      headers: {},
      body: { action: 'get_store_metrics', orderIds: [orderId] }
    }, res, {
      db: metricsDatabase('driver', [order], [{
        order_id: orderId,
        origin_latitude: -7.224483,
        origin_longitude: -35.868339,
        destination_latitude: -7.2,
        destination_longitude: -35.8,
        matrix_distance_meters: 4300,
        shortest_distance_meters: 4100,
        shortest_duration_seconds: 900
      }]),
      apiKey: ''
    });
    assert.equal(res.code, 200);
    assert.equal(res.body.metrics.length, 1);
    assert.deepEqual(res.body.storedCodes, []);
  }
});

test('entregador pode ler métricas de pedidos disponíveis ainda sem responsável', async () => {
  const order = {
    id: orderId,
    status: 'recebido',
    driver_id: null,
    latitude: -7.2,
    longitude: -35.8
  };
  const res = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'get_store_metrics', orderIds: [orderId] }
  }, res, {
    db: metricsDatabase('driver', [order], [{
      order_id: orderId,
      origin_latitude: -7.224483,
      origin_longitude: -35.868339,
      destination_latitude: -7.2,
      destination_longitude: -35.8,
      matrix_distance_meters: 4300,
      shortest_distance_meters: 4100,
      shortest_duration_seconds: 900
    }]),
    apiKey: ''
  });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.metrics, [{
    orderId, distanceKm: 4.3, shortestDistanceKm: 4.1, shortestDistanceMeters: 4100, durationMinutes: 15
  }]);
  assert.deepEqual(res.body.storedCodes, []);
});

test('entregador não lê métrica de pedido ativo atribuído a outra pessoa', async () => {
  const order = {
    id: orderId,
    status: 'em_preparo',
    driver_id: 'outro-entregador',
    latitude: -7.2,
    longitude: -35.8
  };
  const res = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'get_store_metrics', orderIds: [orderId] }
  }, res, { db: metricsDatabase('driver', [order]), apiKey: '' });
  assert.equal(res.code, 409);
});

test('entregador recebe credencial pré-carregada com métricas e sem expor o código', async () => {
  const order = {
    id: orderId,
    status: 'em_rota',
    driver_id: driverId,
    ifood_customer_id: 'customer-1',
    latitude: -7.2,
    longitude: -35.8
  };
  const db = metricsDatabase('driver', [order], [{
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
  }, res, { db, apiKey: '' });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.metrics, [{
    orderId, distanceKm: 4.3, shortestDistanceKm: 4.1, shortestDistanceMeters: 4100, durationMinutes: 15
  }]);
  assert.deepEqual(res.body.storedCodes.map(({ orderId: id, hasStoredCode }) => ({ orderId: id, hasStoredCode })), [
    { orderId, hasStoredCode: true }
  ]);
  assert.notEqual(res.body.storedCodes[0].storedCodeCredential, '4321');
  assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('backfill admin rejeita pedidos dentro da janela inicial de cálculo', async () => {
  const order = {
    id: orderId,
    status: 'recebido',
    created_at: new Date(Date.now() - 10000).toISOString(),
    latitude: -7.2,
    longitude: -35.8
  };
  let orsCalls = 0;
  const res = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'backfill_store_metrics', orderIds: [orderId] }
  }, res, {
    db: metricsDatabase('admin', [order]),
    apiKey: 'key',
    fetchImpl: async () => { orsCalls += 1; }
  });
  assert.equal(res.code, 409);
  assert.equal(orsCalls, 0);
});

test('backfill não relata processamento concluído enquanto outra solicitação detém o claim', async () => {
  const order = {
    id: orderId,
    status: 'entregue',
    created_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    latitude: -7.2,
    longitude: -35.8
  };
  const db = metricsDatabase('admin', [order]);
  db.claims.set(orderId, 'in-progress');
  const res = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'backfill_store_metrics', orderIds: [orderId] }
  }, res, { db, apiKey: 'key' });
  assert.equal(res.code, 409);
  assert.match(res.body.error, /já estão sendo calculadas/);
});

test('backfill de métricas antigas é uma ação explícita exclusiva de admin', async () => {
  const order = {
    id: orderId,
    status: 'entregue',
    latitude: -7.2,
    longitude: -35.8
  };
  const driverResponse = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'backfill_store_metrics', orderIds: [orderId] }
  }, driverResponse, { db: metricsDatabase('driver', [order]), apiKey: 'key' });
  assert.equal(driverResponse.code, 403);

  const adminDb = metricsDatabase('admin', [order]);
  let orsCalls = 0;
  const adminResponse = response();
  await handleRoutePlanning({
    headers: {},
    body: { action: 'backfill_store_metrics', orderIds: [orderId] }
  }, adminResponse, {
    db: adminDb,
    apiKey: 'key',
    fetchImpl: async url => {
      orsCalls += 1;
      return url.includes('/matrix/')
        ? { ok: true, json: async () => ({ distances: [[4300]] }) }
        : { ok: true, json: async () => ({ routes: [{ summary: { distance: 4100, duration: 900 } }] }) };
    }
  });
  assert.equal(adminResponse.code, 200);
  assert.equal(orsCalls, 2);
  assert.equal(adminDb.savedMetrics.length, 1);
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

