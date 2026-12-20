import { createHmac } from 'node:crypto';
import { adaptWebhookRequest } from './adapter.js';

const secret = 'test-secret';
Deno.env.set('VITE_SUPABASE_URL', 'https://test.supabase.co');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-key');
Deno.env.set('IFOOD_CLIENT_ID', 'test-client');
Deno.env.set('IFOOD_CLIENT_SECRET', secret);
Deno.env.set('ORS_API_KEY', 'route-test-key');

let duplicate = false;
let failLookup = false;
let simulatePlaced = false;
let simulateConcluded = false;
let simulateVerification = false;
let placedOrderExists = false;
let placedMetricsSaved = false;
let failPlacedRoute = false;
let failPlacedMetricSave = false;
let failPlacedClaim = false;
let placedCoordinatesChanged = false;
let placedRouteCalls = 0;
let placedDetailsItems: Array<Record<string, unknown>> = [];
let placedItems: Array<{ id: string; name: string; quantity: number; unit_price: number; additions: Array<unknown> }> = [];
let routeRequest: unknown;
let savedEarnings: unknown;
let cachedRoute: unknown = null;
let calls: string[] = [];

globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (simulatePlaced && url.hostname === 'api.heigit.org') {
    placedRouteCalls += 1;
    if (failPlacedRoute) return Promise.resolve(Response.json({ error: 'route unavailable' }, { status: 503 }));
    if (url.pathname.includes('/matrix/')) {
      return Promise.resolve(Response.json({ distances: [[4300]] }));
    }
    return Promise.resolve(Response.json({ routes: [{ summary: { distance: 3000, duration: 900 } }] }));
  }
  if ((simulateConcluded || simulateVerification) && url.hostname === 'api.heigit.org') {
    routeRequest = JSON.parse(String(init?.body));
    return Promise.resolve(Response.json({ routes: [{ summary: { distance: 2500.1 } }] }));
  }
  if (simulateVerification && url.hostname === 'merchant-api.ifood.com.br') {
    if (url.pathname === '/authentication/v1.0/oauth/token') {
      return Promise.resolve(Response.json({ accessToken: 'test-token', expiresIn: 3600 }));
    }
    if (url.pathname === '/order/v1.0/orders/order-1/verifyDeliveryCode') {
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    throw new Error('Unexpected iFood request');
  }
  if (simulatePlaced && url.hostname === 'merchant-api.ifood.com.br') {
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (url.pathname === '/authentication/v1.0/oauth/token') {
      return Promise.resolve(Response.json({ accessToken: 'test-token', expiresIn: 3600 }));
    }
    if (url.pathname === '/order/v1.0/orders/order-1') {
      return Promise.resolve(Response.json({
        id: 'order-1', displayId: '1', items: placedDetailsItems,
        delivery: { deliveryAddress: { latitude: -7.23, longitude: -35.87 } }
      }));
    }
    throw new Error('Unexpected iFood request');
  }
  if (url.hostname !== 'test.supabase.co') throw new Error('Unexpected network request');
  calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
  if (simulateVerification && url.pathname === '/auth/v1/user') {
    return Promise.resolve(Response.json({ id: 'driver-1' }));
  }
  if ((simulateConcluded || simulateVerification) && url.pathname.endsWith('/orders') && init?.method === 'GET') {
    return Promise.resolve(Response.json({
      id: 'local-1', status: 'em_rota', driver_id: 'driver-1',
      ifood_order_id: 'order-1', subtotal: { total: {} },
      latitude: -7.23, longitude: -35.87
    }));
  }
  if ((simulateConcluded || simulateVerification) && url.pathname.endsWith('/orders') && init?.method === 'PATCH') {
    return Promise.resolve(Response.json({
      id: 'local-1', status: 'entregue', driver_id: 'driver-1',
      latitude: -7.23, longitude: -35.87, route_latitude: -7.24, route_longitude: -35.88
    }));
  }
  if ((simulateConcluded || simulateVerification) && url.pathname.endsWith('/delivery_history')) {
    if (init?.method === 'GET') return Promise.resolve(Response.json({ id: 'history-1', valor_entrega: null }));
    if (init?.method === 'PATCH') savedEarnings = JSON.parse(String(init.body));
    return Promise.resolve(new Response(null, { status: 201 }));
  }
  if ((simulateConcluded || simulateVerification) && url.pathname.endsWith('/order_store_route_metrics')) {
    return Promise.resolve(Response.json(cachedRoute));
  }
  if (simulatePlaced && url.pathname.endsWith('/orders')) {
    if (init?.method === 'GET') {
      return Promise.resolve(Response.json(placedOrderExists ? {
        id: 'local-1', ifood_order_id: 'order-1', subtotal: { total: {} },
        latitude: placedCoordinatesChanged && url.searchParams.has('id') ? -7.25 : -7.23,
        longitude: -35.87
      } : null));
    }
    if (init?.method === 'POST') {
      placedOrderExists = true;
      placedItems = [];
      return Promise.resolve(Response.json({
        id: 'local-1', subtotal: { id: 'order-1' }, latitude: -7.23, longitude: -35.87
      }, { status: 201 }));
    }
  }
  if (simulatePlaced && url.pathname.endsWith('/order_store_route_metrics')) {
    if (init?.method === 'GET') {
      return Promise.resolve(Response.json(placedMetricsSaved ? [{
        order_id: 'local-1', origin_latitude: -7.224483, origin_longitude: -35.868339,
        destination_latitude: -7.23, destination_longitude: -35.87,
        matrix_distance_meters: 4300, shortest_distance_meters: 3000,
        shortest_duration_seconds: 900
      }] : []));
    }
    if (init?.method === 'POST') {
      if (failPlacedMetricSave) return Promise.resolve(new Response('database unavailable', { status: 503 }));
      placedMetricsSaved = true;
      return Promise.resolve(Response.json([], { status: 201 }));
    }
  }
  if (simulatePlaced && url.pathname.endsWith('/rpc/claim_order_store_route_metrics')) {
    return Promise.resolve(Response.json(failPlacedClaim ? [] : [{ order_id: 'local-1' }]));
  }
  if (simulatePlaced && url.pathname.endsWith('/order_items') && init?.method === 'POST') {
    const item = { ...JSON.parse(String(init.body)), id: `item-${placedItems.length + 1}`, additions: [] };
    placedItems.push(item);
    return Promise.resolve(Response.json(item, { status: 201 }));
  }
  if (simulatePlaced && url.pathname.endsWith('/order_item_additions') && init?.method === 'POST') {
    const addition = JSON.parse(String(init.body));
    const item = placedItems.find(candidate => candidate.id === addition.order_item_id);
    if (!item) throw new Error('Addition references a missing item');
    item.additions.push(addition);
    return Promise.resolve(new Response(null, { status: 201 }));
  }
  if (url.pathname.endsWith('/webhook_events') && init?.method === 'GET') {
    if (failLookup) return Promise.resolve(new Response('database unavailable', { status: 503 }));
    return Promise.resolve(new Response(duplicate ? '{"id":"event-1"}' : 'null', {
      headers: { 'Content-Type': 'application/json' }
    }));
  }
  return Promise.resolve(new Response(null, { status: 201 }));
};

