import test from 'node:test';
import assert from 'node:assert/strict';
import { describeDeliveryFee, getAmountToCollect, getPredictionTone, getTimeBadge } from './orderView.js';

test('valor a cobrar usa pending (inclusive 0 e parcial) e recorre ao total só sem pending', () => {
  assert.equal(getAmountToCollect({ payment_category: 'dinheiro', total_value: 50, payment_raw: { pending: 0 } }), 0);
  assert.equal(getAmountToCollect({ payment_category: 'credito', total_value: 50, payment_raw: { pending: '20.5' } }), 20.5);
  assert.equal(getAmountToCollect({ payment_category: 'online', total_value: 50, payment_raw: { pending: 12 } }), 12);
  assert.equal(getAmountToCollect({ payment_category: 'online', total_value: 50 }), 0);
  assert.equal(getAmountToCollect({ payment_category: 'dinheiro', total_value: '50', payment_raw: { pending: null } }), 50);
  assert.equal(getAmountToCollect({ payment_category: 'dinheiro', total_value: 50, payment_raw: { pending: -1 } }), 50);
  assert.equal(getAmountToCollect({ payment_category: 'dinheiro' }), null);
});

test('repasse mostra valor registrado ou estimado e nunca inventa valor', () => {
  const order = { fulfillment_type: 'delivery' };
  assert.deepEqual(describeDeliveryFee(order, { amount: 7, source: 'history' }), { pending: false, amount: 7, label: 'registrado' });
  assert.deepEqual(describeDeliveryFee(order, { amount: 6, source: 'estimate' }), { pending: false, amount: 6, label: 'estimado' });
  assert.deepEqual(describeDeliveryFee(order, null), { pending: true });
  assert.equal(describeDeliveryFee(order, undefined), null);
  assert.equal(describeDeliveryFee({ fulfillment_type: 'pickup' }, { amount: 7 }), null);
});

test('previsão muda de cor nos limites de 50% e 25% e mantém vermelho no atraso', () => {
  const start = '2026-12-16T12:00:00Z';
  const end = '2026-12-16T13:00:00Z';
  const tone = time => getPredictionTone(end, start, Date.parse(time));
  assert.equal(tone('2026-12-16T12:29:59Z'), 'neutral');
  assert.equal(tone('2026-12-16T12:30:00Z'), 'warn');
  assert.equal(tone('2026-12-16T12:45:00Z'), 'late');
  assert.equal(tone('2026-12-16T13:01:00Z'), 'late');
  assert.equal(getPredictionTone(end, null, Date.parse('2026-12-16T12:59:00Z')), 'neutral');
  assert.equal(getPredictionTone(end, end, Date.parse('2026-12-16T12:59:00Z')), 'neutral');
  assert.equal(getTimeBadge({
    status: 'pronto', delivery_date_time: end, order_created_at: start
  }, Date.parse('2026-12-16T12:45:00Z')).tone, 'late');
});

test('aceite conserva comportamento anterior e previsão inválida não produz temporizador', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  assert.deepEqual(getTimeBadge({ status: 'recebido', created_at: '2026-12-16T12:00:00Z' }, now), {
    tone: 'warn', text: 'Aceitar 8:00'
  });
  assert.equal(getTimeBadge({ status: 'recebido', created_at: null }, now), null);
  assert.equal(getTimeBadge({ status: 'em_preparo', delivery_date_time: 'inválido' }, now), null);
  assert.deepEqual(getTimeBadge({ status: 'pronto', delivery_date_time: '2026-12-16T11:59:00Z' }, now), {
    tone: 'late', text: 'Atrasado 1:00'
  });
});
