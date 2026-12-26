import { randomUUID } from 'node:crypto';
import { openDeliveryToken } from './deliveryConfirmationToken.js';

const ORDER_FIELDS = 'id, status, driver_id, ifood_order_id, ifood_customer_id, latitude, longitude, route_latitude, route_longitude';
const LEASE_MS = 120000;

function check(error) {
  if (error) throw error;
}

function receiptMatchesOrder(receipt, order) {
  return receipt.orderId === order.id &&
    receipt.driverId === order.driver_id &&
    receipt.ifoodOrderId === order.ifood_order_id &&
    receipt.customerId === order.ifood_customer_id &&
    typeof receipt.code === 'string' && receipt.code.length > 0 &&
    typeof receipt.confirmedAt === 'string' && Number.isFinite(Date.parse(receipt.confirmedAt));
}

export async function readDeliveryProgress(db, orderId) {
  const { data, error } = await db.from('delivery_confirmation_progress')
    .select('order_id, driver_id, receipt, confirmed_at, state, lease_token, lease_until, last_error')
    .eq('order_id', orderId)
    .maybeSingle();
  check(error);
  return data;
}

export function publicProgress(progress) {
  if (!progress) return { state: 'not_found' };
  if (progress.state === 'complete') return { state: 'complete' };
  if (progress.lease_until && Date.parse(progress.lease_until) > Date.now()) return { state: 'running' };
  return { state: progress.last_error ? 'failed' : 'pending' };
}