const { default: handler } = await import('../../../api/ifood/webhook.js');
const { default: verifyHandler } = await import('../../../api/ifood/verify-delivery.js');

function request(body: string, signature = createHmac('sha256', secret).update(body).digest('hex')) {
  return new Request('https://example.test/functions/v1/ifood-webhook?token=private', {
    method: 'POST',
    headers: { 'x-ifood-signature': signature },
    body
  });
}

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

Deno.test('validates methods, signatures and JSON before accessing the database', async () => {
  calls = [];
  const get = await adaptWebhookRequest(new Request('https://example.test'), handler);
  assert(get.status === 405, 'GET must be rejected');
  const invalidSignature = await adaptWebhookRequest(request('{}', 'wrong'), handler);
  assert(invalidSignature.status === 401, 'Invalid signatures must be rejected');
  const invalidJson = await adaptWebhookRequest(request('{'), handler);
  assert(invalidJson.status === 400, 'Invalid JSON must be rejected');
  assert(calls.length === 0, 'Invalid requests must not access the database');
});

Deno.test('processes signed KEEPALIVE events and detects duplicates', async () => {
  calls = [];
  duplicate = false;
  const body = JSON.stringify({ id: 'event-1', code: 'KEEPALIVE' });
  const response = await adaptWebhookRequest(request(body), handler);
  assert(response.status === 202, 'Valid events must be accepted');
  assert(calls.filter((call) => call === 'POST /rest/v1/ifood_webhook_attempts').length === 2, 'Attempts must be recorded');
  assert(calls.includes('POST /rest/v1/webhook_events'), 'Event must be recorded for deduplication');

  calls = [];
  duplicate = true;
  const repeated = await adaptWebhookRequest(request(body), handler);
  assert(repeated.status === 202, 'Duplicate events must be accepted');
  assert(!calls.includes('POST /rest/v1/webhook_events'), 'Duplicate events must not be inserted again');
});

Deno.test('returns an error when event lookup fails', async () => {
  calls = [];
  duplicate = false;
  failLookup = true;
  try {
    const body = JSON.stringify({ id: 'event-1', code: 'KEEPALIVE' });
    const response = await adaptWebhookRequest(request(body), handler);
    assert(response.status === 500, 'Database errors must not be acknowledged as success');
  } finally {
    failLookup = false;
  }
});

