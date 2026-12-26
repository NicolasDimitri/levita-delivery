import { calculatePendingEarnings } from './driverRouteEarnings.js';
import { isOwnDelivery } from './orderFulfillment.js';

export const ORDER_ADJUSTMENT_ACTIONS = ['credit_driver', 'open_dispute', 'resolve_dispute'];

const ORDER_FIELDS = 'id, status, driver_id, fulfillment_type, ifood_dispatched_at, latitude, longitude, route_latitude, route_longitude';

function fail(status, error) {
  return { status, body: { error } };
}

async function loadOrder(db, orderId) {
  const { data, error } = await db.from('orders').select(ORDER_FIELDS).eq('id', orderId).maybeSingle();
  if (error) throw error;
  return data;
}

// Correção manual do repasse: credita o entregador atual (ou outro entregador escolhido pelo
// administrador) quando o evento de despacho/conclusão não chegou. Nunca sobrescreve um
// histórico existente; estornos e diferenças seguem pelo ajuste de saldo.
async function creditDriver(db, order, driverId) {
  if (!['entregue', 'cancelado'].includes(order.status)) {
    return fail(409, 'O repasse manual só vale para pedidos entregues ou cancelados.');
  }
  if (!isOwnDelivery(order)) return fail(409, 'Retirada no balcão e entrega do iFood não geram repasse.');
  const targetDriver = driverId || order.driver_id;
  if (!targetDriver) return fail(409, 'Escolha o entregador que saiu com o pedido.');
  const { data: profile, error } = await db.from('profiles').select('id, role, driver_approved').eq('id', targetDriver).maybeSingle();
  if (error) throw error;
  if (profile?.role !== 'driver' || profile.driver_approved !== true) return fail(400, 'Entregador não aprovado.');

  const { data: existing, error: existingError } = await db.from('delivery_history')
    .select('driver_id').eq('order_id', order.id).maybeSingle();
  if (existingError) throw existingError;
  if (existing) {
    return fail(409, 'O repasse deste pedido já foi registrado. Use o ajuste de saldo para corrigir valores.');
  }
  const { data: inserted, error: insertError } = await db.from('delivery_history').upsert({
    order_id: order.id, driver_id: targetDriver, valor_entrega: null
  }, { onConflict: 'order_id', ignoreDuplicates: true }).select('order_id');
  if (insertError) throw insertError;
  if (!inserted?.length) return fail(409, 'O repasse deste pedido já foi registrado. Use o ajuste de saldo para corrigir valores.');

  const outcome = await calculatePendingEarnings(db, { ...order, driver_id: targetDriver });
  return { status: 200, body: { ok: true, pending: outcome.pending, error: outcome.error } };
}

// Contestação é um registro local do administrador; nada é enviado ao iFood.
async function openDispute(db, order, userId, reason) {
  if (order.status !== 'cancelado') return fail(409, 'Só é possível contestar pedidos cancelados.');
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text.length > 500) return fail(400, 'Descreva a contestação em até 500 caracteres.');
  const { data, error } = await db.from('order_disputes').upsert({
    order_id: order.id, status: 'open', reason: text || null, opened_by: userId
  }, { onConflict: 'order_id', ignoreDuplicates: true }).select('order_id');
  if (error) throw error;
  if (!data?.length) return fail(409, 'Este pedido já tem uma contestação registrada.');
  return { status: 200, body: { ok: true, status: 'open' } };
}

async function resolveDispute(db, order, userId, { outcome, amount, notes }) {
  if (!['reimbursed', 'rejected'].includes(outcome)) return fail(400, 'Resultado da contestação inválido.');
  let reimbursedAmount = null;
  if (outcome === 'reimbursed') {
    reimbursedAmount = Number(amount);
    if (amount === '' || amount === null || amount === undefined ||
        !Number.isFinite(reimbursedAmount) || reimbursedAmount < 0 || reimbursedAmount > 100000) {
      return fail(400, 'Informe o valor ressarcido pelo iFood.');
    }
    reimbursedAmount = Math.round(reimbursedAmount * 100) / 100;
  }
  const text = typeof notes === 'string' ? notes.trim() : '';
  if (text.length > 500) return fail(400, 'Use até 500 caracteres nas observações.');
  const { data, error } = await db.from('order_disputes').update({
    status: outcome,
    reimbursed_amount: reimbursedAmount,
    notes: text || null,
    resolved_by: userId,
    resolved_at: new Date().toISOString()
  }).eq('order_id', order.id).eq('status', 'open').select('order_id');
  if (error) throw error;
  if (!data?.length) return fail(409, 'Não há contestação em aberto para este pedido.');
  return { status: 200, body: { ok: true, status: outcome, reimbursedAmount } };
}

export async function handleOrderAdjustment(db, { action, orderId, userId, body = {} }) {
  if (!ORDER_ADJUSTMENT_ACTIONS.includes(action)) return fail(400, 'action inválida');
  if (typeof orderId !== 'string' || !orderId) return fail(400, 'orderId é obrigatório');
  const order = await loadOrder(db, orderId);
  if (!order) return fail(404, 'Pedido não encontrado');
  if (action === 'credit_driver') return creditDriver(db, order, body.driverId || null);
  if (action === 'open_dispute') return openDispute(db, order, userId, body.reason);
  return resolveDispute(db, order, userId, body);
}
