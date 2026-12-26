import { randomUUID } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { supabaseAdmin } from '../../lib/supabaseAdmin.js';
import { canAccessDeliveries } from '../../lib/deliveryAccess.js';
import { verifyDeliveryCode } from '../../lib/ifood.js';
import { recordDriverEarnings } from '../../lib/driverRouteEarnings.js';
import { checkDeliveryTokenConfiguration, openDeliveryToken, sealDeliveryToken } from '../../lib/deliveryConfirmationToken.js';
import { finalizeDelivery, publicProgress, readDeliveryProgress } from '../../lib/deliveryConfirmationFinalizer.js';

const ORDER_FIELDS = 'id, status, driver_id, fulfillment_type, ifood_order_id, ifood_customer_id, latitude, longitude, route_latitude, route_longitude, delivery_verification_token, delivery_verification_driver_id, delivery_verification_until, delivery_confirmation_progress(state, driver_id)';
const VERIFICATION_RESERVATION_SECONDS = 60;

function verificationInProgress(order) {
  return Boolean(order.delivery_verification_until) && Date.parse(order.delivery_verification_until) > Date.now();
}

const CLAIM_ERRORS = {
  busy: [409, 'Já existe uma verificação deste pedido em andamento. Aguarde alguns segundos e consulte a situação.'],
  uncertain: [409, 'O resultado anterior é incerto e requer revisão manual. Não envie o código novamente.'],
  driver_changed: [409, 'O entregador responsável pelo pedido mudou'],
  invalid_status: [409, 'A entrega só pode ser confirmada depois do despacho'],
  not_delivery: [409, 'Pedidos de retirada ou com entrega do iFood não são confirmados pelo entregador'],
  not_found: [404, 'Pedido não encontrado']
};

