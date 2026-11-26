import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const { handleRoutePlanning } = await import('./routePlanningHandler.js');

const orderId = '123e4567-e89b-42d3-a456-426614174000';
const driverId = '123e4567-e89b-42d3-a456-426614174001';

function database(role, orders) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: driverId } } }) },
    from: table => ({
      select: () => table === 'profiles'
        ? { eq: () => ({ single: async () => ({ data: { role } }) }) }
        : { in: async () => ({ data: orders }) }
    })
  };
}

function response() {
  return {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test('entregador não pode calcular pedidos de outro entregador nem geocodificar', async () => {
  const res = response();
  const db = database('driver', [{ id: orderId, status: 'em_rota', driver_id: 'outro' }]);
  await handleRoutePlanning({ headers: {}, body: { action: 'suggest_delivery_order', orderIds: [orderId] } }, res,
    { db, apiKey: 'key' });
  assert.equal(res.code, 409);
  const geo = response();
  await handleRoutePlanning({ headers: {}, body: { action: 'geocode_address', address: 'Rua A' } }, geo,
    { db, apiKey: 'key' });
  assert.equal(geo.code, 403);
});

test('agrupamento rejeita pedidos que deixaram de estar disponíveis', async () => {
  const res = response();
  const db = database('admin', [{ id: orderId, status: 'pronto', driver_id: driverId }]);
  await handleRoutePlanning({ headers: {}, body: { action: 'suggest_delivery_groups', orderIds: [orderId] } }, res,
    { db, apiKey: 'key' });
  assert.equal(res.code, 409);
});

test('entregador recebe ordem somente para os próprios pedidos em rota', async () => {
  const res = response();
  const db = database('driver', [{
    id: orderId, status: 'em_rota', driver_id: driverId,
    latitude: -7.2, longitude: -35.8
  }]);
  const fetchImpl = async () => ({ ok: true, json: async () => ({ routes: [{ summary: { distance: 500 } }] }) });
  await handleRoutePlanning({ headers: {}, body: { action: 'suggest_delivery_order', orderIds: [orderId] } }, res,
    { db, apiKey: 'key', fetchImpl });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.groups, [{ orderIds: [orderId], distance: 500 }]);
});

test('geocodificação apresenta somente resultados com coordenadas válidas', async () => {
  const res = response();
  let url;
  const fetchImpl = async input => {
    url = new URL(input);
    return { ok: true, json: async () => ({ features: [
      { geometry: { coordinates: [-35.8, -7.2] }, properties: { label: 'Rua A' } },
      { geometry: { coordinates: [500, -7] }, properties: { label: 'Inválido' } }
    ] }) };
  };
  await handleRoutePlanning({ headers: {}, body: { action: 'geocode_address', address: 'Rua A, Campina Grande' } }, res,
    { db: database('admin', []), apiKey: 'key', fetchImpl });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.results, [{ label: 'Rua A', latitude: -7.2, longitude: -35.8 }]);
  assert.equal(url.origin + url.pathname, 'https://api.heigit.org/pelias/v1/search');
  assert.equal(url.searchParams.get('boundary.country'), 'BRA');
});
