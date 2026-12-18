import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

async function withModules(fn) {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  try {
    await fn({
      OrderCard: (await server.ssrLoadModule('/src/components/OrderCard.jsx')).default,
      OrderDetails: (await server.ssrLoadModule('/src/components/OrderDetails.jsx')).default,
      AvailableOrderCard: (await server.ssrLoadModule('/src/components/AvailableOrderCard.jsx')).default,
      DeliveryCard: (await server.ssrLoadModule('/src/components/DeliveryCard.jsx')).default,
      DirectionBadge: (await server.ssrLoadModule('/src/components/DirectionBadge.jsx')).default
    });

  } finally {
    await server.close();
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
  }
}

const base = {
  id: 'test-order', display_id: '4640', status: 'recebido', customer_name: 'Nicolas Dimitri',
  neighborhood: 'Centro', total_value: 10, payment_category: 'online',
  created_at: new Date().toISOString(),
  order_items: [{ id: 'i1', quantity: 2, name: 'Pizza' }]
};

test('flags horizontais compartilham alinhamento e tooltip sem alterar o layout vertical', async () => {
  await withModules(({ DirectionBadge }) => {
    const props = { order: base, metrics: { distanceKm: 4.3, durationMinutes: 15 } };
    const horizontal = renderToStaticMarkup(React.createElement(DirectionBadge, { ...props, horizontal: true }));
    assert.match(horizontal, /^<div class="flex gap-2 flex-row flex-wrap items-center">/);
    assert.match(horizontal, /<\/span><span title="Distância aproximada de rota desde a loja\." class="inline-flex[^"]*">4,3 km<\/span><span class="inline-flex[^"]*">15 min<\/span><\/div>$/);
    const vertical = renderToStaticMarkup(React.createElement(DirectionBadge, props));
    assert.match(vertical, /^<div class="flex gap-2 flex-col items-start">/);
  });
});

test('entregador vê direção, distância e tempo em flags compactas', async () => {
  await withModules(({ AvailableOrderCard, DeliveryCard }) => {
    const render = (component, order) => renderToStaticMarkup(React.createElement(component, { order }));
    const order = {
      ...base, status: 'em_preparo', latitude: -7.20, longitude: -35.868339,
      delivery_date_time: new Date(Date.now() + 10 * 60 * 1000).toISOString()
    };
    const available = render(AvailableOrderCard, order);
    assert.match(available, /flex-row flex-wrap/);
    assert.match(available, /Norte/);
    assert.match(available, /km/);
    assert.ok(!available.includes('Direção:'));
    assert.ok(!available.includes('Distância aprox.:'));
    assert.match(available, /Previsão [0-9]+:[0-9]{2}/);
    assert.match(render(DeliveryCard, order), /flex-row flex-wrap/);
    assert.match(render(AvailableOrderCard, { ...order, delivery_date_time: new Date(Date.now() - 60000).toISOString() }), /Atrasado/);
    assert.match(render(AvailableOrderCard, { ...order, status: 'recebido' }), /Aceite da loja/);
    assert.match(render(AvailableOrderCard, { ...order, delivery_date_time: null }), /Previsão indisponível/);
    assert.match(render(DeliveryCard, order), /Previsão de entrega/);
    assert.match(render(DeliveryCard, { ...order, delivery_date_time: new Date(Date.now() - 61000).toISOString() }), /Atrasado 1:[0-5][0-9]/);
    assert.match(render(DeliveryCard, { ...order, delivery_date_time: null }), /Previsão indisponível/);
  });

});

test('detalhes permitem atribuição e exibem histórico pré-carregado; finalizados têm cores distintas', async () => {
  await withModules(({ OrderCard, OrderDetails }) => {
    const renderDetail = order => renderToStaticMarkup(React.createElement(OrderDetails, { order, drivers: [], onClose() {} }));
    const html = renderDetail({
      ...base, order_driver_acceptances: [
        { accepted_at: base.created_at, driver_name: 'Ana', assignment_type: 'assigned' }
      ]
    });
    assert.match(html, /Atribuir entregador/);
    assert.match(html, /Entregador atribuído: Ana/);
    assert.doesNotMatch(renderDetail({ ...base, driver_id: 'driver' }), />Atribuir entregador</);
    const renderCard = status => renderToStaticMarkup(React.createElement(OrderCard, { order: { ...base, status }, drivers: [] }));
    assert.match(renderCard('cancelado'), /bg-\[#FDE7E4\] text-\[#B42318\][^>]*>Cancelado/);
    assert.match(renderCard('entregue'), /bg-\[#E3F4EA\] text-\[#0F6B3C\][^>]*>Concluído/);
  });
});

test('card compacto é clicável e mostra apenas o resumo', async () => {
  await withModules(({ OrderCard }) => {
    const html = renderToStaticMarkup(React.createElement(OrderCard, { order: base, drivers: [] }));
    assert.ok(html.includes('aria-label="Abrir detalhes do pedido #4640"'));
    assert.ok(html.includes('Nicolas D.'));
    assert.ok(html.includes('Centro · 2 itens'));
    assert.ok(html.indexOf('Direção indisponível') < html.indexOf('Centro · 2 itens'));
    assert.match(html, /flex-row flex-wrap[^"]*">.*Direção indisponível.*Distância indisponível.*Tempo indisponível/);
    assert.ok(html.includes('Distância indisponível'));
    assert.ok(html.includes('Tempo indisponível'));
    assert.ok(html.includes('Aguardando entregador'));
    assert.ok(html.includes('>Aceitar<'));
    assert.ok(!html.includes('Cancelar pedido'));
    assert.ok(!html.includes('Detalhes e outras ações'));
    const ready = renderToStaticMarkup(React.createElement(OrderCard, { order: { ...base, status: 'pronto' }, drivers: [] }));
    assert.ok(!ready.includes('>Aceitar<') && !ready.includes('>Pronto<'));
    const withCoordinates = renderToStaticMarkup(React.createElement(OrderCard, {
      order: { ...base, latitude: -7.20, longitude: -35.868339 }, drivers: []
    }));
    assert.match(withCoordinates, /Norte/);
    assert.match(withCoordinates, /km/);
    assert.ok(!withCoordinates.includes('Direção:'));
    assert.ok(!withCoordinates.includes('Distância aprox.:'));

    const withMetrics = renderToStaticMarkup(React.createElement(OrderCard, {
      order: { ...base, latitude: -7.2, longitude: -35.8 },
      metrics: { distanceKm: 4.3, durationMinutes: 15 },
      drivers: []
    }));
    assert.match(withMetrics, /4,3 km/);
    assert.match(withMetrics, /15 min/);
  });
});

test('detalhes avisam coordenadas ausentes só em pedidos ativos e permitem alterar localização', async () => {
  await withModules(({ OrderDetails }) => {
    const render = value => renderToStaticMarkup(React.createElement(OrderDetails, { order: value, drivers: [], onClose() {} }));
    const warning = 'Coordenadas indisponíveis; informe a localização correta em detalhes.';
    const order = { ...base, status: 'pronto' };
    assert.ok(render(order).includes(warning));
    assert.ok(!render({ ...order, latitude: -7.2, longitude: -35.8 }).includes(warning));
    assert.ok(!render({ ...order, route_latitude: -7.2, route_longitude: -35.8 }).includes(warning));
    assert.ok(!render({ ...order, status: 'entregue' }).includes(warning));
    const inTransit = render({ ...order, status: 'em_rota' });
    assert.ok(inTransit.includes('Alterar endereço'));
    assert.ok(inTransit.includes('Alterar localização'));
    assert.ok(render(base).includes('role="dialog"'));
  });
});
