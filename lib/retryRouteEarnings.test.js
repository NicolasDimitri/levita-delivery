import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

test('recuperação manual usa o entregador registrado no histórico', async () => {
  let calculated;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: 'admin' } } }) },
    from(table) {
      const data = table === 'profiles' ? { role: 'admin' }
        : table === 'orders' ? { id: 'order-1', driver_id: 'new', fulfillment_type: 'delivery' }
          : { driver_id: 'old' };
      return { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data, error: null }; } };
    }
  };
  const mocks = [
    mock.module(new URL('./supabaseAdmin.js', import.meta.url).href, { exports: { supabaseAdmin: db } }),
    mock.module(new URL('./storeRouteMetrics.js', import.meta.url).href, { exports: { ensureStoreMetrics: async () => [] } }),
    mock.module(new URL('./driverRouteEarnings.js', import.meta.url).href, { exports: {
      calculatePendingEarnings: async (_db, order) => { calculated = order; return { pending: false }; }
    } })
  ];
  try {
    const { default: handler } = await import('./retryRouteEarnings.js');
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await handler({ method: 'POST', headers: { authorization: 'Bearer test' }, body: { orderId: 'order-1' } }, res);
    assert.equal(res.code, 200);
    assert.equal(calculated.driver_id, 'old');
  } finally { mocks.forEach(item => item.restore()); }
});
