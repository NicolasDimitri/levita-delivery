import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureStoreMetrics, getCachedStoreMetrics } from './storeRouteMetrics.js';

function metricsDb() {
  const rows = new Map();
  let upserts = 0;
  return {
    get rows() { return [...rows.values()]; },
    get upserts() { return upserts; },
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
          values.forEach(row => rows.set(row.order_id, row));
          return { error: null };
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
    { orderId: 'order-1', distanceKm: 5.6, durationMinutes: 11 }
  ]);
  assert.equal(orsCalls, 2);
  assert.equal(db.upserts, 1);
  assert.equal(db.rows[0].matrix_distance_meters, 5700);

  assert.deepEqual(await ensureStoreMetrics(db, [order], 'key', async () => {
    throw new Error('Uma rota persistida não deve consultar o ORS novamente');
  }), [{ orderId: 'order-1', distanceKm: 5.6, durationMinutes: 11 }]);
  assert.deepEqual(await getCachedStoreMetrics(db, [order]), [
    { orderId: 'order-1', distanceKm: 5.6, durationMinutes: 11 }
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
