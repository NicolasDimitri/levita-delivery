import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import TestRenderer, { act } from 'react-test-renderer';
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
      OrderAdjustments: (await server.ssrLoadModule('/src/components/OrderAdjustments.jsx')).default,
      AvailableOrderCard: (await server.ssrLoadModule('/src/components/AvailableOrderCard.jsx')).default,
      DeliveryCard: (await server.ssrLoadModule('/src/components/DeliveryCard.jsx')).default,
      DirectionBadge: (await server.ssrLoadModule('/src/components/DirectionBadge.jsx')).default,
      DriverOption: (await server.ssrLoadModule('/src/components/DriverOption.jsx')).default,
      supabase: (await server.ssrLoadModule('/src/supabaseClient.js')).supabase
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
    assert.match(horizontal, /<\/span><span title="Distância aproximada padrão; o tempo estimado usa a rota mais curta\." class="inline-flex[^"]*">4,3 km<\/span><span class="inline-flex[^"]*">15 min<\/span><\/div>$/);
    const vertical = renderToStaticMarkup(React.createElement(DirectionBadge, props));
    assert.match(vertical, /^<div class="flex gap-2 flex-col items-start">/);
  });
});

test('oculta as badges até a distância e a duração chegarem juntas', async () => {
  await withModules(({ DirectionBadge }) => {
    const order = { ...base, status: 'em_rota', latitude: -7.2, longitude: -35.8 };
    const render = metrics => React.createElement(DirectionBadge, { order, metrics, horizontal: true });
    let renderer;
    act(() => { renderer = TestRenderer.create(render(undefined)); });
    const output = () => JSON.stringify(renderer.toJSON());

    assert.doesNotMatch(output(), /km|min|Calculando|indisponível/);

    act(() => { renderer.update(render({ distanceKm: 4.4 })); });
    assert.doesNotMatch(output(), /4,4 km|Calculando|indisponível/);

    act(() => { renderer.update(render({ distanceKm: 5.7, shortestDistanceKm: 5.6, durationMinutes: 11 })); });
    assert.match(output(), /5,7 km/);
    assert.match(output(), /11 min/);
    assert.doesNotMatch(output(), /4,4 km|5,6 km|Tempo indisponível/);
    act(() => renderer.unmount());
  });
});

test('entregador vê direção, distância e tempo em flags compactas', async () => {
  await withModules(({ AvailableOrderCard, DeliveryCard }) => {
    const render = (component, order, props = {}) =>
      renderToStaticMarkup(React.createElement(component, { order, ...props }));
    const order = {
      ...base, status: 'em_preparo', latitude: -7.20, longitude: -35.868339,
      delivery_date_time: new Date(Date.now() + 10 * 60 * 1000).toISOString()
    };
    const available = render(AvailableOrderCard, order);
    assert.match(available, /flex-row flex-wrap/);
    assert.match(available, /Norte/);
    assert.doesNotMatch(available, /Distância indisponível|Tempo indisponível|Calculando/);
    assert.doesNotMatch(available, /[\d,]+ km|\d+ min/);
    assert.ok(!available.includes('Direção:'));
    assert.ok(!available.includes('Distância aprox.:'));
    assert.match(available, /Previsão [0-9]+:[0-9]{2}/);
    assert.match(render(DeliveryCard, { ...order, status: 'em_rota' }), /flex-row flex-wrap/);
    assert.doesNotMatch(render(DeliveryCard, { ...order, status: 'em_rota' }), /Tempo indisponível|Calculando/);
    assert.match(render(DeliveryCard, {
      ...order,
      status: 'em_rota'
    }, {
      metrics: { distanceKm: 5.6, durationMinutes: 11 },
    }), /5,6 km.*11 min/);
    assert.match(render(AvailableOrderCard, { ...order, delivery_date_time: new Date(Date.now() - 60000).toISOString() }), /Atrasado/);
    assert.match(render(AvailableOrderCard, { ...order, status: 'recebido' }), /Aceite da loja/);
    assert.match(render(AvailableOrderCard, { ...order, delivery_date_time: null }), /Previsão indisponível/);
    assert.match(render(DeliveryCard, order), /Previsão de entrega/);
    assert.match(render(DeliveryCard, { ...order, delivery_date_time: new Date(Date.now() - 61000).toISOString() }), /Atrasado 1:[0-5][0-9]/);
    assert.match(render(DeliveryCard, { ...order, delivery_date_time: null }), /Previsão indisponível/);
  });
});

