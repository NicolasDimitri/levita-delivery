import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateOrderSettlement, dailyStoreEntries, STORES, summarizeSettlement, weekFor, weeklySettlementHistory } from './orderSettlement.js';

const benefit = (merchant, ifood) => ({
  value: merchant + ifood,
  sponsorshipValues: [{ name: 'MERCHANT', value: merchant }, { name: 'IFOOD', value: ifood }]
});
const order = (pending = 0, benefits = [], totalBenefits = 0) => ({
  order_total: {
    subTotal: 21, deliveryFee: 5, additionalFees: 1,
    benefits: totalBenefits, orderAmount: 27 - totalBenefits
  },
  payment_pending: pending,
  benefits_raw: benefits
});

const cases = [
  {
    name: '4359 online com entrega e dois incentivos',
    total: [42.80, 3, 0.99, 12.96, 33.83],
    benefits: [benefit(4.99, 4.97), benefit(3, 0)], pending: 0,
    commission: 454, onlineFee: 121, net: 3206, payout: 3206
  },
  {
    name: '7423 online com incentivo do iFood',
    total: [36.90, 0, 0.99, 9.96, 27.93],
    benefits: [benefit(4.99, 4.97)], pending: 0,
    commission: 383, onlineFee: 102, net: 2706, payout: 2706
  },
  {
    name: '8022 online com taxa de conveniência',
    total: [39.90, 0, 5.94, 10, 35.84],
    benefits: [benefit(5, 5)], pending: 0,
    commission: 419, onlineFee: 112, net: 2959, payout: 2959
  },
  {
    name: '7530 online com incentivo elevado do iFood',
    total: [31.90, 0, 0.99, 31, 1.89],
    benefits: [benefit(5, 26)], pending: 0,
    commission: 323, onlineFee: 86, net: 2281, payout: 2281
  },
  {
    name: '4854 online com desconto da loja',
    total: [37.90, 0, 0.99, 8, 30.89],
    benefits: [benefit(8, 0)], pending: 0,
    commission: 359, onlineFee: 96, net: 2535, payout: 2535
  },
  {
    name: '4854 na entrega com incentivo do iFood',
    total: [31.90, 0, 0.99, 12.76, 20.13],
    benefits: [benefit(4.99, 7.77)], pending: 20.13,
    commission: 323, onlineFee: 0, net: 2368, payout: 355
  },
  {
    name: '8268 na entrega com saldo negativo',
    total: [33.90, 0, 0.99, 8, 26.89],
    benefits: [benefit(8, 0)], pending: 26.89,
    commission: 311, onlineFee: 0, net: 2279, payout: -410
  },
  {
    name: '5962 na entrega sem ajuste financeiro disponível',
    total: [31.90, 0, 0.99, 8, 24.89],
    benefits: [benefit(8, 0)], pending: 24.89,
    commission: 287, onlineFee: 0, net: 2103, payout: -386
  }
];

test('entrega externa não soma o frete do iFood ao repasse da loja', () => {
  const result = calculateOrderSettlement({ ...order(), fulfillment_type: 'external' });
  assert.equal(result.gross, 2100);
  assert.equal(result.commission, 252);
  assert.equal(result.onlineFee, 67);
  assert.equal(result.payout, 1781);
  assert.match(calculateOrderSettlement({ ...order(27), fulfillment_type: 'external' }).error, /conferência/);
  assert.match(calculateOrderSettlement({
    ...order(), fulfillment_type: 'external', order_total: { ...order().order_total, orderAmount: 22 }
  }).error, /não confere/);
});

for (const fixture of cases) {
  test(`estima pedido ${fixture.name}`, () => {
    const [subTotal, deliveryFee, additionalFees, benefits, orderAmount] = fixture.total;
    const result = calculateOrderSettlement({
      order_total: { subTotal, deliveryFee, additionalFees, benefits, orderAmount },
      payment_pending: fixture.pending,
      benefits_raw: fixture.benefits
    });
    assert.equal(result.commission, fixture.commission);
    assert.equal(result.onlineFee, fixture.onlineFee);
    assert.equal(result.net, fixture.net);
    assert.equal(result.payout, fixture.payout);
  });
}

test('não estima pedidos com campos incompletos, valores inconsistentes ou pagamento parcial', () => {
  assert.ok(calculateOrderSettlement({ ...order(), payment_pending: null }).error);
  assert.ok(calculateOrderSettlement({ ...order(), order_total: { subTotal: 21, deliveryFee: 5 } }).error);
  assert.ok(calculateOrderSettlement({
    ...order(), order_total: { ...order().order_total, additionalFees: 'inválido' }
  }).error);
  assert.ok(calculateOrderSettlement({
    ...order(), order_total: { ...order().order_total, orderAmount: 28 }
  }).error);
  assert.ok(calculateOrderSettlement(order(10)).error);
  assert.ok(calculateOrderSettlement(order(0, [benefit(0, 27)], 27)).error);
  assert.ok(calculateOrderSettlement(order(0, [], 5)).error);
  assert.ok(calculateOrderSettlement(order(0, [benefit(2, 3)], 4)).error);
  assert.ok(calculateOrderSettlement(order(0, [{
    value: 1, sponsorshipValues: [{ name: 'EXTERNAL', value: 1 }]
  }], 1)).error);
});

