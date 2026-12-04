import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchOrdersInBatches } from './dispatchOrders.js';

test('despacha mais de três pedidos em lotes sequenciais', async () => {
  const batches = [];
  const response = await dispatchOrdersInBatches([1, 2, 3, 4, 5, 6, 7], async (batch) => {
    batches.push(batch);
    return { results: batch.map((id) => ({ id, status: 'dispatched' })) };
  });
  assert.deepEqual(batches, [[1, 2, 3], [4, 5, 6], [7]]);
  assert.equal(response.results.length, 7);
  assert.equal(response.failedBatch, null);
});

test('interrompe lotes após falha e preserva resultados já confirmados', async () => {
  let calls = 0;
  const response = await dispatchOrdersInBatches([1, 2, 3, 4, 5, 6, 7], async (batch) => {
    if (++calls === 2) throw new Error('conexão interrompida');
    return { results: batch.map((id) => ({ id })) };
  });
  assert.deepEqual(response.results.map((result) => result.id), [1, 2, 3]);
  assert.equal(response.failedBatch.remaining, 1);
  assert.equal(response.failedBatch.error.message, 'conexão interrompida');
  assert.equal(calls, 2);
});
