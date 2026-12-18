import test from 'node:test';
import assert from 'node:assert/strict';
import { bestRoute, distanceMatrixFromOrigin, routeMetricsFromOrigin, shortestDistanceMatrix, suggestGroups } from './routePlanning.js';

test('compara todas as ordens e encontra uma rota menor que a escolha gulosa', () => {
  const matrix = [
    [0, 3, 4, 6],
    [3, 0, 5, 3],
    [4, 5, 0, 8],
    [6, 3, 8, 0]
  ];
  assert.deepEqual(bestRoute([1, 2, 3], matrix), { sequence: [2, 1, 3], distance: 12 });
});

test('separa pedidos quando o desvio acumulado de um deles ultrapassa 30%', () => {
  const matrix = [
    [0, 5000, 6000, 5000],
    [5000, 0, 1000, 10000],
    [6000, 1000, 0, 11000],
    [5000, 10000, 11000, 0]
  ];
  assert.deepEqual(suggestGroups(3, matrix), [
    { sequence: [1, 2], distance: 6000 },
    { sequence: [3], distance: 5000 }
  ]);
  assert.equal(bestRoute([1, 3], matrix, 1.3), null);
});

test('limite de desvio é aplicado sem arredondar a distância', () => {
  const matrix = [[0, 1000, 1000], [1000, 0, 300.1], [1000, 300.1, 0]];
  assert.equal(bestRoute([1, 2], matrix, 1.3), null);
});

test('planejamento usa o destino efetivo do pedido e preference shortest', async () => {
  const calls = [];
  const orders = [
    { latitude: -7.2, longitude: -35.8, route_latitude: -7.21, route_longitude: -35.81 },
    { latitude: -7.22, longitude: -35.82 }
  ];
  const matrix = await shortestDistanceMatrix(orders, 'key', async (_url, options) => {
    calls.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ routes: [{ summary: { distance: 100 } }] }) };
  });
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => call.preference === 'shortest'));
  assert.deepEqual(calls[0].coordinates[1], [-35.81, -7.21]);
  assert.equal(matrix[1][2], 100);
  assert.equal(matrix[2][1], 100);
});

test('recalcula distâncias em uma chamada Matrix usando o destino efetivo', async () => {
  const calls = [];
  const orders = [
    { id: 'one', latitude: -7.2, longitude: -35.8, route_latitude: -7.21, route_longitude: -35.81 },
    { id: 'two', latitude: -7.22, longitude: -35.82 }
  ];
  const distances = await distanceMatrixFromOrigin(
    { latitude: -7.23, longitude: -35.83 },
    orders,
    'key',
    async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body) });
      return { ok: true, json: async () => ({ distances: [[2300, 4100]] }) };
    }
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/matrix\/driving-car$/);
  assert.deepEqual(calls[0].body.sources, [0]);
  assert.deepEqual(calls[0].body.destinations, [1, 2]);
  assert.deepEqual(calls[0].body.locations[1], [-35.81, -7.21]);
  assert.equal(calls[0].body.preference, undefined);
  assert.deepEqual(distances, [
    { orderId: 'one', distanceKm: 2.3 },
    { orderId: 'two', distanceKm: 4.1 }
  ]);
});

test('uma chamada Directions shortest retorna distância para repasse e duração para a tela', async () => {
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
  assert.match(calls[1].url, /\/directions\/driving-car$/);
  assert.equal(calls[1].body.preference, 'shortest');
  assert.deepEqual(metrics, [{
    orderId: 'one',
    distanceMeters: 4300,
    distanceKm: 4.3,
    shortestDistanceMeters: 4100,
    durationMinutes: 15,
    originLatitude: -7.224483,
    originLongitude: -35.868339,
    destinationLatitude: -7.23,
    destinationLongitude: -35.87
  }]);
});

test('falha explicitamente sem coordenadas ou quando o serviço falha', async () => {
  await assert.rejects(() => shortestDistanceMatrix([{}], 'key'), /coordenadas/i);
  await assert.rejects(() => shortestDistanceMatrix([{ latitude: -7, longitude: -35 }], 'key',
    async () => ({ ok: false, status: 429 })), /429/);
});