test('retirada e entrega iFood ficam identificadas sem ações de entrega; repasse aparece sem inventar valor', async () => {
  await withModules(({ OrderCard, DeliveryCard }) => {
    const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
    const pickup = render(OrderCard, { order: { ...base, status: 'pronto', fulfillment_type: 'pickup' } });
    assert.match(pickup, /Retirada no balcão/);
    assert.doesNotMatch(pickup, /Aguardando entregador|Direção indisponível|Bairro não informado|Repasse/);
    const external = render(OrderCard, { order: { ...base, status: 'pronto', fulfillment_type: 'external' } });
    assert.match(external, /Entrega pelo iFood/);
    assert.doesNotMatch(external, /Aguardando entregador/);

    const delivery = { ...base, status: 'pronto', fulfillment_type: 'delivery' };
    assert.match(render(OrderCard, { order: delivery, fee: { amount: 7, source: 'history' } }), /Repasse da entrega: <strong>7,00<\/strong>.*registrado/);
    assert.match(render(OrderCard, { order: delivery, fee: null }), /Repasse da entrega: pendente/);
    assert.doesNotMatch(render(OrderCard, { order: delivery }), /Repasse/);

    const card = render(DeliveryCard, {
      order: { ...delivery, status: 'em_rota', payment_category: 'dinheiro', total_value: 50, payment_raw: { pending: 0 }, latitude: -7.2, longitude: -35.8 },
      navigationApp: 'google-maps', fee: { amount: 6, source: 'estimate' }
    });
    assert.match(card, /NADA A COBRAR/);
    assert.match(card, /estimado/);
    assert.match(card, /google\.com\/maps\/dir\/\?api=1&amp;destination=-7\.2%2C-35\.8/);
  });
});

test('atribuir entregador envia pedido autenticado e mostra erro sem fechar o seletor', async () => {
  await withModules(async ({ OrderDetails, DriverOption, supabase }) => {
    const previousDocument = globalThis.document;
    const previousFetch = globalThis.fetch;
    const originalGetSession = supabase.auth.getSession;
    const originalFrom = supabase.from;
    let renderer;
    const requests = [];
    let changed = 0;
    try {
      globalThis.document = {
        body: { style: {} },
        addEventListener() {},
        removeEventListener() {},
        querySelector() { return null; }
      };
      supabase.auth.getSession = async () => ({ data: { session: { access_token: 'test-token' } } });
      supabase.from = () => { throw new Error('Detalhes não devem consultar o banco ao abrir'); };
      globalThis.fetch = async (url, options) => {
        requests.push({ url, options });
        return requests.length === 1
          ? Response.json({ error: 'Limite de pedidos atingido' }, { status: 409 })
          : Response.json({ ok: true });
      };
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(OrderDetails, {
          order: base, drivers: [{ id: 'driver-1', name: 'Ana' }], onClose() {}, onChanged() { changed++; }
        }));
      });
      const assignButton = renderer.root.findAllByType('button')
        .find(button => button.children.includes('Atribuir entregador'));
      assert.ok(assignButton);
      assert.equal(requests.length, 0);
      await act(async () => assignButton.props.onClick());
      await act(async () => renderer.root.findByType(DriverOption).findByType('button').props.onClick());
      assert.equal(requests[0].url, '/api/ifood/assign-driver');
      assert.equal(requests[0].options.method, 'POST');
      assert.equal(requests[0].options.headers.Authorization, 'Bearer test-token');
      assert.deepEqual(JSON.parse(requests[0].options.body), { orderId: base.id, driverId: 'driver-1' });
      assert.match(JSON.stringify(renderer.toJSON()), /Limite de pedidos atingido/);
      assert.equal(changed, 0);
      await act(async () => renderer.root.findByType(DriverOption).findByType('button').props.onClick());
      assert.equal(changed, 1);
      assert.equal(renderer.root.findAllByType(DriverOption).length, 0);
    } finally {
      if (renderer) await act(async () => renderer.unmount());
      supabase.auth.getSession = originalGetSession;
      supabase.from = originalFrom;
      globalThis.document = previousDocument;
      globalThis.fetch = previousFetch;
    }
  });
});

