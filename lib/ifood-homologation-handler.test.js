import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const fetchCalls = [];
let hoursResponse;

mock.module('./supabaseAdmin.js', {
  namedExports: {
    supabaseAdmin: {
      auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } }, error: null }) },
      from: () => ({
        select: () => ({ eq: () => ({ single: async () => ({ data: { role: 'admin' }, error: null }) }) })
      })
    }
  }
});
mock.module('./ifood-homologation.js', {
  namedExports: {
    getHomologationMerchantIds: () => ['store-1'],
    ifoodHomologationFetch: async (path, options = {}) => {
      fetchCalls.push({ path, method: options.method || 'GET' });
      if ((options.method || 'GET') === 'GET') return hoursResponse();
      return { ok: true };
    }
  }
});

const { default: handler } = await import('./ifood-homologation-handler.js');

function response() {
  return {
    statusCode: 200,
    body: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

const current = [
  { dayOfWeek: 'MONDAY', start: '10:00:00', duration: 600 },
  { dayOfWeek: 'SATURDAY', start: '10:00:00', duration: 300 }
];
const request = body => ({
  method: 'POST',
  headers: { authorization: 'Bearer token' },
  body: { homologation: true, action: 'set-hours', merchantId: 'store-1', shifts: [current[0]], ...body }
});

async function withFlag(value, fn) {
  const previous = process.env.IFOOD_HOMOLOGATION_ENABLED;
  if (value === undefined) delete process.env.IFOOD_HOMOLOGATION_ENABLED;
  else process.env.IFOOD_HOMOLOGATION_ENABLED = value;
  fetchCalls.length = 0;
  try { await fn(); } finally {
    if (previous === undefined) delete process.env.IFOOD_HOMOLOGATION_ENABLED;
    else process.env.IFOOD_HOMOLOGATION_ENABLED = previous;
  }
}

test('gestão da loja fica indisponível sem a flag explícita do ambiente de testes', async () => {
  for (const value of [undefined, 'false', '1']) {
    await withFlag(value, async () => {
      const res = response();
      await handler(request({ baseShifts: current }), res);
      assert.equal(res.statusCode, 404);
      assert.equal(fetchCalls.length, 0);
    });
  }
});

test('horários só são gravados quando a leitura atual confere com a base da tela', async () => {
  await withFlag('true', async () => {
    hoursResponse = async () => { throw new Error('timeout'); };
    let res = response();
    await handler(request({ baseShifts: current }), res);
    assert.equal(res.statusCode, 502);
    assert.deepEqual(fetchCalls.map(call => call.method), ['GET']);

    fetchCalls.length = 0;
    res = response();
    await handler(request({}), res);
    assert.equal(res.statusCode, 400);
    assert.equal(fetchCalls.length, 0);

    hoursResponse = async () => ({ shifts: current });
    fetchCalls.length = 0;
    res = response();
    await handler(request({ baseShifts: [] }), res);
    assert.equal(res.statusCode, 409);
    assert.deepEqual(fetchCalls.map(call => call.method), ['GET']);

    fetchCalls.length = 0;
    res = response();
    await handler(request({ baseShifts: [...current].reverse() }), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(fetchCalls.map(call => call.method), ['GET', 'PUT']);
  });
});
