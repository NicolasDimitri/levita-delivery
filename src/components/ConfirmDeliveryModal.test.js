import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import TestRenderer, { act } from 'react-test-renderer';
import { createServer } from 'vite';

test('sucesso permite fechar e incerteza não consulta nem oferece retentativa', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { DeliveryConfirmationProgress } = await server.ssrLoadModule('/src/components/ConfirmDeliveryModal.jsx');
    const render = (phase, error) => renderToStaticMarkup(React.createElement(DeliveryConfirmationProgress, {
      phase, error, onClose() {}
    }));
    const complete = render('complete');
    assert.match(complete, /Entrega concluída com sucesso/);
    assert.match(complete, />Fechar</);
    assert.doesNotMatch(complete, /finalizando|repasse|Tentar novamente/i);
    const uncertain = render('uncertain', 'Resultado indisponível');
    assert.match(uncertain, /Sair sem confirmar/);
    assert.doesNotMatch(uncertain, /Verificar situação|Tentar novamente/);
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

test('exibe sucesso ao confirmar no iFood e agenda finalização sem depender do modal aberto', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  const previousConsoleError = console.error;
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
    let id = 0;
    globalThis.window = {
      requestAnimationFrame: callback => { frames.set(++id, callback); return id; }
    };
    const calls = [];
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      calls.push(body);
      if (body.action === 'finalize') return Response.json({ error: 'ORS indisponível' }, { status: 503 });
      return Response.json({ valid: true, state: 'running', receipt: 'opaque-receipt' });
    };
    console.error = () => {};
    let confirmed = 0;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(ConfirmDeliveryModal, {
        order: { id: 'order-1', customer_name: 'Cliente' },
        hasStoredCode: false,
        onClose() {},
        onConfirmed() { confirmed++; }
      }));
    });
    assert.equal(calls.length, 0);

    const input = renderer.root.findByType('input');
    await act(async () => input.props.onChange({ target: { value: '1234' } }));
    const button = label => renderer.root.findAllByType('button').find(item => item.children.includes(label));
    await act(async () => button('Confirmar').props.onClick());
    assert.match(JSON.stringify(renderer.toJSON()), /Entrega concluída com sucesso/);
    assert.ok(button('Fechar'));
    assert.equal(calls.filter(call => call.action === 'status').length, 0);
    assert.equal(calls.filter(call => call.action === 'finalize').length, 0);
    assert.equal(confirmed, 0);
    assert.equal(frames.size, 1);

    await act(async () => button('Fechar').props.onClick());
    await act(async () => renderer.unmount());
    const [firstId, firstFrame] = frames.entries().next().value;
    frames.delete(firstId);
    await act(async () => firstFrame());
    assert.equal(confirmed, 0);
    assert.equal(calls.filter(call => call.action === 'finalize').length, 0);
    assert.equal(frames.size, 1);
    const [secondId, secondFrame] = frames.entries().next().value;
    frames.delete(secondId);
    await act(async () => secondFrame());
    assert.equal(frames.size, 0);
    assert.equal(confirmed, 1);
    assert.equal(calls.filter(call => call.action === 'finalize').length, 1);
    assert.equal(calls.filter(call => !call.action).length, 1);
    assert.ok(calls.filter(call => call.action === 'finalize').every(call => call.receipt === 'opaque-receipt'));
    assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /ORS|Tentar novamente|Retomar finalização/);
    supabase.auth.getSession = originalGetSession;
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
    console.error = previousConsoleError;
    await server.close();
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
  }
});

test('progresso antigo pendente mostra sucesso e segue sem reenviar código ao iFood', async () => {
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
    let frameId = 0;
    globalThis.window = { requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; } };
    const calls = [];
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      calls.push(body);
      if (body.action === 'finalize') return Response.json({ state: 'running' });
      return Response.json({ valid: true, state: 'pending' });
    };
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(ConfirmDeliveryModal, {
        order: { id: 'order-1', customer_name: 'Cliente' },
        hasStoredCode: false,
        onClose() {},
        onConfirmed() {}
      }));
    });
    await act(async () => renderer.root.findByType('input').props.onChange({ target: { value: '1234' } }));
    const button = label => renderer.root.findAllByType('button').find(item => item.children.includes(label));
    await act(async () => button('Confirmar').props.onClick());
    assert.match(JSON.stringify(renderer.toJSON()), /Entrega concluída com sucesso/);
    assert.equal(calls.filter(call => !call.action).length, 1);
    assert.equal(calls.filter(call => call.action === 'status').length, 0);

    const [firstId, firstFrame] = frames.entries().next().value;
    frames.delete(firstId);
    await act(async () => firstFrame());
    assert.equal(calls.filter(call => call.action === 'finalize').length, 0);
    assert.match(JSON.stringify(renderer.toJSON()), /Entrega concluída com sucesso/);
    const [secondId, secondFrame] = frames.entries().next().value;
    frames.delete(secondId);
    await act(async () => secondFrame());
    assert.equal(calls.filter(call => call.action === 'finalize').length, 1);
    assert.equal(calls.find(call => call.action === 'finalize').receipt, null);
    assert.match(JSON.stringify(renderer.toJSON()), /Entrega concluída com sucesso/);
    assert.equal(button('Tentar novamente'), undefined);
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

