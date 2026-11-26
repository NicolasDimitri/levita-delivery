import test from 'node:test';
import assert from 'node:assert/strict';
import { bestRoute, shortestDistanceMatrix, suggestGroups } from './routePlanning.js';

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

test('distâncias dirigidas usam a localização corrigida e preference shortest', async () => {
  const calls = [];
  const orders = [
    { latitude: -7.2, longitude: -35.8, route_latitude: -7.21, route_longitude: -35.81 },
    { latitude: -7.21, longitude: -35.81 }
  ];
  const matrix = await shortestDistanceMatrix(orders, 'key', async (_url, options) => {
    calls.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ routes: [{ summary: { distance: 100 } }] }) };
  });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.preference === 'shortest'));
  assert.deepEqual(calls[0].coordinates[1], [-35.81, -7.21]);
  assert.equal(matrix[1][2], 0);
  assert.equal(matrix[2][1], 0);
});

test('falha explicitamente sem coordenadas ou quando o serviço falha', async () => {
  await assert.rejects(() => shortestDistanceMatrix([{}], 'key'), /coordenadas/i);
  await assert.rejects(() => shortestDistanceMatrix([{ latitude: -7, longitude: -35 }], 'key',
    async () => ({ ok: false, status: 429 })), /429/);
});
