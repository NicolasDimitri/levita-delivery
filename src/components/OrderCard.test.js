import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('avisa sobre coordenadas ausentes fora dos detalhes apenas em pedidos ativos', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { default: OrderCard } = await server.ssrLoadModule('/src/components/OrderCard.jsx');
    const order = {
      id: 'test-order', status: 'pronto', customer_name: 'Cliente',
      total_value: 10, payment_category: 'online', order_items: []
    };
    const render = value => renderToStaticMarkup(React.createElement(OrderCard, { order: value, drivers: [] }));
    const warning = 'Coordenadas indisponíveis; informe a localização correta em detalhes.';
    const missing = render(order);
    assert.ok(missing.indexOf(warning) >= 0);
    assert.ok(missing.indexOf(warning) < missing.indexOf('<details'));
    assert.ok(!render({ ...order, latitude: -7.2, longitude: -35.8 }).includes(warning));
    assert.ok(!render({ ...order, route_latitude: -7.2, route_longitude: -35.8 }).includes(warning));
    assert.ok(!render({ ...order, status: 'entregue' }).includes(warning));
    const inTransit = render({ ...order, status: 'em_rota' });
    assert.ok(inTransit.includes('Alterar endereço'));
    assert.ok(inTransit.includes('Alterar localização'));
  } finally {
    await server.close();
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
  }
});
