import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

test('lista permite cadastrar e marcar ou desmarcar uma compra', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  let renderer;
  try {
    const { default: ShoppingListPage } = await server.ssrLoadModule('/src/pages/ShoppingListPage.jsx');
    const { AuthProvider, useAuth } = await server.ssrLoadModule('/src/context/AuthContext.jsx');
    const { supabase } = await server.ssrLoadModule('/src/supabaseClient.js');
    const original = {
      from: supabase.from,
      getSession: supabase.auth.getSession,
      onAuthStateChange: supabase.auth.onAuthStateChange,
    };
    const rows = [];
    supabase.auth.getSession = async () => ({ data: { session: { user: { id: 'admin' } } } });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe() {} } } });
    supabase.from = table => {
      if (table === 'profiles') return {
        select() { return this; },
        eq() { return this; },
        single: async () => ({ data: { id: 'admin', name: 'Admin' }, error: null }),
      };
      assert.equal(table, 'shopping_list_items');
      let payload;
      let id;
      return {
        select() { return this; },
        order() { return this; },
        range: async () => ({ data: [...rows], error: null }),
        insert(value) { payload = value; return this; },
        update(value) { payload = value; return this; },
        eq(_column, value) { id = value; return this; },
        async single() {
          if (id) {
            Object.assign(rows.find(row => row.id === id), payload);
            return { data: { ...rows.find(row => row.id === id) }, error: null };
          }
          const item = { id: String(rows.length + 1), purchased: false, created_at: '2026-01-01', ...payload };
          rows.push(item);
          return { data: { ...item }, error: null };
        },
      };
    };
    function AuthenticatedPage() {
      const { profile } = useAuth();
      return profile ? React.createElement(ShoppingListPage) : null;
    }
    try {
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(MemoryRouter, null,
          React.createElement(AuthProvider, null, React.createElement(AuthenticatedPage))));
      });
      assert.match(JSON.stringify(renderer.toJSON()), /Nenhum item na lista/);
      const inputs = renderer.root.findAllByType('input');
      await act(async () => {
        inputs[0].props.onChange({ target: { value: ' Banana ' } });
        inputs[1].props.onChange({ target: { value: ' 2 kg ' } });
        inputs[2].props.onChange({ target: { value: ' Hortifruti ' } });
      });
      await act(async () => renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }));
      assert.deepEqual({ name: rows[0].name, quantity: rows[0].quantity, place: rows[0].place },
        { name: 'Banana', quantity: '2 kg', place: 'Hortifruti' });
      let itemButton = renderer.root.findByProps({ 'aria-pressed': false });
      assert.match(JSON.stringify(renderer.toJSON()), /2 kg.*Hortifruti/);
      await act(async () => itemButton.props.onClick());
      itemButton = renderer.root.findByProps({ 'aria-pressed': true });
      assert.match(JSON.stringify(renderer.toJSON()), /line-through/);
      await act(async () => {
        inputs[0].props.onChange({ target: { value: 'Leite' } });
        inputs[1].props.onChange({ target: { value: '1 L' } });
        inputs[2].props.onChange({ target: { value: 'Mercado' } });
      });
      await act(async () => renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }));
      assert.deepEqual(renderer.root.findAllByType('dd').map(node => node.children[0]), ['1', '1']);
      const itemButtons = renderer.root.findAll(node => node.type === 'button' && typeof node.props['aria-pressed'] === 'boolean');
      assert.deepEqual(itemButtons.map(node => node.props['aria-pressed']), [false, true]);
      await act(async () => itemButton.props.onClick());
      assert.deepEqual(renderer.root.findAllByType('dd').map(node => node.children[0]), ['2', '0']);
      assert.equal(rows[0].purchased, false);
    } finally {
      if (renderer) await act(async () => renderer.unmount());
      supabase.from = original.from;
      supabase.auth.getSession = original.getSession;
      supabase.auth.onAuthStateChange = original.onAuthStateChange;
    }
  } finally {
    await server.close();
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
  }
});
