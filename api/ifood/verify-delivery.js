import { waitUntil } from '@vercel/functions';
import { supabaseAdmin } from '../../lib/supabaseAdmin.js';
import { canAccessDeliveries } from '../../lib/deliveryAccess.js';
import { verifyDeliveryCode } from '../../lib/ifood.js';
import { recordDriverEarnings } from '../../lib/driverRouteEarnings.js';
import { checkDeliveryTokenConfiguration, openDeliveryToken, sealDeliveryToken } from '../../lib/deliveryConfirmationToken.js';
import { finalizeDelivery, publicProgress, readDeliveryProgress } from '../../lib/deliveryConfirmationFinalizer.js';

const ORDER_FIELDS = 'id, fulfillment_type, status, driver_id, ifood_order_id, ifood_customer_id, latitude, longitude, route_latitude, route_longitude, delivery_confirmation_progress(state, driver_id)';

export function createVerifyDeliveryHandler({
  db,
  verifyCode,
  recordEarnings,
  scheduleBackground
}) {
  function scheduleFinalization({ order, requesterId, isAdmin, receiptToken }) {
    const background = new Promise(resolve => setTimeout(resolve, 0))
      .then(() => finalizeDelivery({ db, order, requesterId, isAdmin, receiptToken, recordEarnings }))
      .catch(error => {
        console.error('=== [VERIFY-DELIVERY] falha na tarefa de finalização ===', {
          orderId: order.id,
          code: error.code || null
        });
      });
    scheduleBackground(background);
  }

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
        return res.status(200).json(publicProgress(await readDeliveryProgress(db, order.id)));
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
      if (progressRelation.state !== 'complete') {
        try {
          scheduleFinalization({ order, requesterId, isAdmin, receiptToken: null });
        } catch (error) {
          console.error('=== [VERIFY-DELIVERY] falha ao agendar finalização pendente ===', {
            orderId,
            code: error.code || null
          });
          return res.status(503).json({ error: 'A confirmação foi recebida, mas o processamento não pôde ser agendado. Contate o suporte.', uncertain: true });
        }
      }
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

    let result;
    try {
      result = await verifyCode(order.ifood_order_id, codeToUse);
    } catch (error) {
      console.error('=== [VERIFY-DELIVERY] resultado do iFood indisponível ===', { orderId });
      return res.status(502).json({ error: 'Não foi possível confirmar o resultado no iFood. Consulte o estado antes de tentar novamente.', uncertain: true });
    }
    if (result?.valid === false) return res.status(200).json({ valid: false });
    if (result?.valid !== true) {
      console.error('=== [VERIFY-DELIVERY] resposta inesperada do iFood ===', { orderId });
      return res.status(502).json({ error: 'Não foi possível determinar o resultado no iFood. Consulte o estado antes de tentar novamente.', uncertain: true });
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
        code: codeToUse,
        confirmedAt
      }, 'receipt', 24 * 60 * 60 * 1000);
    } catch (error) {
      console.error('=== [VERIFY-DELIVERY] falha ao gerar comprovante após confirmação ===', { orderId });
      return res.status(503).json({ error: 'iFood confirmou o código, mas não foi possível registrar a confirmação. Contate o suporte.', uncertain: true });
    }

    try {
      scheduleFinalization({ order, requesterId, isAdmin, receiptToken });
    } catch (error) {
      console.error('=== [VERIFY-DELIVERY] falha ao agendar finalização ===', { orderId, code: error.code || null });
      return res.status(503).json({
        error: 'iFood confirmou o código, mas o processamento não pôde ser agendado. Contate o suporte.',
        uncertain: true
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