test('resultado incerto não consulta status nem reenvia o código', async () => {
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
    const calls = [];
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      calls.push(body);
      throw new Error('network');
    };
    let closed = 0;
    const props = { order: { id: 'order-1', customer_name: 'Cliente' }, onClose() { closed++; }, onConfirmed() {} };
    const button = label => renderer.root.findAllByType('button').find(item => item.children.includes(label));
    await act(async () => { renderer = TestRenderer.create(React.createElement(ConfirmDeliveryModal, props)); });
    await act(async () => renderer.root.findByType('input').props.onChange({ target: { value: '1234' } }));
    await act(async () => button('Confirmar').props.onClick());
    assert.match(JSON.stringify(renderer.toJSON()), /Confira com o suporte/);
    assert.equal(button('Confirmar'), undefined);
    await act(async () => button('Sair sem confirmar').props.onClick());
    assert.equal(closed, 1);
    assert.equal(calls.filter(call => !call.action).length, 1);
    assert.equal(calls.filter(call => call.action === 'status' || call.action === 'finalize').length, 0);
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

test('renova credencial enquanto o modal fica aberto sem consultar no clique normal', async () => {
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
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
    const intervals = new Map();
    const listeners = new Map();
    let id = 0;
    globalThis.window = {
      setInterval: (callback, delay) => {
        assert.equal(delay, 5 * 60 * 1000);
        intervals.set(++id, callback);
        return id;
      },
      clearInterval: timer => intervals.delete(timer),
      requestAnimationFrame: () => ++id,
      setTimeout: () => ++id,
      clearTimeout() {}
    };
    globalThis.document = {
      visibilityState: 'visible',
      addEventListener: (event, callback) => listeners.set(event, callback),
      removeEventListener: event => listeners.delete(event)
    };
    const calls = [];
    let credentialNumber = 0;
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      if (options.method === 'GET') {
        return Response.json({ hasStoredCode: true, storedCodeCredential: `opaque-${++credentialNumber}` });
      }
      const body = JSON.parse(options.body);
      if (body.action === 'status') return Response.json({ state: 'not_found' });
      assert.equal(body.storedCodeCredential, 'opaque-5');
      return Response.json({ valid: true, receipt: 'opaque-receipt' });
    };
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(ConfirmDeliveryModal, {
        order: { id: 'order-1', customer_name: 'Cliente' },
        hasStoredCode: true,
        storedCodeCredential: 'old-snapshot',
        onClose() {},
        onConfirmed() {}
      }));
    });
    assert.equal(credentialNumber, 1);
    const interval = [...intervals.values()][0];
    for (let i = 0; i < 3; i++) await act(async () => { interval(); });
    assert.equal(credentialNumber, 4);
    await act(async () => { listeners.get('visibilitychange')(); });
    assert.equal(credentialNumber, 5);
    const getsBeforeClick = calls.filter(call => call.options.method === 'GET').length;
    const button = renderer.root.findAllByType('button').find(item => item.children.includes('Confirmar entrega sem código'));
    await act(async () => button.props.onClick());
    assert.equal(calls.filter(call => call.options.method === 'GET').length, getsBeforeClick);
    assert.match(JSON.stringify(renderer.toJSON()), /Entrega concluída com sucesso/);
    assert.equal(calls.filter(call => call.options.method !== 'GET' && JSON.parse(call.options.body).action === 'status').length, 0);
    supabase.auth.getSession = originalGetSession;
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    globalThis.fetch = previousFetch;
    await server.close();
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
  }
});

test('credencial expirada oferece atualização explícita sem reenviar automaticamente', async () => {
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
    globalThis.window = { setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {} };
    let metadataRequests = 0;
    let verificationRequests = 0;
    globalThis.fetch = async (_url, options) => {
      if (options.method === 'GET') {
        metadataRequests++;
        if (metadataRequests <= 2) throw new Error('offline');
        return Response.json({ hasStoredCode: true, storedCodeCredential: 'fresh-opaque' });
      }
      const body = JSON.parse(options.body);
      if (body.action === 'status') return Response.json({ state: 'not_found' });
      verificationRequests++;
      if (verificationRequests === 1) {
        assert.equal(body.storedCodeCredential, 'expired-opaque');
        return Response.json({ error: 'Expirada', errorCode: 'STORED_CODE_CREDENTIAL_INVALID' }, { status: 400 });
      }
      assert.equal(body.storedCodeCredential, 'fresh-opaque');
      return Response.json({ valid: false });
    };
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(ConfirmDeliveryModal, {
        order: { id: 'order-1', customer_name: 'Cliente' },
        hasStoredCode: true, storedCodeCredential: 'expired-opaque', onClose() {}, onConfirmed() {}
      }));
    });
    const button = label => renderer.root.findAllByType('button').find(item => item.children.includes(label));
    await act(async () => button('Confirmar entrega sem código').props.onClick());
    assert.ok(button('Atualizar código salvo'));
    assert.equal(button('Confirmar entrega sem código').props.disabled, true);
    await act(async () => button('Atualizar código salvo').props.onClick());
    assert.equal(verificationRequests, 1);
    assert.match(JSON.stringify(renderer.toJSON()), /Não foi possível atualizar o código salvo/);
    assert.ok(renderer.root.findByType('input'));
    await act(async () => button('Atualizar código salvo').props.onClick());
    assert.equal(verificationRequests, 1);
    assert.equal(button('Atualizar código salvo'), undefined);
    await act(async () => button('Confirmar entrega sem código').props.onClick());
    assert.equal(verificationRequests, 2);
    assert.match(JSON.stringify(renderer.toJSON()), /Código inválido/);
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