export async function finalizeDelivery({ db, order, requesterId, isAdmin, receiptToken, recordEarnings }) {
  let progress = await readDeliveryProgress(db, order.id);
  if (!progress) {
    const receipt = openDeliveryToken(receiptToken, 'receipt');
    if (!receiptMatchesOrder(receipt, order) || receipt.requesterId !== requesterId) {
      throw new Error('Comprovante não corresponde ao pedido ou usuário');
    }
    const { data: recorded, error } = await db.rpc('record_delivery_verification_receipt', {
      p_order_id: order.id,
      p_token: receipt.verificationToken,
      p_driver_id: receipt.driverId,
      p_receipt: receiptToken,
      p_confirmed_at: receipt.confirmedAt
    });
    check(error);
    if (!['recorded', 'confirmed'].includes(recorded)) {
      throw new Error('Não foi possível vincular o comprovante ao entregador');
    }
    progress = await readDeliveryProgress(db, order.id);
    if (!progress) throw new Error('Progresso da confirmação não encontrado após gravação');
  }
  if (progress.driver_id !== order.driver_id || (!isAdmin && order.driver_id !== requesterId)) {
    throw new Error('O entregador responsável pelo pedido mudou');
  }
  if (progress.state === 'complete') return { state: 'complete' };

  const leaseToken = randomUUID();
  const now = new Date();
  const { data: claimed, error: claimError } = await db.from('delivery_confirmation_progress')
    .update({
      lease_token: leaseToken,
      lease_until: new Date(now.getTime() + LEASE_MS).toISOString(),
      last_error: null,
      updated_at: now.toISOString()
    })
    .eq('order_id', order.id)
    .eq('state', 'pending')
    .or(`lease_until.is.null,lease_until.lt.${now.toISOString()}`)
    .select('order_id, driver_id, receipt, confirmed_at, state, lease_token, lease_until, last_error')
    .maybeSingle();
  check(claimError);
  if (!claimed) return publicProgress(await readDeliveryProgress(db, order.id));

  let stage = 'comprovante';
  try {
    const receipt = openDeliveryToken(claimed.receipt, 'receipt', { allowExpired: true });
    if (!receiptMatchesOrder(receipt, order)) throw new Error('Comprovante não corresponde ao pedido');

    stage = 'pedido';
    let update = db.from('orders')
      .update({ status: 'entregue', delivery_code_confirmado: receipt.code, delivered_at: receipt.confirmedAt })
      .eq('id', order.id)
      .eq('status', 'em_rota');
    update = receipt.driverId ? update.eq('driver_id', receipt.driverId) : update.is('driver_id', null);
    const { data: updatedOrder, error: updateError } = await update.select(ORDER_FIELDS).maybeSingle();
    check(updateError);
    let deliveredOrder = updatedOrder;
    if (!deliveredOrder) {
      const { data: latest, error: latestError } = await db.from('orders').select(ORDER_FIELDS)
        .eq('id', order.id).maybeSingle();
      check(latestError);
      if (!latest || latest.status !== 'entregue' || latest.driver_id !== receipt.driverId) {
        throw new Error('O pedido mudou de estado ou de entregador durante a confirmação');
      }
      let saveCode = db.from('orders').update({ delivery_code_confirmado: receipt.code })
        .eq('id', order.id).eq('status', 'entregue');
      saveCode = receipt.driverId ? saveCode.eq('driver_id', receipt.driverId) : saveCode.is('driver_id', null);
      const { data: savedOrder, error: saveError } = await saveCode.select(ORDER_FIELDS).maybeSingle();
      check(saveError);
      if (!savedOrder) throw new Error('Não foi possível salvar o código no pedido');
      deliveredOrder = savedOrder;
    }

    if (receipt.customerId) {
      stage = 'cliente';
      const { data: savedCustomer, error: customerError } = await db.from('clientes')
        .update({
          ultimo_codigo_confirmacao: receipt.code,
          ultimo_codigo_confirmado_em: receipt.confirmedAt
        })
        .eq('ifood_customer_id', receipt.customerId)
        .or(`ultimo_codigo_confirmado_em.is.null,ultimo_codigo_confirmado_em.lte.${receipt.confirmedAt}`)
        .select('ultimo_codigo_confirmado_em')
        .maybeSingle();
      check(customerError);
      if (!savedCustomer) {
        const { data: current, error: currentError } = await db.from('clientes')
          .select('ultimo_codigo_confirmado_em')
          .eq('ifood_customer_id', receipt.customerId)
          .maybeSingle();
        check(currentError);
        if (!current?.ultimo_codigo_confirmado_em ||
            Date.parse(current.ultimo_codigo_confirmado_em) <= Date.parse(receipt.confirmedAt)) {
          throw new Error('Não foi possível salvar o código do cliente');
        }
      }
    }

    if (deliveredOrder.driver_id) {
      stage = 'repasse';
      const { data: history, error: historyError } = await db.from('delivery_history')
        .select('valor_entrega, route_error')
        .eq('order_id', order.id)
        .maybeSingle();
      check(historyError);
      const routeFailureAlreadyRecorded = history?.valor_entrega == null && Boolean(history?.route_error);
      if (!routeFailureAlreadyRecorded) {
        await recordEarnings(db, deliveredOrder);
      }
    }

    stage = 'progresso';
    const { data: completed, error: completionError } = await db.from('delivery_confirmation_progress')
      .update({ state: 'complete', lease_token: null, lease_until: null, last_error: null, updated_at: new Date().toISOString() })
      .eq('order_id', order.id).eq('lease_token', leaseToken)
      .select('order_id').maybeSingle();
    check(completionError);
    if (!completed) return publicProgress(await readDeliveryProgress(db, order.id));
    return { state: 'complete' };
  } catch (error) {
    console.error('=== [VERIFY-DELIVERY] falha na finalização ===', { orderId: order.id, stage, code: error.code || null });
    const { error: saveError } = await db.from('delivery_confirmation_progress')
      .update({ lease_token: null, lease_until: null, last_error: 'Falha ao finalizar entrega', updated_at: new Date().toISOString() })
      .eq('order_id', order.id).eq('lease_token', leaseToken);
    if (saveError) console.error('=== [VERIFY-DELIVERY] falha ao registrar erro de finalização ===', { orderId: order.id, code: saveError.code || null });
    return { state: 'failed' };
  }
}
