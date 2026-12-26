import test from 'node:test';
import assert from 'node:assert/strict';
import { routeMetricsFromOrigin } from './routePlanning.js';

test('distância exibida vem da Matrix e duração/repasse da Directions shortest', async () => {
  const calls = [];
  const metrics = await routeMetricsFromOrigin(
    { latitude: -7.224483, longitude: -35.868339 },
    [{ id: 'one', latitude: -7.23, longitude: -35.87 }],
    'key',
    async (url, options) => {
      const body = JSON.parse(options.body);
      calls.push({ url, body });
      if (url.includes('/matrix/')) {
        return { ok: true, json: async () => ({ distances: [[4300]] }) };
      }
      return {
        ok: true,
        json: async () => ({ routes: [{ summary: { distance: 4100, duration: 900 } }] })
      };
    }
  );
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/matrix\/driving-car$/);
  assert.equal(calls[0].body.preference, undefined);
  assert.match(calls[1].url, /\/directions\/driving-car$/);
  assert.equal(calls[1].body.preference, 'shortest');
  assert.deepEqual(metrics, [{
    orderId: 'one',
    distanceMeters: 4300,
    distanceKm: 4.1,
    shortestDistanceMeters: 4100,
    durationMinutes: 15,
    originLatitude: -7.224483,
    originLongitude: -35.868339,
    destinationLatitude: -7.23,
    destinationLongitude: -35.87
  }]);
});

test('usa o destino corrigido do pedido', async () => {
  let destination;
  await routeMetricsFromOrigin(
    { latitude: -7.224483, longitude: -35.868339 },
    [{ id: 'one', latitude: -7.2, longitude: -35.8, route_latitude: -7.21, route_longitude: -35.81 }],
    'key',
    async (url, options) => {
      const body = JSON.parse(options.body);
      if (url.includes('/matrix/')) {
        destination = body.locations[1];
        return { ok: true, json: async () => ({ distances: [[1000]] }) };
      }
      return { ok: true, json: async () => ({ routes: [{ summary: { distance: 900, duration: 120 } }] }) };
    }
  );
  assert.deepEqual(destination, [-35.81, -7.21]);
});

test('falha explicitamente sem coordenadas ou quando o serviço falha', async () => {
  const origin = { latitude: -7.2, longitude: -35.8 };
  await assert.rejects(() => routeMetricsFromOrigin(origin, [{ id: 'x' }], 'key'), /coordenadas/i);
  await assert.rejects(() => routeMetricsFromOrigin(origin, [{ id: 'x', latitude: -7, longitude: -35 }], 'key',
    async () => ({ ok: false, status: 429 })), /429/);
  await assert.rejects(() => routeMetricsFromOrigin(origin, [{ id: 'x', latitude: -7, longitude: -35 }], ''), /ORS_API_KEY/);
});
