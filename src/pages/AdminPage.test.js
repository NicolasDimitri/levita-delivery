import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { createServer } from 'vite';

test('admin atualiza métricas persistidas após o carregamento inicial mesmo com Realtime conectado', async () => {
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
    let routeReads = 0;
    const intervals = new Map();
    let nextInterval = 0;
    globalThis.window = {
      setInterval(callback, delay) { intervals.set(++nextInterval, { callback, delay }); return nextInterval; },
      clearInterval(id) { intervals.delete(id); }
    };
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.action, 'get_store_metrics');
      routeReads++;
      return Response.json({
        metrics: metricsSaved ? [{ orderId: order.id, distanceKm: 4.3, durationMinutes: 15 }] : []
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
          const data = table === 'orders' && !this.summary ? [order] : [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        }
      };
      return query;
    };
    supabase.rpc = async () => ({ data: { is_open: true }, error: null });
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
