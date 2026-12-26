import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { createServer } from 'vite';

test('oscilação preserva o perfil da mesma conta; respostas atrasadas não restauram permissões', async t => {
  const previousWindow = globalThis.window;
  const previousUrl = process.env.VITE_SUPABASE_URL;
  const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  let renderer;
  t.after(async () => {
    if (renderer) await act(async () => renderer.unmount());
    globalThis.window = previousWindow;
    if (previousUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
    await server.close();
  });
  const { AuthProvider, useAuth } = await server.ssrLoadModule('/src/context/AuthContext.jsx');
  const { default: App } = await server.ssrLoadModule('/src/App.jsx');
  const { supabase } = await server.ssrLoadModule('/src/supabaseClient.js');
  let onAuth, resolveInitial, online, approval, auth;
  const session = id => ({ user: { id } });
  const admin = { data: { id: 'a', role: 'admin', name: 'Admin' } };
  const driver = { data: { id: 'b', role: 'driver', driver_approved: false } };
  let response = admin;
  globalThis.window = {
    setInterval() {}, clearInterval() {},
    addEventListener(name, callback) { if (name === 'online') online = callback; },
    removeEventListener() {}
  };
  supabase.auth.getSession = () => new Promise(resolve => { resolveInitial = resolve; });
  supabase.auth.onAuthStateChange = callback => {
    onAuth = callback;
    return { data: { subscription: { unsubscribe() {} } } };
  };
  supabase.from = () => ({ select: () => ({ eq: () => ({ single: async () => response }) }) });
  supabase.channel = () => ({
    on(type, filter, callback) { approval = callback; return this; },
    subscribe() { return this; }
  });
  supabase.removeChannel = () => {};
  function Screen() {
    auth = useAuth();
    if (auth.session && (auth.pending || !auth.profile)) return React.createElement(App);
    return auth.profile?.id || 'login';
  }
  await act(async () => { renderer = TestRenderer.create(React.createElement(AuthProvider, null, React.createElement(Screen))); });
  await act(async () => onAuth('SIGNED_IN', session('a')));
  await act(async () => resolveInitial({ data: { session: null } }));
  assert.equal(auth.profile.role, 'admin');
  response = { error: { message: 'network error' } };
  await act(async () => onAuth('TOKEN_REFRESHED', session('a')));
  assert.equal(auth.profile.role, 'admin');
  assert.match(auth.error, /conexão/);
  response = admin;
  await act(async () => online());
  assert.equal(auth.error, '');
  let stale;
  response = new Promise(resolve => { stale = resolve; });
  await act(async () => onAuth('SIGNED_IN', session('a')));
  response = { data: null, error: { code: 'PGRST116' } };
  await act(async () => onAuth('SIGNED_IN', session('b')));
  assert.match(JSON.stringify(renderer.toJSON()), /Conta sem perfil/);
  assert.equal(auth.loading, false);
  assert.equal(auth.session.user.id, 'b');
  response = driver;
  await act(async () => auth.retry());
  await act(async () => stale(admin));
  assert.match(JSON.stringify(renderer.toJSON()), /Aguardando aprovação/);
  assert.deepEqual(renderer.root.findAllByType('button').map(b => b.children.join('')), ['Sair']);
  response = { data: { ...driver.data, driver_approved: true } };
  await act(async () => approval());
  assert.equal(auth.pending, false);
  assert.equal(renderer.toJSON(), 'b');
  response = new Promise(resolve => { stale = resolve; });
  await act(async () => onAuth('TOKEN_REFRESHED', session('b')));
  await act(async () => onAuth('SIGNED_OUT', null));
  await act(async () => stale(driver));
  assert.equal(renderer.toJSON(), 'login');
});
