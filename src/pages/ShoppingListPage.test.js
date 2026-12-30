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
      channel: supabase.channel,
      removeChannel: supabase.removeChannel,
      getSession: supabase.auth.getSession,
      onAuthStateChange: supabase.auth.onAuthStateChange,
    };
    const rows = [];
    let onChange;
    let onStatus;
    let removed = false;
    let finishUpdate;
    let deleteFailure = false;
    let deleteRequests = 0;
    const channel = {
      on(event, filter, callback) {
        assert.equal(event, 'postgres_changes');
        assert.equal(filter.table, 'shopping_list_items');
        onChange = callback;
        return this;
      },
      subscribe(callback) { onStatus = callback; callback('SUBSCRIBED'); return this; },
    };
    supabase.channel = () => channel;
    supabase.removeChannel = value => { assert.equal(value, channel); removed = true; };
    supabase.auth.getSession = async () => ({ data: { session: { user: { id: 'admin' } } } });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe() {} } } });
    supabase.from = table => {
      if (table === 'profiles') return {
        select() { return this; },
        eq() { return this; },
        single: async () => ({ data: { id: 'admin', name: 'Admin', role: 'admin' }, error: null }),
      };
      assert.equal(table, 'shopping_list_items');
      let payload;
      let id;
      let deleteIds;
      return {
        select() {
          if (deleteIds) {
            deleteRequests += 1;
            if (deleteFailure) return Promise.resolve({ data: null, error: new Error('Erro de exclusão') });
            const deleted = rows.filter(row => deleteIds.includes(row.id)).map(row => ({ id: row.id }));
            for (let index = rows.length - 1; index >= 0; index -= 1) {
              if (deleteIds.includes(rows[index].id)) rows.splice(index, 1);
            }
            return Promise.resolve({ data: deleted, error: null });
          }
          return this;
        },
        order() { return this; },
        range: async () => ({ data: rows.map(row => ({ ...row })), error: null }),
        insert(value) { payload = value; return this; },
        update(value) { payload = value; return this; },
        delete() { return this; },
        in(column, ids) { assert.equal(column, 'id'); deleteIds = ids; return this; },
        eq(_column, value) { id = value; return this; },
        async single() {
          if (id) {
            await new Promise(resolve => { finishUpdate = resolve; });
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
      const dialog = {
        open: false,
        showModal() { this.open = true; },
        close() { this.open = false; },
      };
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(MemoryRouter, null,
          React.createElement(AuthProvider, null, React.createElement(AuthenticatedPage))), {
          createNodeMock: element => element.type === 'dialog' ? dialog : null,
        });
      });
      assert.match(JSON.stringify(renderer.toJSON()), /Nenhum item na lista/);
      const openForm = () => renderer.root.findByProps({ 'aria-haspopup': 'dialog' }).props.onClick();
      assert.equal(renderer.root.findAllByType('form').length, 0);
      await act(async () => openForm());
      assert.equal(dialog.open, true);
      await act(async () => renderer.root.findByType('dialog').props.onCancel({ preventDefault() {} }));
      assert.equal(dialog.open, false);
      assert.equal(renderer.root.findAllByType('form').length, 0);
      await act(async () => openForm());
      let inputs = renderer.root.findAllByType('input');
      await act(async () => {
        inputs[0].props.onChange({ target: { value: ' Banana ' } });
        inputs[1].props.onChange({ target: { value: ' 2 kg ' } });
        inputs[2].props.onChange({ target: { value: ' Hortifruti ' } });
      });
      await act(async () => renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }));
      assert.equal(dialog.open, false);
      assert.equal(renderer.root.findAllByType('form').length, 0);
      assert.deepEqual({ name: rows[0].name, quantity: rows[0].quantity, place: rows[0].place },
        { name: 'Banana', quantity: '2 kg', place: 'Hortifruti' });
      let itemButton = renderer.root.findByProps({ 'aria-pressed': false });
      assert.match(JSON.stringify(renderer.toJSON()), /2 kg.*Hortifruti/);
      let update;
      await act(async () => { update = itemButton.props.onClick(); });
      assert.equal(renderer.root.findByProps({ 'aria-haspopup': 'dialog' }).props.disabled, false);
      await act(async () => { finishUpdate(); await update; });
      itemButton = renderer.root.findByProps({ 'aria-pressed': true });
      assert.match(JSON.stringify(renderer.toJSON()), /line-through/);
      await act(async () => openForm());
      inputs = renderer.root.findAllByType('input');
      await act(async () => {
        inputs[0].props.onChange({ target: { value: 'Leite' } });
        inputs[1].props.onChange({ target: { value: '1 L' } });
        inputs[2].props.onChange({ target: { value: 'Mercado' } });
      });
      await act(async () => renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }));
      const itemButtons = renderer.root.findAll(node => node.type === 'button' && typeof node.props['aria-pressed'] === 'boolean');
      assert.deepEqual(itemButtons.map(node => node.props['aria-pressed']), [false, true]);
      await act(async () => { update = itemButton.props.onClick(); });
      await act(async () => { finishUpdate(); await update; });
      assert.equal(renderer.root.findAllByProps({ 'aria-pressed': true }).length, 0);
      assert.equal(rows[0].purchased, false);
      rows.push({ id: 'remote', name: 'Arroz', quantity: '5 kg', place: 'Mercado', purchased: false });
      await act(async () => onChange());
      assert.match(JSON.stringify(renderer.toJSON()), /Arroz/);
      assert.equal(renderer.root.findAllByType('li').length, 3);
      rows[2].purchased = true;
      await act(async () => onChange());
      assert.equal(renderer.root.findAllByProps({ 'aria-pressed': true }).length, 1);
      await act(async () => onChange());
      assert.equal(renderer.root.findAllByType('li').length, 3);
      rows.pop();
      await act(async () => onStatus('SUBSCRIBED'));
      assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /Arroz/);
      assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /Atualizar/);
      await act(async () => renderer.root.findByProps({ 'aria-label': 'Selecionar itens para excluir' }).props.onClick());
      let banana = renderer.root.findByProps({ 'aria-label': 'Selecionar Banana para exclusão' });
      await act(async () => banana.props.onClick());
      assert.equal(rows[0].purchased, false);
      assert.equal(banana.props['aria-pressed'], true);
      await act(async () => renderer.root.findAllByType('button').find(button => button.children.includes('Cancelar')).props.onClick());
      assert.equal(deleteRequests, 0);
      assert.equal(rows.length, 2);
      await act(async () => renderer.root.findByProps({ 'aria-label': 'Selecionar itens para excluir' }).props.onClick());
      const deleteButton = () => renderer.root.findAllByType('button').find(button =>
        typeof button.children[0] === 'string' && button.children[0].startsWith('Excluir selecionados'));
      assert.equal(deleteButton().props.disabled, true);
      banana = renderer.root.findByProps({ 'aria-label': 'Selecionar Banana para exclusão' });
      await act(async () => banana.props.onClick());
      await act(async () => renderer.root.findByProps({ 'aria-label': 'Selecionar Leite para exclusão' }).props.onClick());
      assert.match(deleteButton().children[0], /\(2\)/);
      await act(async () => renderer.root.findByProps({ 'aria-label': 'Selecionar Leite para exclusão' }).props.onClick());
      assert.match(deleteButton().children[0], /\(1\)/);
      deleteFailure = true;
      const originalConsoleError = console.error;
      try {
        console.error = () => {};
        await act(async () => deleteButton().props.onClick());
      } finally {
        console.error = originalConsoleError;
      }
      assert.match(JSON.stringify(renderer.toJSON()), /Não foi possível confirmar a exclusão/);
      assert.equal(rows.length, 2);
      deleteFailure = false;
      await act(async () => deleteButton().props.onClick());
      assert.deepEqual(rows.map(row => row.name), ['Leite']);
      assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /Banana/);
      rows.pop();
      await act(async () => onChange());
      assert.match(JSON.stringify(renderer.toJSON()), /Nenhum item na lista/);
      assert.equal(renderer.root.findByProps({ 'aria-label': 'Selecionar itens para excluir' }).props.disabled, true);
    } finally {
      if (renderer) await act(async () => renderer.unmount());
      assert.equal(removed, true);
      supabase.from = original.from;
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
