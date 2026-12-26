import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

function textContent(node) {
  return node.children.map(child => typeof child === 'string' ? child : textContent(child)).join(' ');
}

test('visão geral mostra caixa e cartões reais sem tratar gastos como saldo', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  let renderer;
  try {
    const { default: ExpensesPage } = await server.ssrLoadModule('/src/pages/ExpensesPage.jsx');
    const { AuthProvider } = await server.ssrLoadModule('/src/context/AuthContext.jsx');
    const { supabase } = await server.ssrLoadModule('/src/supabaseClient.js');
    const original = {
      from: supabase.from,
      rpc: supabase.rpc,
      channel: supabase.channel,
      removeChannel: supabase.removeChannel,
      getSession: supabase.auth.getSession,
      onAuthStateChange: supabase.auth.onAuthStateChange,
    };
    const expenses = [
      { id: 'real-card', payment_method: 'mercado_pago', amount: 125, category: 'pessoal', purchase_date: '2026-12-17', created_at: '2026-12-17T12:00:00Z' },
      { id: 'legacy-card', payment_method: 'business', amount: 500, category: 'pessoal', purchase_date: '2026-12-16', created_at: '2026-12-16T12:00:00Z' },
    ];
    const payments = [];
    const emptyResult = { data: [], count: 0, error: null };
    const queryResult = data => ({
      select() { return this; },
      eq() { return this; },
      order() { return this; },
      range() { return Promise.resolve({ data, count: data.length, error: null }); },
      single() { return Promise.resolve({ data: { id: 'admin', name: 'Admin', role: 'admin' }, error: null }); },
    });
    supabase.auth.getSession = async () => ({ data: { session: { user: { id: 'admin' } } } });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe() {} } } });
    supabase.from = table => queryResult(table === 'expenses' ? expenses : table === 'payments' ? payments : []);
    supabase.rpc = () => ({
      order() { return this; },
      range() { return Promise.resolve(emptyResult); },
    });
    supabase.channel = () => ({
      on() { return this; },
      subscribe() { return this; },
    });
    supabase.removeChannel = () => {};
    try {
      await act(async () => {
        renderer = TestRenderer.create(
          React.createElement(MemoryRouter, null,
            React.createElement(AuthProvider, null, React.createElement(ExpensesPage))
          )
        );
      });
      const output = JSON.stringify(renderer.toJSON());
      const heroNode = renderer.root.findByProps({ 'aria-label': 'Saldo total e saldo em caixa' });
      const hero = textContent(heroNode);
      assert.match(hero, /Saldo total · Saldo em caixa/);
      assert.match(hero, /Saldo não registrado/);
      assert.match(hero, /Dinheiro em caixa/);
      assert.match(hero, /Mercado Pago/);
      assert.doesNotMatch(hero, /Business|Gastos registrados/);
      assert.match(output, /Limite disponível nos cartões/);
      assert.match(output, /Contas a pagar na semana/);
      assert.match(output, /Repasse estimado da semana/);
      assert.match(output, /Movimentações recentes/);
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
    await server.close();
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
  }
});
