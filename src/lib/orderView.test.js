import test from 'node:test';
import assert from 'node:assert/strict';
import { getPredictionTone, getTimeBadge } from './orderView.js';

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
