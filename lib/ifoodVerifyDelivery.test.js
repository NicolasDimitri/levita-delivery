import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyDeliveryCode } from './ifood.js';

test('aceita sucesso vazio ou validade booleana e rejeita respostas ambíguas', async () => {
  const originalFetch = globalThis.fetch;
  let reply;
  globalThis.fetch = async url => {
    if (String(url).includes('/authentication/')) {
      return Response.json({ accessToken: 'test-token', expiresIn: 3600 });
    }
    return reply;
  };
  try {
    reply = new Response(null, { status: 200 });
    assert.deepEqual(await verifyDeliveryCode('order-1', '1234'), { valid: true });
    reply = Response.json({ valid: false });
    assert.deepEqual(await verifyDeliveryCode('order-1', '1234'), { valid: false });
    reply = new Response('<html>unexpected</html>', { status: 200 });
    await assert.rejects(verifyDeliveryCode('order-1', '1234'), /Resposta inesperada/);
    reply = Response.json({ valid: 'false' });
    await assert.rejects(verifyDeliveryCode('order-1', '1234'), /Resposta inesperada/);
    reply = Response.json({ errorType: 'NOT_FOUND', description: 'Confirmation code is invalid' }, { status: 400 });
    assert.deepEqual(await verifyDeliveryCode('order-1', '1234'), { valid: false });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
