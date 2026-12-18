import test from 'node:test';
import assert from 'node:assert/strict';

if (!process.env.SUPABASE_URL && !process.env.VITE_SUPABASE_URL) {
  process.env.SUPABASE_URL = 'https://test.supabase.co';
}
if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
}

const { createVerifyDeliveryHandler } = await import('../api/ifood/verify-delivery.js');

function createDb(order) {
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: order.driver_id } }, error: null })
    },
    from(table) {
      if (table === 'orders') {
        return {
          select() {
            const filters = [];
            const query = {
              eq(field, value) {
                filters.push((row) => row[field] === value);
                return this;
              },
              async single() {
                return { data: filters.every((matches) => matches(order)) ? order : null, error: null };
              },
              async maybeSingle() {
                return { data: filters.every((matches) => matches(order)) ? order : null, error: null };
              }
            };
            return query;
          },
          update(values) {
            const filters = [];
            const query = {
              eq(field, value) {
                filters.push((row) => row[field] === value);
                return this;
              },
              is(field, value) {
                filters.push((row) => row[field] === value);
                return this;
              },
              select() {
                return {
                  async maybeSingle() {
                    if (!filters.every((matches) => matches(order))) {
                      return { data: null, error: null };
                    }
                    Object.assign(order, values);
                    return { data: order, error: null };
                  }
                };
              }
            };
            return query;
          }
        };
      }

      if (table === 'clientes') {
        return {
          update() {
            return { eq: async () => ({ error: null }) };
          }
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    }
  };
}

function createResponse() {
  return {
    sent: false,
    statusCode: null,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      this.sent = true;
      return this;
    }
  };
}

function createOrder() {
  return {
    id: 'local-order-1',
    ifood_order_id: 'ifood-order-1',
    ifood_customer_id: 'customer-1',
    driver_id: 'driver-1',
    status: 'em_rota',
    latitude: -7.23,
    longitude: -35.87
  };
}

const logger = { log() {}, error() {} };

test('responde válido antes de concluir a finalização em segundo plano', async () => {
  const order = createOrder();
  const db = createDb(order);
  const response = createResponse();
  let backgroundTask;
  let payoutStarted = false;
  let finishPayout;
  const payout = new Promise((resolve) => { finishPayout = resolve; });
  const handler = createVerifyDeliveryHandler({
    db,
    verifyCode: async () => ({ valid: true }),
    waitUntil: (task) => { backgroundTask = task; },
    recordEarnings: async () => {
      payoutStarted = true;
      assert.equal(response.sent, true);
      await payout;
    },
    logger
  });

  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer test-token' },
    body: { orderId: order.id, code: '1234' }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { valid: true });
  assert.ok(backgroundTask instanceof Promise);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(payoutStarted, true);

  let backgroundFinished = false;
  backgroundTask.then(() => { backgroundFinished = true; });
  await Promise.resolve();
  assert.equal(backgroundFinished, false);

  finishPayout();
  await backgroundTask;
  assert.equal(backgroundFinished, true);
  assert.equal(order.status, 'entregue');
  assert.equal(order.delivery_code_confirmado, '1234');
});

test('responde código inválido sem agendar finalização ou repasse', async () => {
  const order = createOrder();
  const db = createDb(order);
  const response = createResponse();
  let scheduled = false;
  let earningsCalled = false;
  const handler = createVerifyDeliveryHandler({
    db,
    verifyCode: async () => ({ valid: false }),
    waitUntil: () => { scheduled = true; },
    recordEarnings: async () => { earningsCalled = true; },
    logger
  });

  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer test-token' },
    body: { orderId: order.id, code: '0000' }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { valid: false });
  assert.equal(scheduled, false);
  assert.equal(earningsCalled, false);
  assert.equal(order.status, 'em_rota');
});

test('reconcilia a conclusão do webhook concorrente sem perder o código ou o repasse', async () => {
  const order = createOrder();
  const db = createDb(order);
  const response = createResponse();
  let backgroundTask;
  let earningsCalled = false;
  const handler = createVerifyDeliveryHandler({
    db,
    verifyCode: async () => {
      order.status = 'entregue';
      order.delivered_at = new Date().toISOString();
      return { valid: true };
    },
    waitUntil: (task) => { backgroundTask = task; },
    recordEarnings: async () => { earningsCalled = true; },
    logger
  });

  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer test-token' },
    body: { orderId: order.id, code: '1234' }
  }, response);
  await backgroundTask;

  assert.deepEqual(response.body, { valid: true });
  assert.equal(order.status, 'entregue');
  assert.equal(order.delivery_code_confirmado, '1234');
  assert.equal(earningsCalled, true);
});
