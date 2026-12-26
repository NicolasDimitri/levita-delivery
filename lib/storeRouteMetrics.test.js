import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ensureStoreMetrics,
  getCachedStoreMetrics,
  StoreRouteMetricsPendingError
} from './storeRouteMetrics.js';

function metricsDb({ failNextUpsert = false, dropNextUpsert = false } = {}) {
  const rows = new Map();
  const claims = new Map();
  let upserts = 0;
  return {
    get rows() { return [...rows.values()]; },
    get upserts() { return upserts; },
    async rpc(name, { p_order_ids: orderIds, p_claim_token: token }) {
      assert.equal(name, 'claim_order_store_route_metrics');
      const acquired = orderIds.filter(id => !claims.has(id));
      acquired.forEach(id => claims.set(id, token));
      return { data: acquired.map(order_id => ({ order_id })), error: null };
    },
    from() {
      return {
        select() {
          return {
            in: async (_column, orderIds) => ({
              data: orderIds.map(id => rows.get(id)).filter(Boolean),
              error: null
            })
          };
        },
        async upsert(values) {
          upserts += 1;
          if (failNextUpsert) {
            failNextUpsert = false;
            return { error: new Error('database unavailable') };
          }
          if (dropNextUpsert) {
            dropNextUpsert = false;
            return { error: null };
          }
          values.forEach(row => rows.set(row.order_id, row));
          return { error: null };
        },
        delete() {
          return {
            in(_column, orderIds) {
              return {
                async eq(_key, token) {
                  orderIds.forEach(id => {
                    if (claims.get(id) === token) claims.delete(id);
                  });
                  return { error: null };
                }
              };
            }
          };
        }
      };
    }
  };
}

test('calcula uma vez ao inserir, persiste o par e reutiliza a rota em leituras seguintes', async () => {
  const db = metricsDb();
  const order = { id: 'order-1', latitude: -7.2, longitude: -35.8 };
  let orsCalls = 0;
  const fetchImpl = async url => {
    orsCalls += 1;
    return url.includes('/matrix/')
      ? { ok: true, json: async () => ({ distances: [[5700]] }) }
      : { ok: true, json: async () => ({ routes: [{ summary: { distance: 5600, duration: 660 } }] }) };
  };

  assert.deepEqual(await ensureStoreMetrics(db, [order], 'key', fetchImpl), [
    { orderId: 'order-1', distanceKm: 5.7, shortestDistanceKm: 5.6, shortestDistanceMeters: 5600, durationMinutes: 11 }
  ]);
  assert.equal(orsCalls, 2);
  assert.equal(db.upserts, 1);
  assert.equal(db.rows[0].matrix_distance_meters, 5700);

  assert.deepEqual(await ensureStoreMetrics(db, [order], 'key', async () => {
    throw new Error('Uma rota persistida não deve consultar o ORS novamente');
  }), [{ orderId: 'order-1', distanceKm: 5.7, shortestDistanceKm: 5.6, shortestDistanceMeters: 5600, durationMinutes: 11 }]);
  assert.deepEqual(await getCachedStoreMetrics(db, [order]), [
    { orderId: 'order-1', distanceKm: 5.7, shortestDistanceKm: 5.6, shortestDistanceMeters: 5600, durationMinutes: 11 }
  ]);
  assert.equal(orsCalls, 2);
  assert.equal(db.upserts, 1);
});

test('leituras sem métrica não calculam rota nem consultam o ORS', async () => {
  const db = metricsDb();
  assert.deepEqual(await getCachedStoreMetrics(db, [
    { id: 'order-1', latitude: -7.2, longitude: -35.8 }
  ]), []);
});

test('claims concorrentes não retornam sucesso vazio e a leitura posterior encontra a rota salva', async () => {
  const db = metricsDb();
  const order = { id: 'order-1', latitude: -7.2, longitude: -35.8 };
  let orsCalls = 0;
  let releaseCalculation;
  let calculationStarted;
  const started = new Promise(resolve => { calculationStarted = resolve; });
  const blocked = new Promise(resolve => { releaseCalculation = resolve; });
  const fetchImpl = async url => {
    orsCalls += 1;
    if (orsCalls === 1) {
      calculationStarted();
      await blocked;
    }
    return url.includes('/matrix/')
      ? { ok: true, json: async () => ({ distances: [[5700]] }) }
      : { ok: true, json: async () => ({ routes: [{ summary: { distance: 5600, duration: 660 } }] }) };
  };
  const firstCalculation = ensureStoreMetrics(db, [order], 'key', fetchImpl);
  await started;
  await assert.rejects(
    ensureStoreMetrics(db, [order], 'key', async () => assert.fail('não deve repetir ORS')),
    StoreRouteMetricsPendingError
  );
  releaseCalculation();
  await firstCalculation;
  assert.deepEqual(await ensureStoreMetrics(db, [order], 'key', async () => {
    assert.fail('a métrica concorrente deve estar persistida');
  }), [{ orderId: 'order-1', distanceKm: 5.7, shortestDistanceKm: 5.6, shortestDistanceMeters: 5600, durationMinutes: 11 }]);
  assert.equal(orsCalls, 2);
  assert.equal(db.upserts, 1);
});

test('falha na persistência é propagada e não devolve sucesso antes de salvar a métrica', async () => {
  const db = metricsDb({ failNextUpsert: true });
  const order = { id: 'order-1', latitude: -7.2, longitude: -35.8 };
  const fetchImpl = async url => url.includes('/matrix/')
    ? { ok: true, json: async () => ({ distances: [[5700]] }) }
    : { ok: true, json: async () => ({ routes: [{ summary: { distance: 5600, duration: 660 } }] }) };

  await assert.rejects(ensureStoreMetrics(db, [order], 'key', fetchImpl), /database unavailable/);
  assert.deepEqual(db.rows, []);
  assert.deepEqual(await ensureStoreMetrics(db, [order], 'key', fetchImpl), [
    { orderId: 'order-1', distanceKm: 5.7, shortestDistanceKm: 5.6, shortestDistanceMeters: 5600, durationMinutes: 11 }
  ]);
});

test('confirmação pós-upsert detecta quando a gravação não persistiu', async () => {
  const db = metricsDb({ dropNextUpsert: true });
  const order = { id: 'order-1', latitude: -7.2, longitude: -35.8 };
  const fetchImpl = async url => url.includes('/matrix/')
    ? { ok: true, json: async () => ({ distances: [[5700]] }) }
    : { ok: true, json: async () => ({ routes: [{ summary: { distance: 5600, duration: 660 } }] }) };

  await assert.rejects(
    ensureStoreMetrics(db, [order], 'key', fetchImpl),
    /não foram confirmadas no banco/
  );
  assert.deepEqual(db.rows, []);
});
