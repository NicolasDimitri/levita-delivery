import test from 'node:test';
import assert from 'node:assert/strict';
import { getDispatchPaymentWarnings } from './dispatchPaymentWarnings.js';

test('avisa para dinheiro e cartão nos pedidos com pagamento pendente', () => {
  const warnings = getDispatchPaymentWarnings([
    { id: 'a', display_id: '10', payment_category: 'dinheiro', payment_raw: { pending: 25, methods: [{ type: 'OFFLINE', method: 'CASH' }] } },
    { id: 'b', display_id: '11', payment_category: 'debito', payment_raw: { pending: 10, methods: [{ type: 'OFFLINE', method: 'DEBIT' }] } },
    { id: 'c', display_id: '12', payment_category: 'online', payment_raw: { pending: 0, methods: [{ type: 'ONLINE', method: 'CREDIT' }] } }
  ]);
  assert.deepEqual(warnings, { cash: ['#10'], card: ['#11'] });
});

test('considera pagamentos mistos e pedidos antigos sem detalhes', () => {
  const warnings = getDispatchPaymentWarnings([
    { id: 'abcdefgh-1', payment_category: 'dinheiro', payment_raw: { pending: 30, methods: [{ type: 'OFFLINE', method: 'CASH' }, { type: 'OFFLINE', method: 'CREDIT' }] } },
    { id: 'other', display_id: '13', payment_category: 'credito' },
    { id: 'paid', display_id: '14', payment_category: 'credito', payment_raw: { pending: 0 } },
    { id: 'pix', display_id: '15', payment_category: 'credito', payment_raw: { pending: 10, methods: [{ type: 'OFFLINE', method: 'PIX' }] } }
  ]);
  assert.deepEqual(warnings, { cash: ['#abcdefgh'], card: ['#abcdefgh', '#13'] });
});

test('pagamento online com saldo pendente também gera aviso pelo valor a cobrar', () => {
  const warnings = getDispatchPaymentWarnings([
    { id: 'part', display_id: '16', payment_category: 'online', total_value: 40, payment_raw: { pending: 15, methods: [{ type: 'ONLINE', method: 'CREDIT' }, { type: 'OFFLINE', method: 'CASH' }] } },
    { id: 'zero', display_id: '17', payment_category: 'dinheiro', total_value: 40, payment_raw: { pending: 0, methods: [{ type: 'OFFLINE', method: 'CASH' }] } }
  ]);
  assert.deepEqual(warnings, { cash: ['#16'], card: [] });
});
