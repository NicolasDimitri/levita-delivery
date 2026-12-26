import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('Hobby deployment stays within 12 function entries and preserves the daily cron URL', () => {
  const root = new URL('../', import.meta.url);
  function countFunctions(path) {
    return readdirSync(path, { withFileTypes: true }).reduce((count, entry) =>
      count + (entry.isDirectory() ? countFunctions(join(path, entry.name)) : Number(entry.name.endsWith('.js'))), 0);
  }
  assert.ok(countFunctions(fileURLToPath(new URL('api/', root))) <= 12);
  const config = JSON.parse(readFileSync(new URL('vercel.json', root), 'utf8'));
  assert.ok(config.functions['api/ifood/cleanup-webhook-events.js'].maxDuration <= 60);
  assert.equal(config.crons.find(cron => cron.path === '/api/ifood/cleanup-webhook-events').schedule, '0 6 * * *');
});

test('shared cron authenticates, isolates reconciliation from cleanup, and preserves cleanup failures', async () => {
  const names = ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'CRON_SECRET', 'ORS_API_KEY'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  process.env.SUPABASE_URL = process.env.VITE_SUPABASE_URL = 'https://cron.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  process.env.CRON_SECRET = 'test-secret';
  process.env.ORS_API_KEY = 'test-ors';
  const originalFetch = globalThis.fetch;
  const requests = [];
  let failCleanup = false;
  globalThis.fetch = () => assert.fail('cron routing tests must not access external services');
  const db = {
    from(table) {
      return {
        select() {
          assert.equal(table, 'orders');
          requests.push({ method: 'GET', path: table });
          const query = {
            in() { return query; }, eq() { return query; }, gte() { return query; }, lt() { return query; },
            order() { return query; }, limit() { return query; },
            then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); }
          };
          return query;
        },
        delete() {
          requests.push({ method: 'DELETE', path: table });
          return { lt: async () => ({ count: 2, error: failCleanup ? new Error('cleanup failed') : null }) };
        }
      };
    }
  };
  const moduleMock = mock.module(new URL('./supabaseAdmin.js', import.meta.url).href, {
    namedExports: { supabaseAdmin: db }
  });
  try {
    const { default: handler } = await import('../api/ifood/cleanup-webhook-events.js');
    async function send(task, method = 'GET', authorization = 'Bearer test-secret') {
      const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
      await handler({ method, headers: { authorization, ...(task === undefined ? {} : { 'x-maintenance-task': task }) } }, res);
      return res;
    }
    assert.equal((await send('reconcile-route-metrics', 'GET', '')).code, 401);
    assert.equal((await send(undefined, 'GET', '')).code, 401);
    assert.equal((await send('unknown')).code, 400);
    assert.equal((await send('', 'GET')).code, 400);
    assert.equal((await send('reconcile-route-metrics', 'POST')).code, 405);
    assert.equal(requests.length, 0);
    const reconciliation = await send('reconcile-route-metrics');
    assert.equal(reconciliation.code, 200);
    assert.equal(reconciliation.body.scanned, 0);
    assert.deepEqual(requests.map(request => request.method), ['GET']);
    requests.length = 0;
    const cleanup = await send();
    assert.equal(cleanup.code, 200);
    assert.ok('dedupeRemoved' in cleanup.body);
    assert.deepEqual(requests.map(request => request.path), ['webhook_events', 'ifood_webhook_attempts']);
    assert.ok(requests.every(request => request.method === 'DELETE'));
    requests.length = 0;
    failCleanup = true;
    const failed = await send();
    assert.equal(failed.code, 500);
    assert.equal(failed.body.error, 'cleanup failed');
    assert.equal(requests.length, 1);
  } finally {
    moduleMock.restore();
    globalThis.fetch = originalFetch;
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