Deno.test('processes a signed PLACED event through the adapter', async () => {
  calls = [];
  duplicate = false;
  placedOrderExists = false;
  placedMetricsSaved = false;
  placedRouteCalls = 0;
  simulatePlaced = true;
  try {
    const body = JSON.stringify({ id: 'event-2', code: 'PLACED', orderId: 'order-1' });
    const response = await adaptWebhookRequest(request(body), handler);
    assert(response.status === 202, 'The order event must be accepted');
    assert(calls.includes('POST /authentication/v1.0/oauth/token'), 'iFood authentication must be requested');
    assert(calls.includes('GET /order/v1.0/orders/order-1'), 'Order details must be fetched');
    assert(calls.includes('POST /rest/v1/orders'), 'The order must be created');
    assert(placedRouteCalls === 2, 'The new order must calculate matrix and directions metrics');
    assert(placedMetricsSaved, 'The new order metrics must be persisted');
    assert(calls.includes('POST /rest/v1/webhook_events'), 'The event must be recorded for deduplication');

    calls = [];
    duplicate = true;
    placedMetricsSaved = false;
    failPlacedRoute = true;
    const failedDuplicate = await adaptWebhookRequest(request(body), handler);
    assert(failedDuplicate.status === 500, 'A recorded PLACED event must not hide a missing-metric failure');
    failPlacedRoute = false;
    const repeated = await adaptWebhookRequest(request(body), handler);
    assert(repeated.status === 202, 'A duplicate PLACED event with missing metrics must retry the calculation');
    assert(placedRouteCalls === 5, 'A duplicate event without saved metrics must recalculate them');
    assert(placedMetricsSaved, 'The duplicate event must persist the missing metrics');
    assert(!calls.includes('POST /rest/v1/webhook_events'), 'A duplicate event must not be inserted again');

    calls = [];
    const repeatedWithMetrics = await adaptWebhookRequest(request(body), handler);
    assert(repeatedWithMetrics.status === 202, 'A duplicate event with saved metrics must be accepted');
    assert(placedRouteCalls === 5, 'A duplicate event must reuse persisted metrics without calling ORS again');
  } finally {
    simulatePlaced = false;
    duplicate = false;
    failPlacedRoute = false;
  }
});

Deno.test('PLACED calculation failures return 500 and a retry persists metrics before acknowledging', async () => {
  calls = [];
  duplicate = false;
  placedOrderExists = false;
  placedMetricsSaved = false;
  placedRouteCalls = 0;
  failPlacedRoute = true;
  simulatePlaced = true;
  placedDetailsItems = [
    { name: 'Pizza', quantity: 1, unitPrice: 20, options: [{ name: 'Queijo', quantity: 2, price: 3 }] },
    { name: 'Pizza', quantity: 1, unitPrice: 20, options: [{ name: 'Queijo', quantity: 2, price: 3 }] }
  ];
  const body = JSON.stringify({ id: 'event-retry-route', code: 'PLACED', orderId: 'order-1' });
  try {
    const failed = await adaptWebhookRequest(request(body), handler);
    assert(failed.status === 500, 'An ORS failure must not be acknowledged');
    assert(placedOrderExists && placedItems.length === 2, 'Items must be persisted before the ORS request');
    assert(placedItems.every(item => item.additions.length === 1), 'Each identical item must retain its addition');
    assert(!calls.includes('POST /rest/v1/webhook_events'), 'A failed event must remain retryable');
    assert(calls.includes('POST /rest/v1/ifood_webhook_attempts'), 'The failure attempt must be recorded');

    failPlacedRoute = false;
    const retried = await adaptWebhookRequest(request(body), handler);
    assert(retried.status === 202, 'The retry must be accepted after metrics are persisted');
    assert(placedMetricsSaved, 'The retry must persist the route metrics');
    assert(calls.includes('POST /rest/v1/webhook_events'), 'The retried event must be marked processed');
    duplicate = true;
    assert((await adaptWebhookRequest(request(body), handler)).status === 202, 'A subsequent duplicate must be accepted');
    assert(placedItems.length === 2 && placedItems.every(item => item.additions.length === 1), 'Retries must not duplicate items or additions');
    assert(calls.filter(call => call === 'POST /rest/v1/orders').length === 1, 'Retries must not create another order');
  } finally {
    failPlacedRoute = false;
    simulatePlaced = false;
    duplicate = false;
    placedDetailsItems = [];
  }
});

