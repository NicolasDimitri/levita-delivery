import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { adaptWebhookRequest } from '../supabase/functions/ifood-webhook/adapter.js';

test('pedido e itens persistem antes de ORS; retry após falha não duplica itens', async () => {
  const env = {
    VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    IFOOD_CLIENT_ID: process.env.IFOOD_CLIENT_ID,
    IFOOD_CLIENT_SECRET: process.env.IFOOD_CLIENT_SECRET,
    ORS_API_KEY: process.env.ORS_API_KEY
  };
  const originalFetch = globalThis.fetch;
  const secret = 'webhook-route-test-secret';
  process.env.VITE_SUPABASE_URL = 'https://webhook-route-test.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.IFOOD_CLIENT_ID = 'test-client-id';
  process.env.IFOOD_CLIENT_SECRET = secret;
  process.env.ORS_API_KEY = 'test-ors-key';

  const orderId = '123e4567-e89b-42d3-a456-426614174000';
  const event = { id: 'event-route-1', code: 'PLACED', orderId: 'ifood-order-1' };
  let orderRow = null;
  let eventRecorded = false;
  let savedMetrics = [];
  let itemWrites = 0;
  let routeCalls = 0;
  let itemWritesAtFirstRouteCall = null;
  let responseStatus = 0;

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init.method || 'GET';

    if (url.hostname === 'merchant-api.ifood.com.br') {
      if (url.pathname === '/authentication/v1.0/oauth/token') {
        return Response.json({ accessToken: 'test-token', expiresIn: 3600 });
      }
      if (url.pathname === '/order/v1.0/orders/ifood-order-1') {
        return Response.json({
          id: 'ifood-order-1',
          displayId: '1590',
          merchant: { id: 'merchant-1' },
          delivery: {
            deliveryAddress: {
              streetName: 'Rua Teste',
              coordinates: { latitude: -7.23, longitude: -35.87 }
            }
          },
          total: { orderAmount: 35 },
          items: [{ name: 'Hambúrguer', quantity: 1, unitPrice: 35, options: [] }]
        });
      }
      throw new Error(`Unexpected iFood request: ${url.pathname}`);
    }

    if (url.hostname === 'api.heigit.org') {
      routeCalls += 1;
      if (itemWritesAtFirstRouteCall === null) itemWritesAtFirstRouteCall = itemWrites;
      if (routeCalls === 1) return new Response('ORS indisponível', { status: 503 });
      return Response.json(url.pathname.includes('/matrix/')
        ? { distances: [[1512.8]] }
        : { routes: [{ summary: { distance: 1393.5, duration: 252.5 } }] });
    }

    if (url.hostname !== 'webhook-route-test.supabase.co') {
      throw new Error(`Unexpected request to ${url.hostname}`);
    }

    if (url.pathname.endsWith('/webhook_events')) {
      if (method === 'GET') return Response.json(eventRecorded ? { id: event.id } : null);
      if (method === 'POST') {
        eventRecorded = true;
        return new Response(null, { status: 201 });
      }
    }
    if (url.pathname.endsWith('/ifood_webhook_attempts') && method === 'POST') {
      return new Response(null, { status: 201 });
    }
    if (url.pathname.endsWith('/orders')) {
      if (method === 'GET') return Response.json(orderRow);
      if (method === 'POST') {
        orderRow = { id: orderId, ...JSON.parse(String(init.body)) };
        return Response.json(orderRow, { status: 201 });
      }
    }
    if (url.pathname.endsWith('/order_items') && method === 'POST') {
      itemWrites += 1;
      return Response.json({
        id: '123e4567-e89b-42d3-a456-426614174001',
        ...JSON.parse(String(init.body))
      }, { status: 201 });
    }
    if (url.pathname.endsWith('/order_store_route_metrics')) {
      if (method === 'GET') return Response.json(savedMetrics);
      if (method === 'POST') {
        savedMetrics = JSON.parse(String(init.body));
        return new Response(null, { status: 201 });
      }
    }
    if (url.pathname.endsWith('/delivery_history') && method === 'GET') return Response.json([]);
    if (url.pathname.endsWith('/rpc/claim_order_store_route_metrics')) {
      return Response.json([{ order_id: orderId }]);
    }
    if (url.pathname.endsWith('/order_store_route_metric_claims') && method === 'DELETE') {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected Supabase request: ${method} ${url.pathname}`);
  };

  try {
    const { default: handler } = await import('../api/ifood/webhook.js');
    async function sendEvent() {
      const body = JSON.stringify(event);
      const signature = createHmac('sha256', secret).update(body).digest('hex');
      return adaptWebhookRequest(new Request('https://example.test/functions/v1/ifood-webhook', {
        method: 'POST',
        headers: { 'x-ifood-signature': signature },
        body
      }), handler);
    }

    const firstResponse = await sendEvent();
    responseStatus = firstResponse.status;
    assert.equal(responseStatus, 500);
    assert.equal(orderRow.id, orderId);
    assert.equal(itemWrites, 1);
    assert.equal(itemWritesAtFirstRouteCall, 1, 'item must already be saved when ORS is called');
    assert.equal(eventRecorded, false, 'failed route calculation must leave the event retryable');
    assert.deepEqual(savedMetrics, []);

    const retryResponse = await sendEvent();
    assert.equal(retryResponse.status, 202);
    assert.equal(itemWrites, 1, 'retrying the same PLC must not insert duplicate items');
    assert.equal(eventRecorded, true);
    assert.equal(savedMetrics.length, 1);
    assert.equal(savedMetrics[0].matrix_distance_meters, 1512.8);
    assert.equal(savedMetrics[0].shortest_distance_meters, 1393.5);
    assert.ok(Math.abs(savedMetrics[0].shortest_duration_seconds - 252.5) < 1e-9);
    assert.equal(routeCalls, 3, 'one failed matrix request followed by the two creation metrics requests');
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
