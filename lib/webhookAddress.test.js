import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { adaptWebhookRequest } from '../supabase/functions/ifood-webhook/adapter.js';

test('importação reaproveita somente a correção do último pedido com endereço e coordenadas iguais', async () => {
  process.env.VITE_SUPABASE_URL = 'https://test.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  process.env.IFOOD_CLIENT_ID = 'test-client';
  process.env.IFOOD_CLIENT_SECRET = 'test-secret';
  const previousOrsKey = process.env.ORS_API_KEY;
  process.env.ORS_API_KEY = 'route-test-key';

  const originalFetch = globalThis.fetch;
  const previous = {
    street: 'Rua das Flores', street_number: null, neighborhood: 'Centro',
    complement: null, reference: null, city: 'Campina Grande', state: 'PB',
    postal_code: '58000000', latitude: -7.23, longitude: -35.87,
    route_label: 'Rua das Flores, 123', route_latitude: -7.24, route_longitude: -35.88
  };
  let deliveryAddress;
  let inserted;
  let routeRequests = 0;
  let savedMetrics = [];
  let failPreviousLookup = false;
  let failRouteRequest = false;
  let recordedEvents = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init.method || 'GET';
    if (url.hostname === 'merchant-api.ifood.com.br') {
      if (url.pathname.includes('/authentication/')) {
        return Response.json({ accessToken: 'test-token', expiresIn: 3600 });
      }
      return Response.json({
        id: 'ifood-order', customer: { id: 'customer-1', name: 'Cliente' },
        merchant: { id: 'merchant-1' }, delivery: { deliveryAddress }, items: []
      });
    }
    if (url.hostname === 'api.heigit.org') {
      routeRequests += 1;
      if (failRouteRequest) return new Response('ORS indisponível', { status: 503 });
      return Response.json(url.pathname.includes('/matrix/')
        ? { distances: [[5700]] }
        : { routes: [{ summary: { distance: 5600, duration: 660 } }] });
    }
    if (url.hostname !== 'test.supabase.co') throw new Error('Requisição inesperada');
    if (url.pathname.endsWith('/order_store_route_metrics')) {
      if (method === 'GET') return Response.json(savedMetrics);
      if (method === 'POST') {
        const rows = JSON.parse(init.body);
        savedMetrics = [
          ...savedMetrics.filter(row => !rows.some(candidate => candidate.order_id === row.order_id)),
          ...rows
        ];
        return Response.json(rows, { status: 201 });
      }
    }
    if (url.pathname.endsWith('/rpc/claim_order_store_route_metrics')) {
      return Response.json([{ order_id: 'order-1' }]);
    }
    if (url.pathname.endsWith('/order_store_route_metric_claims')) {
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith('/webhook_events')) {
      if (method === 'GET') return Response.json(null);
      if (method === 'POST') {
        recordedEvents += 1;
        return new Response(null, { status: 201 });
      }
    }
    if (url.pathname.endsWith('/orders') && method === 'GET') {
      if (url.searchParams.has('ifood_order_id')) return Response.json(null);
      if (failPreviousLookup) return new Response('Banco indisponível', { status: 503 });
      return Response.json(previous);
    }
    if (url.pathname.endsWith('/orders') && method === 'POST') {
      inserted = JSON.parse(init.body);
      return Response.json({ id: 'order-1', ...inserted }, { status: 201 });
    }
    return new Response(null, { status: 201 });
  };

  try {
    const { default: handler } = await import('../api/ifood/webhook.js');
    async function send() {
      inserted = null;
      const body = JSON.stringify({ id: 'event-1', code: 'PLACED', orderId: 'ifood-order' });
      const signature = createHmac('sha256', 'test-secret').update(body).digest('hex');
      return adaptWebhookRequest(new Request('https://example.test', {
        method: 'POST', headers: { 'x-ifood-signature': signature }, body
      }), handler);
    }
    deliveryAddress = {
      streetName: previous.street, neighborhood: previous.neighborhood,
      city: previous.city, state: previous.state, postalCode: previous.postal_code,
      coordinates: { latitude: previous.latitude, longitude: previous.longitude }
    };
    assert.equal((await send()).status, 202);
    assert.equal(inserted.route_label, previous.route_label);
    assert.equal(inserted.latitude, previous.latitude);
    assert.equal(inserted.longitude, previous.longitude);
    assert.equal(inserted.route_latitude, previous.route_latitude);
    assert.equal(inserted.route_longitude, previous.route_longitude);
    assert.equal(routeRequests, 2);
    assert.equal(savedMetrics.length, 1);
    assert.equal(savedMetrics[0].destination_latitude, previous.route_latitude);
    assert.equal(savedMetrics[0].shortest_duration_seconds, 660);

    deliveryAddress.coordinates.longitude = -35.88;
    assert.equal((await send()).status, 202);
    assert.equal(inserted.route_label, undefined);
    assert.equal(inserted.route_latitude, undefined);
    assert.equal(inserted.longitude, -35.88);
    assert.equal(routeRequests, 4);
    assert.equal(savedMetrics[0].destination_longitude, -35.88);

    deliveryAddress.coordinates.longitude = previous.longitude;
    deliveryAddress.streetNumber = '456';
    assert.equal((await send()).status, 202);
    assert.equal(inserted.route_label, undefined);
    assert.equal(inserted.street_number, '456');
    assert.equal(routeRequests, 6);

    delete deliveryAddress.coordinates;
    assert.equal((await send()).status, 202);
    assert.equal(inserted.route_label, undefined);
    assert.equal(routeRequests, 6);

    deliveryAddress.coordinates = { latitude: -7.25, longitude: -35.89 };
    failRouteRequest = true;
    const recordsBeforeFailedRoute = recordedEvents;
    assert.equal((await send()).status, 500);
    assert.equal(inserted.latitude, -7.25);
    assert.equal(routeRequests, 7);
    assert.equal(recordedEvents, recordsBeforeFailedRoute, 'falha de rota não deve marcar o evento como processado');

    deliveryAddress.coordinates = { latitude: previous.latitude, longitude: previous.longitude };
    failPreviousLookup = true;
    assert.equal((await send()).status, 500);
    assert.equal(inserted, null);
  } finally {
    globalThis.fetch = originalFetch;
    process.env.ORS_API_KEY = previousOrsKey;
  }
});
