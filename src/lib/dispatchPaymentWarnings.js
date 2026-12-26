import { getAmountToCollect } from './orderView.js';

export function getDispatchPaymentWarnings(orders) {
  const cash = [];
  const card = [];
  for (const order of orders) {
    const amountToCollect = getAmountToCollect(order);
    if (amountToCollect !== null && amountToCollect <= 0) continue;

    const methods = Array.isArray(order.payment_raw?.methods) ? order.payment_raw.methods : [];
    const offlineMethods = methods
      .filter((method) => typeof method?.type === 'string' && method.type.toUpperCase() === 'OFFLINE')
      .map((method) => typeof method.method === 'string' ? method.method.trim().toUpperCase() : '');
    const label = order.display_id ? `#${order.display_id}` : `#${order.id.slice(0, 8)}`;
    if (offlineMethods.includes('CASH') ||
        (!offlineMethods.length && order.payment_category === 'dinheiro')) cash.push(label);
    if (offlineMethods.some((method) => ['CREDIT', 'DEBIT', 'MEAL_VOUCHER', 'FOOD_VOUCHER'].includes(method)) ||
        (!offlineMethods.length && ['debito', 'credito'].includes(order.payment_category))) card.push(label);
  }
  return { cash, card };
}
