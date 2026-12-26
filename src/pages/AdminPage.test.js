import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { createServer } from 'vite';

test('admin atualiza métricas, aprova cadastro e reenvia pagamento sem trocar a chave', async () => {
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
    const order = {
      id: 'order-1', display_id: '123', status: 'recebido', customer_name: 'Cliente',
      created_at: new Date().toISOString(), latitude: -7.2, longitude: -35.8,
      total_value: 10, payment_category: 'online', order_items: []
    };
    let metricsSaved = false;
    let activeOrders = [order];
    const metricRequests = [];
    let backfillCalls = 0;
    let approved = false;
    let balance = 25.75;
    const paymentAttempts = [];
    const storage = new Map();
    let routeReads = 0;
    const intervals = new Map();
    let nextInterval = 0;
    globalThis.window = {
      localStorage: {
        getItem(key) { return storage.get(key) ?? null; },
        setItem(key, value) { storage.set(key, value); },
        removeItem(key) { storage.delete(key); }
      },
      setInterval(callback, delay) { intervals.set(++nextInterval, { callback, delay }); return nextInterval; },
      clearInterval(id) { intervals.delete(id); }
    };
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      if (body.action === 'backfill_store_metrics') {
        backfillCalls++;
        metricsSaved = true;
        return Response.json({ metrics: body.orderIds.map(orderId => ({ orderId })) });
      }
      assert.equal(body.action, 'get_store_metrics');
      routeReads++;
      metricRequests.push(body.orderIds);
      return Response.json({
        metrics: metricsSaved ? body.orderIds.map(orderId => ({ orderId, distanceKm: 4.3, durationMinutes: 15 })) : []
      });
    };
    supabase.auth.getSession = async () => ({ data: { session } });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe() {} } } });
    supabase.from = table => {
      const query = {
        summary: false,
        select(value) { this.summary = value === 'id, total_value'; return this; },
        eq() { return this; },
        in() { return this; },
        not() { return this; },
        neq() { return this; },
        gte() { return this; },
        lt() { return this; },
        range() { return this; },
        limit() { return this; },
        order() { return this; },
        single() { return Promise.resolve({ data: { id: 'admin-1', role: 'admin', name: 'Admin' }, error: null }); },
        then(resolve, reject) {
          const data = table === 'profiles' ? [{ id: 'new-driver', name: 'Ana', driver_approved: approved }]
            : table === 'orders' && !this.summary ? activeOrders : [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        }
      };
      return query;
    };
    supabase.rpc = async (name, args) => {
      if (name === 'approve_driver') {
        assert.deepEqual(args, { p_driver_id: 'new-driver' });
        approved = true;
      }
      if (name === 'get_driver_balances') return { data: approved ? [{ driver_id: 'new-driver', balance }] : [] };
      if (name === 'pay_driver') {
        paymentAttempts.push(args);
        balance = 0;
        if (paymentAttempts.length === 1) return { error: { message: 'Sem conexão' } };
        return { data: 'payment-id' };
      }
      return { data: { is_open: true }, error: null };
    };
    let statusCallback;
    const channel = {
      on() { return this; },
      subscribe(callback) { statusCallback = callback; return this; }
    };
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
      await act(async () => statusCallback('SUBSCRIBED'));
      const output = () => JSON.stringify(renderer.toJSON());
      assert.match(output(), /Cliente/);
      assert.doesNotMatch(output(), /4,3 km/);
      metricsSaved = true;
      const refresh = [...intervals.values()].find(interval => interval.delay === 10000);
      assert.ok(refresh, 'A lista deve atualizar mesmo com Realtime conectado');
      await act(async () => refresh.callback());
      assert.match(output(), /4,3 km/);
      assert.match(output(), /15 min/);
      assert.ok(routeReads >= 2);
      const button = text => renderer.root.findAllByType('button')
        .find(item => item.children.some(child => typeof child === 'string' && child.startsWith(text)));
      await act(async () => button('Entregadores').props.onClick());
      assert.equal(button('Ajustar saldo'), undefined);
      await act(async () => button('Aprovar cadastro').props.onClick());
      assert.equal(button('Aprovar cadastro'), undefined);
      await act(async () => button('Marcar R$ 25,75').props.onClick());
      assert.match(output(), /Saldo zerado/);
      await act(async () => button('Reenviar registro').props.onClick());
      assert.equal(paymentAttempts.length, 2);
      assert.ok(paymentAttempts[0].p_idempotency_key);
      assert.deepEqual(paymentAttempts[1], paymentAttempts[0]);
      assert.equal(storage.size, 0);
      assert.equal(button('Reenviar registro'), undefined);
      await act(async () => button('Ativos').props.onClick());
      order.created_at = new Date(Date.now() - 120000).toISOString();
      metricsSaved = false;
      await act(async () => refresh.callback());
      assert.match(output(), /pedido\(s\) antigo\(s\) sem métricas/);
      await act(async () => button('Calcular métricas antigas').props.onClick());
      assert.equal(backfillCalls, 1);
      assert.doesNotMatch(output(), /pedido\(s\) antigo\(s\) sem métricas/);
      activeOrders = Array.from({ length: 101 }, (_, index) => ({ ...order, id: `order-${index}` }));
      metricRequests.length = 0;
      await act(async () => refresh.callback());
      assert.deepEqual(metricRequests.map(ids => ids.length), [100, 1]);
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