test('cronômetro do entregador atualiza as cores antes do despacho e conta o atraso', async () => {
  await withModules(async ({ DeliveryCard }) => {
    const originalNow = Date.now;
    const originalSetInterval = globalThis.setInterval;
    const originalClearInterval = globalThis.clearInterval;
    let renderer;
    let tick;
    let now = Date.parse('2026-12-16T12:29:59Z');
    try {
      Date.now = () => now;
      globalThis.setInterval = callback => { tick = callback; return 1; };
      globalThis.clearInterval = () => {};
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(DeliveryCard, {
          order: {
            ...base, status: 'em_preparo',
            order_created_at: '2026-12-16T12:00:00Z',
            delivery_date_time: '2026-12-16T13:00:00Z'
          }
        }));
      });
      const output = () => JSON.stringify(renderer.toJSON());
      assert.match(output(), /Previsão de entrega/);
      assert.match(output(), /bg-blue-50 border-blue-200 text-blue-700/);
      assert.match(output(), /30:01/);
      for (const [time, color, text] of [
        ['2026-12-16T12:30:00Z', 'bg-amber-50 border-amber-200 text-amber-700', '30:00'],
        ['2026-12-16T12:45:00Z', 'bg-red-50 border-red-200 text-red-700', '15:00'],
        ['2026-12-16T13:01:07Z', 'bg-red-50 border-red-200 text-red-700', 'Atrasado 1:07']
      ]) {
        now = Date.parse(time);
        await act(async () => tick());
        assert.ok(output().includes(color));
        assert.ok(output().includes(text));
      }
    } finally {
      if (renderer) await act(async () => renderer.unmount());
      Date.now = originalNow;
      globalThis.setInterval = originalSetInterval;
      globalThis.clearInterval = originalClearInterval;
    }
  });
});

