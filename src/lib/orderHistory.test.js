import test from 'node:test';
import assert from 'node:assert/strict';
import { getOrderHistory } from './orderHistory.js';

test('histórico ordena todos os aceites e preserva os demais eventos', () => {
  const history = getOrderHistory({
    status: 'entregue',
    created_at: '2026-12-16T04:21:00Z',
    ready_at: '2026-12-16T04:40:00Z',
    ifood_dispatched_at: '2026-12-16T04:48:00Z',
    delivered_at: '2026-12-16T04:56:00Z'
  }, [
    { accepted_at: '2026-12-16T04:51:00Z', driver_name: 'Bia' },
    { accepted_at: '2026-12-16T04:30:00Z', driver_name: 'Ana' }
  ]);
  assert.deepEqual(history.map(entry => entry.text), [
    'Pedido recebido', 'Entrega aceita por Ana', 'Pedido pronto', 'Despacho solicitado ao iFood',
    'Entrega aceita por Bia', 'Entregue'
  ]);
});

test('não inventa aceites e mantém a indicação de aceite da loja', () => {
  const history = getOrderHistory({ status: 'recebido', created_at: '2026-12-16T04:21:00Z' });
  assert.deepEqual(history.map(entry => entry.text), ['Pedido recebido', 'Aguardando aceite da loja']);
  assert.equal(history[1].done, false);
});

test('distingue atribuição de aceite no histórico', () => {
  const history = getOrderHistory({ status: 'pronto' }, [
    { accepted_at: '2026-12-16T04:30:00Z', driver_name: 'Ana', assignment_type: 'assigned' },
    { accepted_at: '2026-12-16T04:31:00Z', driver_name: 'Bia', assignment_type: 'accepted' }
  ]);
  assert.deepEqual(history.map(entry => entry.text), ['Entregador atribuído: Ana', 'Entrega aceita por Bia']);
});
