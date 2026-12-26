import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { createServer } from 'vite';

test('notificação remove entrega, ignora consultas antigas e reconcilia após reconexão', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  let renderer;
  try {
    const { default: DriverPage } = await server.ssrLoadModule('/src/pages/DriverPage.jsx');
    const { AuthProvider, useAuth } = await server.ssrLoadModule('/src/context/AuthContext.jsx');
    const { supabase } = await server.ssrLoadModule('/src/supabaseClient.js');
    const original = {
      from: supabase.from, rpc: supabase.rpc, channel: supabase.channel,
      removeChannel: supabase.removeChannel, getSession: supabase.auth.getSession,
      onAuthStateChange: supabase.auth.onAuthStateChange
    };
    const session = { access_token: 'test-token', user: { id: 'driver-1' } };
    const order = {
      id: 'order-1', display_id: '123', status: 'em_preparo', customer_name: 'Cliente Teste',
      payment_category: 'online', total_value: 10, latitude: -7.2, longitude: -35.8,
      order_items: []
    };
    const availableOrder = {
      id: 'available-order', display_id: '456', status: 'recebido',
      customer_name: 'Cliente Disponível', latitude: -7.21, longitude: -35.81,
      order_items: []
    };
    let rows = [order];
    let pendingOrderQuery;
    let holdNext = false;
    const metricsRequests = [];
    const intervals = new Map();
    let nextInterval = 0;
    globalThis.window = {
      localStorage: { getItem() { return null; } },
      setInterval(callback) { intervals.set(++nextInterval, callback); return nextInterval; },
      clearInterval(id) { intervals.delete(id); }
    };
    globalThis.fetch = async (_url, options) => {
      const body = options?.body ? JSON.parse(options.body) : {};
      if (body.action === 'get_store_metrics') {
        metricsRequests.push(body);
        return Response.json({
          metrics: body.orderIds.flatMap(orderId => {
            if (orderId === 'order-1') {
              return [{ orderId, distanceKm: 4.3, durationMinutes: 15 }];
            }
            if (orderId === 'available-order') {
              return [{ orderId, distanceKm: 8.6, durationMinutes: 21 }];
            }
            return [];
          }),
          storedCodes: []
        });
      }
      return Response.json({ pending: [], metrics: [] });
    };
    supabase.auth.getSession = async () => ({ data: { session } });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe() {} } } });
    supabase.from = table => {
      const query = {
        select() { return this; },
        eq() { return this; },
        in() { return this; },
        limit() { return this; },
        order() { return this; },
        single() { return Promise.resolve({ data: { id: 'driver-1', name: 'Ana', role: 'driver', driver_approved: true }, error: null }); },
        then(resolve, reject) {
          assert.equal(table, 'profiles');
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
      };
      return query;
    };
    let balance = 17.25;
    supabase.rpc = async name => {
      if (name === 'get_driver_orders') {
        if (holdNext) {
          holdNext = false;
          return new Promise(done => { pendingOrderQuery = done; });
        }
        return { data: rows };
      }
      if (name === 'get_driver_balances') return { data: [{ driver_id: session.user.id, balance }] };
      if (name === 'get_driver_deliveries') return { data: [
        { order_id: 'order-3', display_id: '450', valor_entrega: 7.25, concluded_at: new Date().toISOString() }
      ] };
      if (name === 'get_available_delivery_orders') return { data: [availableOrder], error: null };
      if (name === 'get_available_order_metadata') {
        return { data: [{ id: availableOrder.id, latitude: availableOrder.latitude, longitude: availableOrder.longitude }], error: null };
      }
      return { data: [], error: null };
    };
    const listeners = [];
    let statusCallback;
    const channel = {
      on(_type, filter, callback) { listeners.push({ filter, callback }); return this; },
      subscribe(callback) { statusCallback = callback; return this; }
    };
    supabase.channel = () => channel;
    supabase.removeChannel = () => {};
    function Screen() {
      const { session: currentSession, profile } = useAuth();
      return currentSession && profile ? React.createElement(DriverPage) : null;
    }
    try {
      await act(async () => { renderer = TestRenderer.create(React.createElement(AuthProvider, null, React.createElement(Screen))); });
      await act(async () => statusCallback('SUBSCRIBED'));
      const output = () => JSON.stringify(renderer.toJSON());
      const tabButton = label => renderer.root.findAllByType('button')
        .find(button => button.children.some(child => typeof child === 'string' && child.startsWith(label)));
      assert.match(output(), /Cliente Teste/);
      assert.ok(metricsRequests.some(request =>
        request.orderIds.includes('order-1')
      ), 'métricas devem ser lidas para pedido próprio ainda em preparo');
      assert.match(output(), /4,3 km/);
      assert.match(output(), /15 min/);
      assert.ok(metricsRequests.some(request =>
        request.orderIds.includes('available-order')
      ), 'métricas também devem ser lidas para pedidos disponíveis');
      const availableTab = renderer.root.findAllByType('button').find(button =>
        button.children.some(child => typeof child === 'string' && child.startsWith('Disponíveis'))
      );
      await act(async () => availableTab.props.onClick());
      assert.match(output(), /Cliente Disponível/);
      assert.match(output(), /8,6 km/);
      assert.match(output(), /21 min/);
      const activeTab = renderer.root.findAllByType('button').find(button =>
        button.children.some(child => typeof child === 'string' && child.startsWith('Entregas'))
      );
      await act(async () => activeTab.props.onClick());
      const notification = listeners.find(item => item.filter.table === 'driver_order_notifications');
      assert.equal(notification.filter.filter, 'driver_id=eq.driver-1');
      assert.match(output(), /17,25/);
      balance = 0;
      await act(async () => { notification.callback(); });
      assert.doesNotMatch(output(), /17,25/);
      await act(async () => tabButton('Finalizadas').props.onClick());
      assert.match(output(), /450/);
      assert.match(output(), /7,25/);
      await act(async () => tabButton('Entregas').props.onClick());

      holdNext = true;
      await act(async () => { notification.callback(); });
      assert.ok(pendingOrderQuery);
      rows = [];
      await act(async () => { notification.callback(); });
      assert.doesNotMatch(output(), /Cliente Teste/);
      await act(async () => { pendingOrderQuery({ data: [order], error: null }); });
      assert.doesNotMatch(output(), /Cliente Teste/);

      rows = [order];
      await act(async () => { notification.callback(); });
      assert.match(output(), /Cliente Teste/);
      await act(async () => statusCallback('CLOSED'));
      assert.match(output(), /Atualização em tempo real indisponível/);
      rows = [];
      await act(async () => { for (const callback of [...intervals.values()]) callback(); });
      assert.doesNotMatch(output(), /Cliente Teste/);
      rows = [order];
      await act(async () => { for (const callback of [...intervals.values()]) callback(); });
      assert.match(output(), /Cliente Teste/);
      rows = [];
      await act(async () => statusCallback('SUBSCRIBED'));
      assert.doesNotMatch(output(), /Cliente Teste/);
      assert.doesNotMatch(output(), /Atualização em tempo real indisponível/);
    } finally {
      if (renderer) await act(async () => renderer.unmount());
      supabase.from = original.from;
      supabase.rpc = original.rpc;
      supabase.channel = original.channel;
      supabase.removeChannel = original.removeChannel;
      supabase.auth.getSession = original.getSession;
      supabase.auth.onAuthStateChange = original.onAuthStateChange;
    }
  } finally {
    globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
    await server.close();
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
  }
});