test('cancelado com ressarcimento confirmado entra no repasse só pelo valor ressarcido', () => {
  const result = calculateOrderSettlement({ ...order(), reimbursement: '18.40' });
  assert.equal(result.payout, 1840);
  assert.equal(result.reimbursement, 1840);
  assert.ok(calculateOrderSettlement({ ...order(), reimbursement: -1 }).error);
  assert.equal(calculateOrderSettlement({ ...order(), reimbursement: null }).reimbursement, undefined);
});

test('detalhamento contém apenas pedidos da loja e dia selecionados, sinalizando excluídos', () => {
  const [store, otherStore] = STORES;
  const base = { ...order(), merchant_id: store.id, order_date: '2026-11-16', date_estimated: false };
  const entries = dailyStoreEntries([
    { ...base, id: 'incluido' },
    { ...base, id: 'incompleto', payment_pending: null },
    { ...base, id: 'data-estimada', date_estimated: true },
    { ...base, id: 'outra-loja', merchant_id: otherStore.id },
    { ...base, id: 'outro-dia', order_date: '2026-11-17' }
  ], '2026-11-16', store.id);
  assert.deepEqual(entries.map(entry => entry.order.id), ['incluido', 'incompleto', 'data-estimada']);
  assert.equal(entries[0].reason, undefined);
  assert.equal(entries[0].calculation.net, 2205);
  assert.equal(entries[1].reason, 'Dados financeiros incompletos');
  assert.equal(entries[2].reason, 'Data original não disponível');
  assert.deepEqual(dailyStoreEntries([base], '2026-11-16', otherStore.id), []);
});

test('resumo diário soma repasses online e na entrega, não o líquido antes do pagamento', () => {
  const deliveryOrder = {
    ...order(26.89, [benefit(8, 0)], 8),
    order_total: { subTotal: 33.90, deliveryFee: 0, additionalFees: 0.99, benefits: 8, orderAmount: 26.89 },
    merchant_id: STORES[0].id
  };
  const onlineOrder = { ...order(), merchant_id: STORES[0].id };
  assert.equal(calculateOrderSettlement(deliveryOrder).payout, -410);
  assert.deepEqual(summarizeSettlement([deliveryOrder, onlineOrder, { ...onlineOrder, payment_pending: null }]), {
    payout: 1795, count: 2, excluded: 1
  });
});

test('semana é de segunda a domingo, com repasse na quarta seguinte', () => {
  assert.deepEqual(weekFor('2026-12-31'), {
    start: '2026-12-28', last: '2027-01-03', end: '2027-01-04', payout: '2027-01-06'
  });
  assert.equal(weekFor('2027-01-03').start, '2026-12-28');
  assert.equal(weekFor('2027-01-04').start, '2027-01-04');
});

test('histórico agrupa semanas e lojas, somando repasses e sinalizando pedidos excluídos', () => {
  const [first, second] = STORES;
  const base = { ...order(), merchant_id: first.id, date_estimated: false };
  const delivery = {
    ...order(26.89, [benefit(8, 0)], 8),
    order_total: { subTotal: 33.90, deliveryFee: 0, additionalFees: 0.99, benefits: 8, orderAmount: 26.89 },
    merchant_id: second.id, date_estimated: false, order_date: '2027-01-03'
  };
  const weeks = weeklySettlementHistory([
    { ...base, order_date: '2026-12-28' },
    delivery,
    { ...base, order_date: '2026-12-31', payment_pending: null },
    { ...base, order_date: '2026-12-29', merchant_id: 'unknown' },
    { ...base, order_date: '2027-01-04' }
  ]);
  assert.deepEqual(weeks.map(item => item.week.start), ['2027-01-04', '2026-12-28']);
  assert.deepEqual(weeks[1].summary, { payout: 1795, count: 2, excluded: 2 });
  assert.equal(weeks[1].stores[0].summary.payout, 2205);
  assert.equal(weeks[1].stores[0].summary.excluded, 1);
  assert.equal(weeks[1].stores[1].summary.payout, -410);
  assert.equal(weeks[1].stores[2].summary.payout, 0);
  assert.equal(weeks.reduce((sum, item) => sum + item.summary.payout, 0), 4000);
  assert.deepEqual(weeklySettlementHistory([]), []);
});
