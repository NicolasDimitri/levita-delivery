import { ensureStoreMetrics, getCachedStoreRoute } from './storeRouteMetrics.js';
import { isEligibleForDriverCredit, isOwnDelivery } from './orderFulfillment.js';

export const MISSING_ROUTE_METRICS_ERROR = 'Métricas de rota pendentes';

const CREDIT_ORDER_FIELDS = 'id, status, driver_id, fulfillment_type, ifood_dispatched_at, latitude, longitude, route_latitude, route_longitude';

export function earningsForDistance(meters) {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) {
    throw new Error('Distância da rota inválida');
  }
  if (meters <= 2500) return 5;
  if (meters <= 3500) return 6;
  if (meters <= 4500) return 7;
  return 8;
}

async function loadCreditOrder(db, orderId) {
  const { data, error } = await db.from('orders').select(CREDIT_ORDER_FIELDS).eq('id', orderId).maybeSingle();
  if (error) throw error;
  return data;
}

// Registra o crédito de quem saiu com o pedido. Sempre relê o pedido no banco para usar o
// entregador atual e a prova de despacho, evitando creditar com dados antigos do evento.
// Não chama o ORS: o valor vem da métrica shortest salva na criação; sem métrica, fica pendente.
export async function recordDriverEarnings(db, orderRef) {
  const order = await loadCreditOrder(db, orderRef.id);
  if (!order) throw new Error('Pedido não encontrado para registrar o repasse');
  if (!['entregue', 'cancelado'].includes(order.status) || !isEligibleForDriverCredit(order)) {
    return { skipped: true };
  }
  const { error: insertError } = await db.from('delivery_history').upsert({
    order_id: order.id,
    driver_id: order.driver_id,
    valor_entrega: null
  }, { onConflict: 'order_id', ignoreDuplicates: true });
  if (insertError) throw insertError;
  return calculatePendingEarnings(db, order);
}

export async function calculatePendingEarnings(db, order) {
  const { data: history, error: lookupError } = await db.from('delivery_history')
    .select('id, driver_id, valor_entrega')
    .eq('order_id', order.id)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!history) throw new Error('Histórico da entrega não encontrado');
  if (history.driver_id !== order.driver_id) throw new Error('Histórico pertence a outro entregador');
  if (history.valor_entrega === undefined) throw new Error('Valor do repasse não foi retornado');
  if (history.valor_entrega !== null) return { pending: false };

  let route;
  try {
    const cached = await getCachedStoreRoute(db, order);
    if (!cached) throw new Error(MISSING_ROUTE_METRICS_ERROR);
    const distance = Number(cached.shortest_distance_meters);
    route = { distance, amount: earningsForDistance(distance) };
  } catch (error) {
    console.error('Repasse da entrega pendente', { orderId: order.id, error: error.message });
    const { error: updateError } = await db.from('delivery_history')
      .update({ route_error: error.message })
      .eq('id', history.id)
      .eq('driver_id', order.driver_id)
      .is('valor_entrega', null);
    if (updateError) throw updateError;
    return { pending: true, error: error.message };
  }

  const { error: updateError } = await db.from('delivery_history')
    .update({ valor_entrega: route.amount, route_distance_meters: route.distance, route_error: null })
    .eq('id', history.id)
    .eq('driver_id', order.driver_id)
    .is('valor_entrega', null);
  if (updateError) throw updateError;
  const { data: savedHistory, error: savedError } = await db.from('delivery_history')
    .select('driver_id, valor_entrega')
    .eq('order_id', order.id)
    .maybeSingle();
  if (savedError) throw savedError;
  if (!savedHistory || savedHistory.driver_id !== order.driver_id ||
      savedHistory.valor_entrega === null || savedHistory.valor_entrega === undefined) {
    throw new Error('Repasse não foi confirmado para o entregador');
  }
  return { pending: false };
}

// Calcula métricas (ORS) somente de pedidos de entrega própria sem cache e, depois de salvas,
// completa repasses que ficaram pendentes, sem nova chamada de rota.
export async function ensureMetricsAndFillEarnings(db, orders, apiKey, { ensure = ensureStoreMetrics, fetchImpl } = {}) {
  const deliveryOrders = (orders || []).filter(isOwnDelivery);
  if (!deliveryOrders.length) return [];
  const metrics = await ensure(db, deliveryOrders, apiKey, fetchImpl);
  const withMetrics = metrics.map(metric => metric.orderId);
  if (withMetrics.length) {
    try {
      await fillPendingEarningsFromCache(db, withMetrics);
    } catch (fillError) {
      // A reconciliação agendada tenta de novo só com o banco; a métrica já ficou salva.
      console.error('Não foi possível completar repasses pendentes', fillError.message);
    }
  }
  return metrics;
}

// Depois que as métricas são salvas, completa repasses pendentes usando apenas o cache.
export async function fillPendingEarningsFromCache(db, orderIds) {
  const ids = [...new Set((orderIds || []).filter(Boolean))];
  const result = { filled: 0, pending: 0 };
  if (!ids.length) return result;
  const { data: histories, error } = await db.from('delivery_history')
    .select('order_id').in('order_id', ids).is('valor_entrega', null);
  if (error) throw error;
  for (const { order_id: orderId } of histories || []) {
    const order = await loadCreditOrder(db, orderId);
    if (!order?.driver_id) continue;
    try {
      const outcome = await calculatePendingEarnings(db, order);
      if (outcome.pending) result.pending += 1;
      else result.filled += 1;
    } catch (fillError) {
      console.error('Não foi possível completar repasse pendente', { orderId, error: fillError.message });
      result.pending += 1;
    }
  }
  return result;
}
