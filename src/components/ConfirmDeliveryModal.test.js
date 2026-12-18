import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import TestRenderer, { act } from 'react-test-renderer';
import { createServer } from 'vite';

test('interface não oferece fechar até a finalização e permite retentar após falha', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { DeliveryConfirmationProgress } = await server.ssrLoadModule('/src/components/ConfirmDeliveryModal.jsx');
    const render = phase => renderToStaticMarkup(React.createElement(DeliveryConfirmationProgress, {
      phase, onRetry() {}, onCheck() {}, onClose() {}
    }));
    for (const phase of ['confirmed', 'finalizing']) {
      const html = render(phase);
      assert.match(html, /Código confirmado pelo iFood/);
      assert.match(html, /Finalizando entrega e repasse/);
      assert.doesNotMatch(html, />Fechar</);
      assert.doesNotMatch(html, /concluída com sucesso/);
    }
    const failed = render('failed');
    assert.match(failed, /Tentar novamente/);
    assert.doesNotMatch(failed, />Fechar</);
    const complete = render('complete');
    assert.match(complete, /Entrega concluída com sucesso/);
    assert.match(complete, />Fechar</);
    const uncertain = render('uncertain');
    assert.match(uncertain, /Verificar situação/);
    assert.doesNotMatch(uncertain, /Código confirmado/);
    assert.doesNotMatch(uncertain, />Fechar</);
  } finally {
    await server.close();
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
  }
});

test('confirmação aparece antes da finalização e falha pode ser retomada sem repetir iFood', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  let renderer;
  try {
    const { default: ConfirmDeliveryModal } = await server.ssrLoadModule('/src/components/ConfirmDeliveryModal.jsx');
    const { supabase } = await server.ssrLoadModule('/src/supabaseClient.js');
    const originalGetSession = supabase.auth.getSession;
    supabase.auth.getSession = async () => ({ data: { session: { access_token: 'test-token' } } });
    const frames = new Map();
    const timers = new Map();
    let id = 0;
    globalThis.window = {
      requestAnimationFrame: callback => { frames.set(++id, callback); return id; },
      cancelAnimationFrame: frame => frames.delete(frame),
      setTimeout: callback => { timers.set(++id, callback); return id; },
      clearTimeout: timer => timers.delete(timer)
    };
    const calls = [];
    let status = 'not_found';
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      calls.push(body);
      if (body.action === 'status') return Response.json({ state: status });
      if (body.action === 'finalize') return Response.json({ state: 'running' });
      return Response.json({ valid: true, state: 'running', receipt: 'opaque-receipt' });
    };
    let confirmed = 0;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(ConfirmDeliveryModal, {
        order: { id: 'order-1', customer_name: 'Cliente' },
        hasStoredCode: false,
        onClose() {},
        onConfirmed() { confirmed++; }
      }));
    });

    const input = renderer.root.findByType('input');
    await act(async () => input.props.onChange({ target: { value: '1234' } }));
    const button = label => renderer.root.findAllByType('button').find(item => item.children.includes(label));
    await act(async () => button('Confirmar').props.onClick());
    assert.match(JSON.stringify(renderer.toJSON()), /Código confirmado pelo iFood/);
    assert.equal(button('Fechar'), undefined);
    assert.equal(calls.filter(call => call.action === 'finalize').length, 0);

    await act(async () => {
      const first = frames.entries().next().value;
      frames.delete(first[0]);
      first[1]();
      const second = frames.entries().next().value;
      frames.delete(second[0]);
      await second[1]();
    });
    assert.equal(calls.filter(call => call.action === 'finalize').length, 1);
    status = 'failed';
    await act(async () => {
      const timer = timers.entries().next().value;
      timers.delete(timer[0]);
      await timer[1]();
    });
    assert.ok(button('Tentar novamente'));
    assert.equal(button('Fechar'), undefined);
    await act(async () => button('Tentar novamente').props.onClick());
    status = 'complete';
    await act(async () => {
      const timer = timers.entries().next().value;
      timers.delete(timer[0]);
      await timer[1]();
    });
    assert.ok(button('Fechar'));
    assert.equal(confirmed, 1);
    assert.equal(calls.filter(call => !call.action).length, 1);
    assert.equal(calls.filter(call => call.action === 'finalize').length, 2);
    assert.ok(calls.filter(call => call.action === 'finalize').every(call => call.receipt === 'opaque-receipt'));
    supabase.auth.getSession = originalGetSession;
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
    await server.close();
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
  }
});

test('resultado incerto não reenvia código e progresso salvo retoma após reabertura', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  let renderer;
  try {
    const { default: ConfirmDeliveryModal } = await server.ssrLoadModule('/src/components/ConfirmDeliveryModal.jsx');
    const { supabase } = await server.ssrLoadModule('/src/supabaseClient.js');
    const originalGetSession = supabase.auth.getSession;
    supabase.auth.getSession = async () => ({ data: { session: { access_token: 'test-token' } } });
    const timers = new Map();
    let id = 0;
    globalThis.window = {
      requestAnimationFrame: () => ++id,
      cancelAnimationFrame() {},
      setTimeout: callback => { timers.set(++id, callback); return id; },
      clearTimeout: timer => timers.delete(timer)
    };
    const calls = [];
    let status = 'not_found';
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      calls.push(body);
      if (body.action === 'status') return Response.json({ state: status });
      if (body.action === 'finalize') return Response.json({ state: 'running' });
      throw new Error('network');
    };
    const props = { order: { id: 'order-1', customer_name: 'Cliente' }, onClose() {}, onConfirmed() {} };
    const button = label => renderer.root.findAllByType('button').find(item => item.children.includes(label));
    await act(async () => { renderer = TestRenderer.create(React.createElement(ConfirmDeliveryModal, props)); });
    await act(async () => renderer.root.findByType('input').props.onChange({ target: { value: '1234' } }));
    await act(async () => button('Confirmar').props.onClick());
    assert.ok(button('Verificar situação'));
    assert.equal(button('Confirmar'), undefined);
    await act(async () => button('Verificar situação').props.onClick());
    assert.equal(calls.filter(call => !call.action).length, 1);
    assert.match(JSON.stringify(renderer.toJSON()), /Não reenvie o código/);

    await act(async () => renderer.unmount());
    status = 'failed';
    await act(async () => { renderer = TestRenderer.create(React.createElement(ConfirmDeliveryModal, props)); });
    assert.ok(button('Tentar novamente'));
    await act(async () => button('Tentar novamente').props.onClick());
    status = 'complete';
    await act(async () => {
      const timer = timers.entries().next().value;
      timers.delete(timer[0]);
      await timer[1]();
    });
    assert.ok(button('Fechar'));
    assert.equal(calls.filter(call => !call.action).length, 1);
    assert.equal(calls.find(call => call.action === 'finalize').receipt, null);
    supabase.auth.getSession = originalGetSession;
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
    await server.close();
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
  }
});
