import { isOwnDelivery } from '../../lib/orderFulfillment.js';

export const ACTIVE_STATUSES = ['recebido', 'em_preparo', 'pronto', 'em_rota'];
const ACCEPT_WINDOW_MS = 8 * 60 * 1000;

export function shortName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] || 'Cliente';
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export function formatClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function getPredictionTone(target, start, now = Date.now()) {
  const end = target ? new Date(target).getTime() : NaN;
  const beginning = start ? new Date(start).getTime() : NaN;
  if (!Number.isFinite(end)) return 'neutral';
  const remaining = end - now;
  if (remaining <= 0) return 'late';
  if (!Number.isFinite(beginning) || beginning >= end) return 'neutral';
  const fraction = remaining / (end - beginning);
  return fraction <= 0.25 ? 'late' : fraction <= 0.5 ? 'warn' : 'neutral';
}

export function getTimeBadge(order, now = Date.now()) {
  if (!ACTIVE_STATUSES.includes(order.status)) return null;
  let target = null;
  let label = 'Previsão';
  if (order.status === 'recebido') {
    target = order.created_at ? new Date(order.created_at).getTime() + ACCEPT_WINDOW_MS : NaN;
    label = 'Aceitar';
  } else if (order.delivery_date_time) {
    target = new Date(order.delivery_date_time).getTime();
  }
  if (target == null || Number.isNaN(target)) return null;
  const remaining = target - now;
  if (remaining <= 0) return { tone: 'late', text: `Atrasado ${formatClock(-remaining)}` };
  return {
    tone: label === 'Aceitar' ? 'warn' : getPredictionTone(order.delivery_date_time, order.order_created_at || order.subtotal?.createdAt, now),
    text: `${label} ${formatClock(remaining)}`
  };
}

export const BADGE_TONES = {
  warn: 'bg-[#FFF1CC] text-[#7A4E00]',
  late: 'bg-[#FDE7E4] text-[#B42318]',
  neutral: 'bg-[#EEF0F2] text-[#4A4D54]',
  online: 'bg-[#E3F4EA] text-[#0F6B3C]'
};

export function paymentInfo(order) {
  const online = order.payment_category === 'online';
  const category = String(order.payment_category || 'dinheiro');
  return {
    online,
    label: online ? 'Online' : category.charAt(0).toUpperCase() + category.slice(1)
  };
}

export function countItems(order) {
  return (order.order_items || []).reduce((total, item) => total + Number(item.quantity || 0), 0);
}

export const FULFILLMENT_LABELS = {
  pickup: 'Retirada no balcão',
  external: 'Entrega pelo iFood'
};

export function fulfillmentLabel(order) {
  return isOwnDelivery(order) ? null : (FULFILLMENT_LABELS[order.fulfillment_type] || 'Sem entrega própria');
}

// Valor a cobrar do cliente na entrega. Fonte única para admin e entregador:
// usa payment_raw.pending quando informado (inclusive 0 ou pagamento parcial);
// sem esse dado, pedido online não cobra nada e os demais cobram o total
// (null quando nem o total é conhecido).
export function getAmountToCollect(order) {
  const rawPending = order?.payment_raw?.pending;
  if (rawPending !== null && rawPending !== undefined && rawPending !== '') {
    const pending = Number(rawPending);
    if (Number.isFinite(pending) && pending >= 0) return pending;
  }
  if (order?.payment_category === 'online') return 0;
  const total = Number(order?.total_value);
  return order?.total_value !== null && order?.total_value !== undefined && Number.isFinite(total) ? total : null;
}

// Repasse do entregador: valor registrado no histórico ou estimado pela métrica
// shortest salva. Sem um dos dois, fica pendente — nunca inventa valor.
export function describeDeliveryFee(order, fee) {
  if (!isOwnDelivery(order) || fee === undefined) return null;
  const amount = Number(fee?.amount);
  if (fee && Number.isFinite(amount)) {
    return { pending: false, amount, label: fee.source === 'history' ? 'registrado' : 'estimado' };
  }
  return { pending: true };
}