export function createVerifyDeliveryHandler({
  db,
  verifyCode,
  recordEarnings,
  scheduleBackground
}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const jwt = (req.headers.authorization || '').replace('Bearer ', '');
    const { data: userData, error: userError } = await db.auth.getUser(jwt);
    if (userError || !userData?.user) return res.status(401).json({ error: 'Não autenticado' });
    const requesterId = userData.user.id;
    const { data: profile, error: profileError } = await db.from('profiles')
      .select('role, driver_approved').eq('id', requesterId).single();
    if (profileError || !canAccessDeliveries(profile)) return res.status(403).json({ error: 'Sem permissão' });
    const isAdmin = profile.role === 'admin';
    const { orderId, code, useStoredCode, storedCodeCredential, receipt, action = 'verify' } = req.body || {};
    if (!['verify', 'status', 'finalize', 'list'].includes(action)) {
      return res.status(400).json({ error: 'Ação inválida' });
    }

    res.setHeader('Cache-Control', 'no-store');
    if (action === 'list') {
      const { data, error } = await db.from('delivery_confirmation_progress')
        .select('order_id, orders!inner(id, driver_id, customer_name, display_id)')
        .eq('driver_id', requesterId)
        .eq('state', 'pending')
        .eq('orders.fulfillment_type', 'delivery')
        .eq('orders.driver_id', requesterId);
      if (error) {
        console.error('=== [VERIFY-DELIVERY] falha ao listar confirmações pendentes ===', { error: error.code });
        return res.status(500).json({ error: 'Não foi possível carregar as confirmações pendentes' });
      }
      return res.status(200).json({ pending: (data || []).map(row => row.orders) });
    }

    if (!orderId) return res.status(400).json({ error: 'orderId é obrigatório' });
    const { data: order, error: orderError } = await db.from('orders')
      .select(ORDER_FIELDS).eq('id', orderId).single();
    if (orderError || !order) return res.status(404).json({ error: 'Pedido não encontrado' });

    if (order.fulfillment_type !== 'delivery' || (!isAdmin && order.driver_id !== requesterId)) {
      return res.status(403).json({ error: 'Sem permissão para confirmar esse pedido' });
    }

    const progressRelation = Array.isArray(order.delivery_confirmation_progress)
      ? order.delivery_confirmation_progress[0]
      : order.delivery_confirmation_progress;
    if (progressRelation && progressRelation.driver_id !== order.driver_id) {
      return res.status(409).json({ error: 'O entregador responsável pelo pedido mudou' });
    }

    if (action === 'status') {
      try {
        const progress = publicProgress(await readDeliveryProgress(db, order.id));
        if (progress.state === 'not_found') {
          // Sem comprovante: o webhook CON pode ter concluído, ou uma verificação incerta ainda está reservada.
          if (verificationInProgress(order)) return res.status(200).json({ state: 'verifying' });
          if (order.delivery_verification_token) return res.status(200).json({ state: 'uncertain' });
          if (order.status === 'entregue') return res.status(200).json({ state: 'complete' });
        }
        return res.status(200).json(progress);
      } catch (error) {
        console.error('=== [VERIFY-DELIVERY] falha ao consultar progresso ===', { orderId, error: error.code });
        return res.status(500).json({ error: 'Não foi possível consultar a confirmação' });
      }
    }

    if (action === 'finalize') {
      try {
        const background = finalizeDelivery({ db, order, requesterId, isAdmin, receiptToken: receipt, recordEarnings })
          .catch(error => {
            console.error('=== [VERIFY-DELIVERY] falha na tarefa de finalização ===', { orderId, code: error.code || null });
          });
        scheduleBackground(background);
        return res.status(200).json({ state: 'running' });
      } catch (error) {
        console.error('=== [VERIFY-DELIVERY] falha ao iniciar finalização ===', { orderId, code: error.code || null });
        return res.status(503).json({ error: 'Não foi possível finalizar a entrega. Tente novamente.' });
      }
    }

    if (progressRelation) {
      return res.status(200).json({ valid: true, state: progressRelation.state });
    }
    if (order.status !== 'em_rota') {
      return res.status(409).json({ error: 'A entrega só pode ser confirmada depois do despacho' });
    }

    try {
      checkDeliveryTokenConfiguration();
    } catch (error) {
      console.error('=== [VERIFY-DELIVERY] configuração de credencial indisponível ===', { orderId, error: error.message });
      return res.status(503).json({ error: 'Configuração de confirmação indisponível' });
    }

    let codeToUse = code;
    if (useStoredCode) {
      let saved;
      try {
        saved = openDeliveryToken(storedCodeCredential, 'stored-code');
      } catch {
        return res.status(400).json({
          error: 'Credencial do código salvo inválida ou expirada. Atualize o código salvo.',
          errorCode: 'STORED_CODE_CREDENTIAL_INVALID'
        });
      }
      if (saved.orderId !== order.id || saved.requesterId !== requesterId ||
          saved.driverId !== order.driver_id || saved.customerId !== order.ifood_customer_id) {
        return res.status(403).json({ error: 'Credencial do código salvo não corresponde ao pedido' });
      }
      codeToUse = saved.code;
    }
    if (typeof codeToUse !== 'string' || !codeToUse) {
      return res.status(400).json({ error: 'Código não informado' });
    }

    // Reserva curta e persistente na linha do pedido: impede reatribuir durante a chamada ao iFood.
    const verificationToken = randomUUID();
    const { data: claim, error: claimError } = await db.rpc('claim_delivery_verification', {
      p_order_id: order.id,
      p_driver_id: order.driver_id,
      p_token: verificationToken,
      p_seconds: VERIFICATION_RESERVATION_SECONDS
    });
    if (claimError) {
      console.error('=== [VERIFY-DELIVERY] falha ao reservar verificação ===', { orderId, error: claimError.code || null });
      return res.status(503).json({ error: 'Não foi possível iniciar a verificação. Tente novamente.' });
    }
    if (claim === 'confirmed') {
      return res.status(200).json({ valid: true, state: publicProgress(await readDeliveryProgress(db, order.id)).state });
    }
    if (claim !== 'claimed') {
      const [status, message] = CLAIM_ERRORS[claim] || [409, 'Não foi possível verificar este pedido agora'];
      return res.status(status).json({ error: message, ...(claim === 'busy' ? { state: 'verifying' } : {}),
        ...(claim === 'uncertain' ? { state: 'uncertain', uncertain: true } : {}) });
    }

    let result;
    try {
      result = await verifyCode(order.ifood_order_id, codeToUse);
    } catch (error) {
      // O bloqueio de atribuição expira, mas o marcador incerto permanece para impedir crédito inseguro.
      console.error('=== [VERIFY-DELIVERY] resultado do iFood indisponível ===', { orderId });
      return res.status(502).json({ error: 'Não foi possível confirmar o resultado no iFood. Consulte a situação antes de tentar novamente.', uncertain: true });
    }
    if (result?.valid === false) {
      const { data: released, error: releaseError } = await db.rpc('release_delivery_verification', {
        p_order_id: order.id,
        p_token: verificationToken
      });
      if (releaseError) {
        console.error('=== [VERIFY-DELIVERY] falha ao liberar reserva ===', { orderId, error: releaseError.code || null });
      } else if (released) {
        try {
          await recordEarnings(db, order);
        } catch (error) {
          console.error('=== [VERIFY-DELIVERY] falha ao reconciliar repasse ===', { orderId, error: error.code || null });
        }
      }
      return res.status(200).json({ valid: false });
    }
    if (result?.valid !== true) {
      console.error('=== [VERIFY-DELIVERY] resposta inesperada do iFood ===', { orderId });
      return res.status(502).json({ error: 'Não foi possível determinar o resultado no iFood. Consulte a situação antes de tentar novamente.', uncertain: true });
    }

    const confirmedAt = new Date().toISOString();
    let receiptToken;
    try {
      receiptToken = sealDeliveryToken({
        orderId: order.id,
        ifoodOrderId: order.ifood_order_id,
        driverId: order.driver_id,
        customerId: order.ifood_customer_id,
        requesterId,
        verificationToken,
        code: codeToUse,
        confirmedAt
      }, 'receipt', 24 * 60 * 60 * 1000);
    } catch (error) {
      console.error('=== [VERIFY-DELIVERY] falha ao gerar comprovante após confirmação ===', { orderId });
      return res.status(503).json({ error: 'iFood confirmou o código, mas não foi possível registrar a confirmação. Contate o suporte.', uncertain: true });
    }

    // Grava o comprovante na mesma linha bloqueada, somente se a reserva ainda é deste entregador.
    const { data: recorded, error: recordError } = await db.rpc('record_delivery_verification_receipt', {
      p_order_id: order.id,
      p_token: verificationToken,
      p_driver_id: order.driver_id,
      p_receipt: receiptToken,
      p_confirmed_at: confirmedAt
    });
    if (recordError) {
      // O marcador persiste; o comprovante permite repetir a gravação atômica sem reenviar o código.
      console.error('=== [VERIFY-DELIVERY] falha ao gravar comprovante ===', { orderId, error: recordError.code || null });
      return res.status(200).json({ valid: true, state: 'running', receipt: receiptToken, recorded: false });
    }
    if (recorded === 'driver_changed' || recorded === 'not_found') {
      console.error('=== [VERIFY-DELIVERY] reserva perdida após aceite do iFood ===', { orderId, recorded });
      return res.status(409).json({
        error: 'O iFood aceitou o código, mas o entregador do pedido mudou durante a verificação. O repasse não foi atribuído automaticamente; contate o suporte.',
        accepted: true
      });
    }

    res.status(200).json({ valid: true, state: 'running', receipt: receiptToken });
  };
}

export default createVerifyDeliveryHandler({
  db: supabaseAdmin,
  verifyCode: verifyDeliveryCode,
  recordEarnings: recordDriverEarnings,
  scheduleBackground: waitUntil
});
