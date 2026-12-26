import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const { handleWebhookMaintenance } = await import('../api/ifood/cleanup-webhook-events.js');

function response() {
  return {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function cleanupDb(failingTable = null) {
  const deletes = [];
  return {
    deletes,
    from(table) {
      return {
        delete(options) {
          assert.deepEqual(options, { count: 'exact' });
          return {
            async lt(column, cutoff) {
              deletes.push({ table, column, cutoff });
              return failingTable === table
                ? { error: new Error('database unavailable') }
                : { error: null, count: table === 'webhook_events' ? 3 : 4 };
            }
          };
        }
      };
    }
  };
}

test('maintenance authenticates before either task and rejects unknown tasks', async () => {
  const db = { from: () => assert.fail('unauthorized task must not access the database') };
  const reconcile = () => assert.fail('unauthorized task must not reconcile');
  for (const [secret, authorization, task, expected] of [
    ['', 'Bearer undefined', undefined, 401],
    ['secret', 'Bearer wrong', undefined, 401],
    ['secret', 'Bearer wrong', 'reconcile-route-metrics', 401],
    ['secret', 'Bearer secret', 'unknown', 400]
  ]) {
    const res = response();
    const headers = { authorization };
    if (task !== undefined) headers['x-maintenance-task'] = task;
    await handleWebhookMaintenance({ method: 'GET', headers }, res, { db, cronSecret: secret, reconcile });
    assert.equal(res.code, expected);
  }
});

test('existing cron without task header preserves both cleanup operations', async () => {
  const db = cleanupDb();
  const res = response();
  const before = Date.now();
  await handleWebhookMaintenance({ method: 'GET', headers: { authorization: 'Bearer secret' } }, res, {
    db, cronSecret: 'secret', reconcile: () => assert.fail('cleanup must not reconcile')
  });
  const after = Date.now();
  assert.equal(res.code, 200);
  assert.equal(res.body.dedupeRemoved, 3);
  assert.equal(res.body.attemptsRemoved, 4);
  assert.deepEqual(db.deletes.map(({ table, column }) => ({ table, column })), [
    { table: 'webhook_events', column: 'received_at' },
    { table: 'ifood_webhook_attempts', column: 'received_at' }
  ]);
  for (const [index, age] of [48 * 3600000, 30 * 24 * 3600000].entries()) {
    const cutoff = Date.parse(db.deletes[index].cutoff);
    assert.ok(cutoff >= before - age && cutoff <= after - age);
  }
});

test('cleanup database errors remain visible', async () => {
  for (const table of ['webhook_events', 'ifood_webhook_attempts']) {
    const db = cleanupDb(table);
    const res = response();
    await handleWebhookMaintenance({ method: 'GET', headers: { authorization: 'Bearer secret' } }, res, {
      db, cronSecret: 'secret'
    });
    assert.equal(res.code, 500);
    assert.equal(res.body.error, 'database unavailable');
    assert.equal(db.deletes.length, table === 'webhook_events' ? 1 : 2);
  }
});

test('reconciliation header selects only the authenticated GET task', async () => {
  const db = { from: () => assert.fail('reconciliation dispatch must not run cleanup') };
  const calls = [];
  const reconcile = async (receivedDb, apiKey) => {
    calls.push({ receivedDb, apiKey });
    return { failures: [] };
  };
  const headers = { authorization: 'Bearer secret', 'x-maintenance-task': 'reconcile-route-metrics' };
  const rejected = response();
  await handleWebhookMaintenance({ method: 'POST', headers }, rejected, { db, cronSecret: 'secret', apiKey: 'key', reconcile });
  assert.equal(rejected.code, 405);
  assert.equal(calls.length, 0);
  const accepted = response();
  await handleWebhookMaintenance({ method: 'GET', headers }, accepted, { db, cronSecret: 'secret', apiKey: 'key', reconcile });
  assert.equal(accepted.code, 200);
  assert.deepEqual(calls, [{ receivedDb: db, apiKey: 'key' }]);
});
