import test from 'node:test';
import assert from 'node:assert/strict';
import { cardsDueInWeek, payableWeekFor } from './financeOverview.js';

test('ciclo de contas começa na quarta e termina na terça, inclusive', () => {
  assert.deepEqual(payableWeekFor('2026-12-16'), { start: '2026-12-16', end: '2026-12-22' });
  assert.deepEqual(payableWeekFor('2026-12-22'), { start: '2026-12-16', end: '2026-12-22' });
  assert.deepEqual(payableWeekFor('2027-01-05'), { start: '2026-12-30', end: '2027-01-05' });
  assert.throws(() => payableWeekFor('invalid'), /Data inválida/);
});

test('seleciona cartões com saldo e vencimento no ciclo, sem inventar vencimentos', () => {
  const cards = [
    { key: 'start', owed: 100, due: { dueDate: new Date(2026, 11, 16) } },
    { key: 'end', owed: 200, due: { dueDate: new Date(2026, 11, 22) } },
    { key: 'before', owed: 300, due: { dueDate: new Date(2026, 11, 15) } },
    { key: 'after', owed: 400, due: { dueDate: new Date(2026, 11, 23) } },
    { key: 'paid', owed: 0, due: { dueDate: new Date(2026, 11, 18) } },
    { key: 'unknown', owed: 500, due: null },
  ];
  assert.deepEqual(cardsDueInWeek(cards, { start: '2026-12-16', end: '2026-12-22' }).map(card => card.key), ['start', 'end']);
});