Deno.test('PLACED metric persistence failures return 500 instead of acknowledging', async () => {
  calls = [];
  duplicate = false;
  placedOrderExists = false;
  placedMetricsSaved = false;
  failPlacedMetricSave = true;
  simulatePlaced = true;
  try {
    const body = JSON.stringify({ id: 'event-retry-save', code: 'PLACED', orderId: 'order-1' });
    const failed = await adaptWebhookRequest(request(body), handler);
    assert(failed.status === 500, 'A metric upsert failure must not be acknowledged');
    assert(!calls.includes('POST /rest/v1/webhook_events'), 'A failed save must leave the event retryable');
    assert(!placedMetricsSaved, 'Metrics must not be reported as saved after an upsert failure');
  } finally {
    failPlacedMetricSave = false;
    simulatePlaced = false;
  }
});

Deno.test('PLACED waits for competing claim and retries a changed destination', async () => {
  calls = [];
  duplicate = false;
  placedOrderExists = false;
  placedMetricsSaved = false;
  failPlacedClaim = true;
  simulatePlaced = true;
  const body = JSON.stringify({ id: 'event-claim', code: 'PLACED', orderId: 'order-1' });
  try {
    const claimed = await adaptWebhookRequest(request(body), handler);
    assert(claimed.status === 500, 'An unfinished competing calculation must not be acknowledged');
    assert(!calls.includes('POST /rest/v1/webhook_events'), 'An unfinished event must not be recorded as processed');
    failPlacedClaim = false;
    placedCoordinatesChanged = true;
    const changed = await adaptWebhookRequest(request(body), handler);
    assert(changed.status === 500, 'A destination change during calculation must not be acknowledged');
    assert(!calls.includes('POST /rest/v1/webhook_events'), 'The changed destination must remain retryable');
    placedCoordinatesChanged = false;
    const retried = await adaptWebhookRequest(request(body), handler);
    assert(retried.status === 202, 'The retry may be acknowledged once saved metrics match the destination');
  } finally {
    failPlacedClaim = false;
    placedCoordinatesChanged = false;
    simulatePlaced = false;
  }
});

Deno.test('calculates the driver payout for a concluded event in the Edge runtime', async () => {
  calls = [];
  duplicate = false;
  simulateConcluded = true;
  routeRequest = undefined;
  savedEarnings = undefined;
  try {
    const body = JSON.stringify({ id: 'event-3', code: 'CONCLUDED', orderId: 'order-1' });
    const response = await adaptWebhookRequest(request(body), handler);
    assert(response.status === 202, 'The concluded event must be accepted');
    assert(JSON.stringify(routeRequest) === JSON.stringify({
      coordinates: [[-35.868339, -7.224483], [-35.88, -7.24]],
      preference: 'shortest'
    }), 'The shortest route must be requested');
    assert(JSON.stringify(savedEarnings) === JSON.stringify({
      valor_entrega: 6, route_distance_meters: 2500.1, route_error: null
    }), 'The route payout must be saved');
  } finally {
    simulateConcluded = false;
  }
});

Deno.test('confirmation uses coordinates returned by the completed order update', async () => {
  simulateVerification = true;
  routeRequest = undefined;
  savedEarnings = undefined;
  let responseStatus = 0;
  try {
    await verifyHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-token' },
      body: { orderId: 'local-1', code: '1234' }
    }, {
      status(status: number) {
        responseStatus = status;
        return { json: (body: unknown) => body };
      }
    });

    assert(responseStatus === 200, 'Confirmation must succeed');
    assert(JSON.stringify(routeRequest) === JSON.stringify({
      coordinates: [[-35.868339, -7.224483], [-35.88, -7.24]],
      preference: 'shortest'
    }), 'Payout must use the latest corrected coordinates');
    assert((savedEarnings as { valor_entrega?: number })?.valor_entrega === 6, 'Payout must be saved');
  } finally {
    simulateVerification = false;
  }
});

Deno.test('concluded event reuses cached store route for payout', async () => {
  duplicate = false;
  simulateConcluded = true;
  routeRequest = undefined;
  savedEarnings = undefined;
  cachedRoute = {
    origin_latitude: -7.224483, origin_longitude: -35.868339,
    destination_latitude: -7.24, destination_longitude: -35.88,
    matrix_distance_meters: 4300, shortest_distance_meters: 2500.1, shortest_duration_seconds: 900
  };
  try {
    const body = JSON.stringify({ id: 'event-4', code: 'CONCLUDED', orderId: 'order-1' });
    const response = await adaptWebhookRequest(request(body), handler);
    assert(response.status === 202, 'The concluded event must be accepted');
    assert(routeRequest === undefined, 'Payout must not request ORS again');
    assert((savedEarnings as { route_distance_meters?: number })?.route_distance_meters === 2500.1,
      'Payout must use the cached shortest distance');
  } finally {
    cachedRoute = null;
    simulateConcluded = false;
  }
});