test('cards do entregador abrem detalhes carregados, mantêm ações e devolvem o foco', async () => {
  await withModules(async ({ AvailableOrderCard, DeliveryCard, supabase }) => {
    const previousDocument = globalThis.document;
    const previousWindow = globalThis.window;
    const previousFetch = globalThis.fetch;
    const originalRpc = supabase.rpc;
    const originalGetSession = supabase.auth.getSession;
    const keyHandlers = new Map();
    let restoredFocus = 0;
    let modalFocus = 0;
    const opener = { isConnected: true, focus() { restoredFocus++; } };
    const closeButton = { offsetParent: {}, focus() { modalFocus++; } };
    const panel = {
      querySelector() { return closeButton; },
      querySelectorAll() { return [closeButton]; },
      contains(element) { return element === closeButton; },
      focus() {}
    };
    globalThis.document = {
      activeElement: opener,
      body: { style: { overflow: 'auto' } },
      addEventListener(name, handler) { keyHandlers.set(name, handler); },
      removeEventListener(name) { keyHandlers.delete(name); }
    };
    globalThis.window = { setInterval() { return 1; }, clearInterval() {} };
    let apiCalls = 0;
    let acceptCalls = 0;
    supabase.auth.getSession = async () => ({ data: { session: { access_token: 'test-token' } } });
    supabase.rpc = async (name, args) => {
      assert.equal(name, 'accept_delivery_order');
      assert.deepEqual(args, { p_order_id: base.id });
      acceptCalls++;
      return { error: null };
    };
    globalThis.fetch = async () => { apiCalls++; return Response.json({ hasStoredCode: false }); };
    const createNodeMock = element => {
      if (element.props.role === 'dialog') return panel;
      if (element.props['aria-label']?.startsWith('Abrir detalhes do pedido')) return opener;
      return null;
    };
    const order = {
      ...base, status: 'em_rota', street: 'Rua A', street_number: '10', neighborhood: 'Centro',
      city: 'Campina Grande', state: 'PB', postal_code: '58000', complement: 'Sala 1',
      reference: 'Próximo à praça', manual_navigation_address: 'Local corrigido',
      benefits_value: 5, benefits_raw: []
    };
    let renderer;
    let confirmed = 0;
    let confirmationArguments;
    let accepted = 0;
    const findButton = label => renderer.root.findAllByType('button')
      .find(button => button.props['aria-label'] === label || button.children.includes(label));
    try {
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(DeliveryCard, {
          order,
          navigationApp: 'waze',
          hasStoredCode: true,
          storedCodeCredential: 'opaque-snapshot',
          onConfirmDelivery(...args) { confirmed++; confirmationArguments = args; }
        }), { createNodeMock });
      });
      const beforeOpen = apiCalls;
      assert.ok(findButton('Confirmar entrega'));
      assert.match(JSON.stringify(renderer.toJSON()), /Código salvo/);
      assert.ok(renderer.root.findAllByType('a').some(link => link.children.join('').startsWith('Iniciar rota')));
      assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /Ver mais detalhes/);
      await act(async () => findButton('Abrir detalhes do pedido #4640').props.onClick());
      assert.equal(apiCalls, beforeOpen);
      assert.equal(renderer.root.findByProps({ role: 'dialog' }).props['aria-modal'], 'true');
      const detail = JSON.stringify(renderer.toJSON());
      for (const text of ['Local corrigido', 'Rua A, 10', 'Campina Grande', 'Sala 1', 'Próximo à praça', 'Pizza', 'Total de descontos']) {
        assert.ok(detail.includes(text), text);
      }
      assert.equal(renderer.root.findAllByType('li')[0].children.join(''), '2x Pizza');
      assert.equal(document.body.style.overflow, 'hidden');
      assert.equal(modalFocus, 1);
      let prevented = false;
      keyHandlers.get('keydown')({ key: 'Tab', shiftKey: false, preventDefault() { prevented = true; } });
      assert.equal(prevented, true);
      await act(async () => keyHandlers.get('keydown')({ key: 'Escape', stopPropagation() {} }));
      assert.equal(renderer.root.findAllByProps({ role: 'dialog' }).length, 0);
      assert.equal(document.body.style.overflow, 'auto');
      assert.equal(restoredFocus, 1);
      await act(async () => findButton('Telefone indisponível ou expirado. Use o chat do iFood.').props.onClick());
      assert.equal(renderer.root.findAllByProps({ role: 'dialog' }).length, 0);
      await act(async () => findButton('Confirmar entrega').props.onClick());
      assert.equal(confirmed, 1);
      assert.deepEqual(confirmationArguments, [order, true, 'opaque-snapshot']);
      assert.equal(renderer.root.findAllByProps({ role: 'dialog' }).length, 0);
      await act(async () => findButton('Abrir detalhes do pedido #4640').props.onClick());
      await act(async () => renderer.update(React.createElement(DeliveryCard, {
        order: { ...order, complement: 'Sala 2' }, navigationApp: 'waze', onConfirmDelivery() { confirmed++; }
      })));
      assert.match(JSON.stringify(renderer.toJSON()), /Sala 2/);
      const backdrop = renderer.root.findAll(node => typeof node.props.onMouseDown === 'function')[0];
      await act(async () => backdrop.props.onMouseDown({ target: backdrop, currentTarget: backdrop }));
      assert.equal(renderer.root.findAllByProps({ role: 'dialog' }).length, 0);
      await act(async () => renderer.unmount());

      await act(async () => {
        renderer = TestRenderer.create(React.createElement(AvailableOrderCard, {
          order, onAccepted() { accepted++; }
        }), { createNodeMock });
      });
      await act(async () => findButton('Abrir detalhes do pedido #4640').props.onClick());
      assert.match(JSON.stringify(renderer.toJSON()), /Pizza/);
      await act(async () => findButton('Fechar detalhes do pedido').props.onClick());
      await act(async () => findButton('Aceitar entrega').props.onClick());
      assert.equal(acceptCalls, 1);
      assert.equal(accepted, 1);
      assert.equal(renderer.root.findAllByProps({ role: 'dialog' }).length, 0);
    } finally {
      if (renderer) await act(async () => renderer.unmount());
      supabase.rpc = originalRpc;
      supabase.auth.getSession = originalGetSession;
      globalThis.document = previousDocument;
      globalThis.window = previousWindow;
      globalThis.fetch = previousFetch;
    }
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
    assert.match(html, /flex-row flex-wrap/);
    assert.doesNotMatch(html, /Distância indisponível|Tempo indisponível|Calculando/);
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
    assert.doesNotMatch(withCoordinates, /Distância indisponível/);
    assert.doesNotMatch(withCoordinates, /[\d,]+ km/);
    assert.ok(!withCoordinates.includes('Direção:'));
    assert.ok(!withCoordinates.includes('Distância aprox.:'));

    const withMetrics = renderToStaticMarkup(React.createElement(OrderCard, {
      order: { ...base, status: 'entregue', latitude: -7.2, longitude: -35.8 },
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

test('detalhes não oferecem cálculo manual de métricas para pedidos novos ou antigos', async () => {
  await withModules(({ OrderDetails }) => {
    const render = order => renderToStaticMarkup(React.createElement(OrderDetails, {
      order, drivers: [], onClose() {}
    }));
    const order = {
      ...base, status: 'pronto', latitude: -7.2, longitude: -35.8,
      created_at: new Date(Date.now() - 30_000).toISOString()
    };
    assert.doesNotMatch(render(order), /Calcular métricas|Calculando métricas/);
    assert.doesNotMatch(render({
      ...order, created_at: new Date(Date.now() - 61_000).toISOString()
    }), /Calcular métricas|Calculando métricas/);
  });
});

test('administrador revisa confirmação com justificativa e ciente do bloqueio de repasse', async () => {
    await withModules(async ({ OrderAdjustments, OrderCard, supabase }) => {
      const originalRpc = supabase.rpc;
      const originalFrom = supabase.from;
      const calls = [];
      let changed = 0;
      let stale = true;
      let renderer;
      const order = { ...base, status: 'em_rota', delivery_verification_token: 'token-1',
        delivery_verification_driver_id: 'driver-1' };
      try {
        supabase.rpc = async (name, args) => {
          calls.push({ name, args });
          return { error: stale ? { message: 'A verificação mudou.' } : null };
        };
        supabase.from = () => ({
          select() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; },
          async maybeSingle() { return { data: { reason: 'Confirmado com a loja', resolved_by: 'admin', resolved_at: '2026-12-01T10:00:00Z' }, error: null }; }
        });
        assert.match(renderToStaticMarkup(React.createElement(OrderCard, { order })), /pendente de revisão/);
        await act(async () => {
          renderer = TestRenderer.create(React.createElement(OrderAdjustments, {
            order, drivers: [{ id: 'driver-1', name: 'Ana' }], onChanged() { changed++; }
          }));
        });
        const button = text => renderer.root.findAllByType('button').find(item => item.children.includes(text));
        await act(async () => button('Revisar confirmação incerta').props.onClick());
        assert.match(JSON.stringify(renderer.toJSON()), /não confirma entrega/);
        assert.equal(button('Registrar revisão').props.disabled, true);
        await act(async () => renderer.root.findByType('textarea').props.onChange({ target: { value: 'Confirmado com a loja' } }));
        await act(async () => renderer.root.findByType('input').props.onChange({ target: { checked: true } }));
        await act(async () => button('Registrar revisão').props.onClick());
        assert.match(JSON.stringify(renderer.toJSON()), /A verificação mudou/);
        assert.equal(changed, 0);
        stale = false;
        await act(async () => button('Registrar revisão').props.onClick());
        assert.deepEqual(calls, Array(2).fill({ name: 'resolve_uncertain_delivery_verification', args: {
          p_order_id: order.id, p_expected_token: 'token-1', p_reason: 'Confirmado com a loja'
        } }));
        assert.equal(changed, 1);
        await act(async () => renderer.update(React.createElement(OrderAdjustments, {
          order: { ...order, delivery_verification_token: null, delivery_credit_manual_required: true }, drivers: []
        })));
        assert.match(JSON.stringify(renderer.toJSON()), /repasse automático permanece bloqueado/);
        assert.match(JSON.stringify(renderer.toJSON()), /Confirmado com a loja/);
      } finally {
        if (renderer) await act(async () => renderer.unmount());
        supabase.rpc = originalRpc;
        supabase.from = originalFrom;
      }
  });
});
