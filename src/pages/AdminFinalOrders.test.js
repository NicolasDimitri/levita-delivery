import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { createServer } from 'vite';

test('finalizados aparecem antes da revisão pendente e das métricas em lote', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  let renderer;
  try {
    const { default: AdminPage } = await server.ssrLoadModule('/src/pages/AdminPage.jsx');
    const { AuthProvider, useAuth } = await server.ssrLoadModule('/src/context/AuthContext.jsx');
    const { MemoryRouter } = await server.ssrLoadModule('react-router-dom');
    const { supabase } = await server.ssrLoadModule('/src/supabaseClient.js');
    const original = {
      from: supabase.from, rpc: supabase.rpc, channel: supabase.channel,
      removeChannel: supabase.removeChannel, getSession: supabase.auth.getSession,
      onAuthStateChange: supabase.auth.onAuthStateChange
    };
    const session = { access_token: 'test-token', user: { id: 'admin-1' } };
    const orders = Array.from({ length: 7 }, (_, index) => ({
      id: `order-${index}`, display_id: `100${index}`, status: 'entregue',
      customer_name: `Cliente ${index}`, latitude: -7.2, longitude: -35.8,
      fulfillment_type: 'delivery', created_at: '2026-12-30T12:00:00Z',
      total_value: 10, payment_category: 'online', order_items: []
    }));
    const pending = { ...orders[0], id: 'pending', display_id: '9999',
      customer_name: 'Revisão pendente', created_at: '2026-12-01T12:00:00Z' };
    let resolveOrders;
    let resolvePending;
    let resolveMetrics;
    const calls = [];
    globalThis.window = {
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      setInterval() { return 1; }, clearInterval() {},
      setTimeout() { return 1; }, clearTimeout() {}
    };
    globalThis.fetch = async (_url, options) => {
      calls.push(JSON.parse(options.body));
      return new Promise(resolve => { resolveMetrics = resolve; });
    };
    supabase.auth.getSession = async () => ({ data: { session } });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe() {} } } });
    supabase.from = table => {
      let finalQuery = false;
      let pendingQuery = false;
      const query = {
        select() { return this; },
        eq() { return this; },
        in(column, values) {
          if (table === 'orders' && column === 'status' && values.includes('entregue')) finalQuery = true;
          return this;
        },
        or() { pendingQuery = true; return this; },
        not() { return this; }, neq() { return this; }, gte() { return this; }, lt() { return this; },
        range() { return this; }, limit() { return this; }, order() { return this; },
        single() { return Promise.resolve({ data: { id: 'admin-1', role: 'admin' }, error: null }); },
        then(resolve, reject) {
          if (pendingQuery) return new Promise(done => { resolvePending = done; }).then(resolve, reject);
          if (finalQuery) return new Promise(done => { resolveOrders = done; }).then(resolve, reject);
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
      };
      return query;
    };
    supabase.rpc = async name => ({ data: name === 'get_driver_balances' ? [] : null, error: null });
    const channel = { on() { return this; }, subscribe() { return this; } };
    supabase.channel = () => channel;
    supabase.removeChannel = () => {};
    function Screen() {
      const { session: currentSession, profile } = useAuth();
      return currentSession && profile ? React.createElement(AdminPage) : null;
    }
    try {
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(MemoryRouter, null,
          React.createElement(AuthProvider, null, React.createElement(Screen))));
      });
      const button = renderer.root.findAllByType('button').find(item => item.children.includes('Finalizados'));
      await act(async () => button.props.onClick());
      const output = () => JSON.stringify(renderer.toJSON());
      assert.match(output(), /Carregando pedidos finalizados/);
      await act(async () => resolveOrders({ data: orders, error: null }));
      assert.match(output(), /Cliente 0/);
      assert.equal(calls.length, 0);
      await act(async () => resolvePending({ data: [pending], error: null }));
      assert.match(output(), /#9999/);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].action, 'get_store_metrics');
      assert.equal(calls[0].orderIds.length, 8);
      await act(async () => resolveMetrics(Response.json({
        metrics: orders.map(order => ({ orderId: order.id, distanceKm: 4.3, durationMinutes: 15 })),
        fees: [{ orderId: orders[0].id, amount: 5, source: 'history' }]
      })));
      assert.match(output(), /4,3 km/);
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
