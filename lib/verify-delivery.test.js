import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-role-key';
const { createVerifyDeliveryHandler } = await import('../api/ifood/verify-delivery.js');

function createResponse() {
  return {
    statusCode: null,
    body: null,
    sent: false,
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

function createDb(order, onOrderUpdate = async () => ({ data: null, error: null }), latestOrder = null) {
  const savedCustomer = {};
  const updatedOrderValues = {};
  const orderUpdates = [];
  const db = {
    auth: {
      getUser: async () => ({ data: { user: { id: order.driver_id } }, error: null })
    },
    from(table) {
      if (table === 'orders') {
        return {
          select() {
            return {
              eq: () => ({
                single: async () => ({ data: order, error: null }),
                maybeSingle: async () => ({ data: latestOrder, error: null })
              })
            };
          },
          update(values) {
            const filters = {};
            orderUpdates.push(values);
            const query = {
              eq(field, value) {
                filters[field] = value;
                return query;
              },
              is(field, value) {
                filters[field] = value;
                return query;
              },
              select() {
                return query;
              },
              async maybeSingle() {
                Object.assign(updatedOrderValues, values);
                return onOrderUpdate(values, filters);
              },
              then(resolve, reject) {
                return Promise.resolve({ error: null }).then(resolve, reject);
              }
            };
            return query;
          }
        };
      }

      if (table === 'clientes') {
        return {
          select() {
            return { eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) };
          },
          update(values) {
            return {
              eq: async () => {
                Object.assign(savedCustomer, values);
                return { error: null };
              }
            };
          }
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    }
  };

  return { db, savedCustomer, updatedOrderValues, orderUpdates };
}

function createRequest() {
  return {
    method: 'POST',
    headers: { authorization: 'Bearer test-token' },
    query: {},
    body: { orderId: 'local-order-1', code: '1234' }
  };
}

function createOrder(overrides = {}) {
  return {
    id: 'local-order-1',
    ifood_order_id: 'ifood-order-1',
    ifood_customer_id: 'customer-1',
    driver_id: 'driver-1',
    status: 'em_rota',
    latitude: -7.23,
    longitude: -35.87,
    ...overrides
  };
}

test('responde valid:true antes de concluir as gravações e o cálculo do repasse', async () => {
  let releaseOrderUpdate;
  const orderUpdateGate = new Promise((resolve) => {
    releaseOrderUpdate = resolve;
  });
  let orderUpdateStarted = false;
  let backgroundTask;
  let earningsCalled = false;
  const order = createOrder();
  const { db, savedCustomer, updatedOrderValues } = createDb(order, async () => {
    orderUpdateStarted = true;
    await orderUpdateGate;
    return {
      data: {
        id: order.id,
        driver_id: order.driver_id,
        latitude: order.latitude,
        longitude: order.longitude,
        route_latitude: null,
        route_longitude: null
      },
      error: null
    };
  });
  const handler = createVerifyDeliveryHandler({
    db,
    verifyCode: async () => ({ valid: true }),
    recordEarnings: async (_db, finalizedOrder) => {
      earningsCalled = true;
      assert.equal(finalizedOrder.id, order.id);
    },
    scheduleBackground: (promise) => {
      assert.equal(response.sent, true);
      backgroundTask = promise;
    }
  });
  const response = createResponse();

  await handler(createRequest(), response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { valid: true });
  assert.equal(orderUpdateStarted, true);
  assert.equal(backgroundTask instanceof Promise, true);
  assert.equal(earningsCalled, false);
  assert.deepEqual(savedCustomer, {});

  releaseOrderUpdate();
  await backgroundTask;

  assert.equal(updatedOrderValues.status, 'entregue');
  assert.equal(updatedOrderValues.delivery_code_confirmado, '1234');
  assert.equal(savedCustomer.ultimo_codigo_confirmacao, '1234');
  assert.equal(earningsCalled, true);
});

test('responde código inválido sem agendar finalização ou repasse', async () => {
  let scheduled = false;
  let earningsCalled = false;
  const { db } = createDb(createOrder());
  const handler = createVerifyDeliveryHandler({
    db,
    verifyCode: async () => ({ valid: false }),
    recordEarnings: async () => {
      earningsCalled = true;
    },
    scheduleBackground: () => {
      scheduled = true;
    }
  });
  const response = createResponse();

  await handler(createRequest(), response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { valid: false });
  assert.equal(scheduled, false);
  assert.equal(earningsCalled, false);
});

test('finaliza com segurança quando o webhook já marcou o pedido como entregue', async () => {
  let earningsCalled = false;
  const order = createOrder();
  const latestOrder = { ...order, status: 'entregue' };
  const { db, orderUpdates } = createDb(
    order,
    async () => ({ data: null, error: null }),
    latestOrder
  );
  const handler = createVerifyDeliveryHandler({
    db,
    verifyCode: async () => ({ valid: true }),
    recordEarnings: async (_db, finalizedOrder) => {
      earningsCalled = true;
      assert.equal(finalizedOrder.status, 'entregue');
    },
    scheduleBackground: (promise) => {
      backgroundTask = promise;
    }
  });
  const response = createResponse();
  let backgroundTask;

  await handler(createRequest(), response);
  await backgroundTask;

  assert.deepEqual(response.body, { valid: true });
  assert.equal(earningsCalled, true);
  assert.deepEqual(orderUpdates[1], { delivery_code_confirmado: '1234' });
});

test('mantém a validação do estado do pedido antes de consultar o iFood', async () => {
  let verificationCalled = false;
  let scheduled = false;
  const { db } = createDb(createOrder({ status: 'entregue' }));
  const handler = createVerifyDeliveryHandler({
    db,
    verifyCode: async () => {
      verificationCalled = true;
      return { valid: true };
    },
    recordEarnings: async () => {},
    scheduleBackground: () => {
      scheduled = true;
    }
  });
  const response = createResponse();

  await handler(createRequest(), response);

  assert.equal(response.statusCode, 409);
  assert.equal(verificationCalled, false);
  assert.equal(scheduled, false);
});
