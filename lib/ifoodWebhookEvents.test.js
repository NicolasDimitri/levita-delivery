import test from 'node:test';
import assert from 'node:assert/strict';
import { processEventIdempotently, processWebhookBatch } from './ifoodWebhookEvents.js';

function eventsDatabase(initialIds = []) {
  const ids = new Set(initialIds);
  let inserted = 0;
  return {
    get ids() { return ids; },
    get inserted() { return inserted; },
    from() {
      return {
        select() { return this; },
        eq(_column, id) { this.id = id; return this; },
        async maybeSingle() {
          return { data: ids.has(this.id) ? { id: this.id } : null, error: null };
        },
        async insert(row) {
          inserted += 1;
          ids.add(row.id);
          return { error: null };
        }
      };
    }
  };
}

test('pedido novo só registra o evento depois que métricas terminam de persistir', async () => {
  const db = eventsDatabase();
  const attempts = [];
  let metricCalculations = 0;
  const event = { id: 'event-1', code: 'PLC', orderId: 'ifood-order-1' };
  const status = await processWebhookBatch([event], {
    processEvent: currentEvent => processEventIdempotently(currentEvent, {
      db,
      process: async () => {
        metricCalculations += 1;
        return 'processed';
      },
      onDuplicate: async () => 'duplicate'
    }),
    recordAttempt: async (_event, outcome) => attempts.push(outcome),
    onError: error => assert.fail(error.message)
  });

  assert.equal(status, 202);
  assert.equal(metricCalculations, 1);
  assert.equal(db.inserted, 1);
  assert.deepEqual(attempts, ['received', 'processed']);
});

test('evento PLC duplicado refaz a garantia de métricas antes do ack', async () => {
  const db = eventsDatabase(['event-1']);
  const event = { id: 'event-1', code: 'PLC', orderId: 'ifood-order-1' };
  let metricRetries = 0;
  let processCalls = 0;
  const result = await processEventIdempotently(event, {
    db,
    process: async () => { processCalls += 1; },
    onDuplicate: async duplicate => {
      assert.equal(duplicate.orderId, event.orderId);
      metricRetries += 1;
      return 'duplicate';
    }
  });

  assert.equal(result, 'duplicate');
  assert.equal(metricRetries, 1);
  assert.equal(processCalls, 0);
  assert.equal(db.inserted, 0);
});

test('conflito concorrente ao inserir pedido mantém evento retentável', async () => {
  const db = eventsDatabase();
  const event = { id: 'event-2', code: 'PLACED', orderId: 'ifood-order-2' };
  const attempts = [];
  const status = await processWebhookBatch([event], {
    processEvent: currentEvent => processEventIdempotently(currentEvent, {
      db,
      process: async () => { throw Object.assign(new Error('duplicate'), { code: '23505' }); },
      onDuplicate: async () => 'duplicate'
    }),
    recordAttempt: async (_event, outcome, error) => attempts.push({ outcome, error }),
    onError: () => {}
  });

  assert.equal(status, 500);
  assert.equal(db.inserted, 0);
  assert.equal(db.ids.has(event.id), false);
  assert.deepEqual(attempts.map(({ outcome }) => outcome), ['received', 'failed']);
  assert.equal(attempts[1].error, 'duplicate');
});

test('falha no cálculo deixa evento sem marca de processado e retorna status de retry', async () => {
  const db = eventsDatabase();
  const attempts = [];
  const event = { id: 'event-1', code: 'PLC', orderId: 'ifood-order-1' };
  const status = await processWebhookBatch([event], {
    processEvent: currentEvent => processEventIdempotently(currentEvent, {
      db,
      process: async () => { throw new Error('ORS indisponível'); },
      onDuplicate: async () => 'duplicate'
    }),
    recordAttempt: async (_event, outcome, error) => attempts.push({ outcome, error }),
    onError: () => {}
  });

  assert.equal(status, 500);
  assert.equal(db.inserted, 0);
  assert.equal(db.ids.has(event.id), false);
  assert.deepEqual(attempts.map(({ outcome }) => outcome), ['received', 'failed']);
  assert.equal(attempts[1].error, 'ORS indisponível');
});
