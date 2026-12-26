import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const { createOrderMetaHandler } = await import('../api/ifood/order-meta.js');

const driverId = '123e4567-e89b-42d3-a456-426614174001';

function response() {
  return {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader() {}
  };
}

test('código salvo só é consultado e entregue ao entregador quando o pedido está em rota', async () => {
  let orderStatus = 'pronto';
  let customerQueries = 0;
  let sealCalls = 0;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: driverId } } }) },
    from: table => table === 'profiles'
      ? { select: () => ({ eq: () => ({ single: async () => ({ data: { role: 'driver', driver_approved: true } }) }) }) }
      : table === 'orders'
      ? {
          select: () => ({
            eq: () => ({ single: async () => ({
              data: { driver_id: driverId, ifood_customer_id: 'customer-1', status: orderStatus, fulfillment_type: 'delivery' }
            }) })
          })
        }
      : {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => {
                customerQueries += 1;
                return { data: { ultimo_codigo_confirmacao: '4321' }, error: null };
              }
            })
          })
        }
  };
  const handler = createOrderMetaHandler({
    db,
    sealToken: payload => {
      sealCalls += 1;
      assert.equal(payload.requesterId, driverId);
      return 'sealed-credential';
    }
  });

  for (const status of ['recebido', 'em_preparo', 'pronto']) {
    orderStatus = status;
    const res = response();
    await handler({ method: 'GET', headers: {}, query: { orderId: 'order-1' } }, res);
    assert.equal(res.code, 200);
    assert.deepEqual(res.body, { hasStoredCode: false, storedCodeCredential: null });
  }
  assert.equal(customerQueries, 0);
  assert.equal(sealCalls, 0);

  orderStatus = 'em_rota';
  const res = response();
  await handler({ method: 'GET', headers: {}, query: { orderId: 'order-1' } }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { hasStoredCode: true, storedCodeCredential: 'sealed-credential' });
  assert.equal(JSON.stringify(res.body).includes('4321'), false);
  assert.equal(customerQueries, 1);
  assert.equal(sealCalls, 1);
});
