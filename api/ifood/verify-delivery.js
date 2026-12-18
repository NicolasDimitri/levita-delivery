// Chamado pela tela do entregador quando ele confirma uma entrega.
// Body esperado: { orderId: <uuid do supabase>, code?: string, useStoredCode?: boolean }

import { waitUntil as vercelWaitUntil } from '@vercel/functions';
import { supabaseAdmin } from '../../lib/supabaseAdmin.js';
import { verifyDeliveryCode } from '../../lib/ifood.js';
import { recordDriverEarnings } from '../../lib/driverRouteEarnings.js';

export function createVerifyDeliveryHandler({
  db = supabaseAdmin,
  verifyCode = verifyDeliveryCode,
  waitUntil = vercelWaitUntil,
  recordEarnings = recordDriverEarnings,
  logger = console
} = {}) {
  return async function handler(req, res) {
    logger.log('=== [API /api/ifood/verify-delivery] REQUISIÇÃO RECEBIDA ===', {
      method: req.method,
      url: req.url,
      hasAuth: Boolean(req.headers.authorization),
      query: req.query
    });

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const authHeader = req.headers.authorization || '';
    const jwt = authHeader.replace('Bearer ', '');

    const { data: userData, error: userError } = await db.auth.getUser(jwt);
    if (userError || !userData?.user) {
      logger.log('=== [API /api/ifood/verify-delivery] FALHA NA AUTENTICAÇÃO ===');
      return res.status(401).json({ error: 'Não autenticado' });
    }
    const requesterId = userData.user.id;

    const { orderId, code, useStoredCode } = req.body || {};

    logger.log('=== [VERIFY-DELIVERY] requisição recebida do app do entregador ===', {
      orderId,
      hasCode: Boolean(code),
      useStoredCode,
      requesterId
    });

    if (!orderId) {
      return res.status(400).json({ error: 'orderId é obrigatório' });
    }

    const { data: order, error: orderError } = await db
      .from('orders')
      .select('id, status, driver_id, ifood_order_id, ifood_customer_id, latitude, longitude, route_latitude, route_longitude')
      .eq('id', orderId)
      .single();

    if (orderError || !order) {
      logger.log('=== [API /api/ifood/verify-delivery] PEDIDO NÃO ENCONTRADO ===', { orderId, orderError: Boolean(orderError) });
      return res.status(404).json({ error: 'Pedido não encontrado' });
    }

    if (order.status !== 'em_rota') {
      return res.status(409).json({ error: 'A entrega só pode ser confirmada depois do despacho' });
    }

    // só o entregador responsável ou um admin pode confirmar essa entrega
    if (order.driver_id !== requesterId) {
      const { data: profile } = await db
        .from('profiles')
        .select('role')
        .eq('id', requesterId)
        .single();

      if (profile?.role !== 'admin') {
        return res.status(403).json({ error: 'Sem permissão para confirmar esse pedido' });
      }
    }

    let codeToUse = code;

    if (useStoredCode) {
      const { data: cliente } = await db
        .from('clientes')
        .select('ultimo_codigo_confirmacao')
        .eq('ifood_customer_id', order.ifood_customer_id)
        .maybeSingle();

      if (!cliente?.ultimo_codigo_confirmacao) {
        return res.status(400).json({ error: 'Não há código salvo para esse cliente ainda' });
      }
      codeToUse = cliente.ultimo_codigo_confirmacao;
    }

    if (!codeToUse) {
      return res.status(400).json({ error: 'Código não informado' });
    }

    let result;
    try {
      result = await verifyCode(order.ifood_order_id, codeToUse);
      logger.log('=== [VERIFY-DELIVERY] resposta do iFood (verifyDeliveryCode) ===', { valid: Boolean(result?.valid) });
    } catch (err) {
      logger.error('=== [VERIFY-DELIVERY] erro retornado pelo iFood ===');
      logger.error(err.message);
      return res.status(502).json({ error: err.message });
    }

    if (!result.valid) {
      return res.status(200).json({ valid: false });
    }

    const response = res.status(200).json({ valid: true });
    const finalization = Promise.resolve()
      .then(() => finalizeDelivery(db, order, codeToUse, recordEarnings, logger))
      .catch((err) => {
        logger.error('iFood confirmou a entrega, mas a finalização em segundo plano falhou', {
          orderId: order.id,
          error: err.message
        });
      });

    try {
      waitUntil(finalization);
    } catch (err) {
      logger.error('Não foi possível registrar a finalização com waitUntil', {
        orderId: order.id,
        error: err.message
      });
    }

    return response;
  };
}

async function finalizeDelivery(db, order, codeToUse, recordEarnings, logger) {
  let updateOrderQuery = db
    .from('orders')
    .update({
      status: 'entregue',
      delivery_code_confirmado: codeToUse,
      delivered_at: new Date().toISOString()
    })
    .eq('id', order.id)
    .eq('status', 'em_rota');
  updateOrderQuery = filterByDriver(updateOrderQuery, order.driver_id);
  const { data: updatedOrder, error: updateOrderError } = await updateOrderQuery
    .select('id, status, driver_id, latitude, longitude, route_latitude, route_longitude')
    .maybeSingle();

  if (updateOrderError) throw updateOrderError;

  let finalizedOrder = updatedOrder;
  if (!finalizedOrder) {
    const { data: latestOrder, error: latestOrderError } = await db
      .from('orders')
      .select('id, status, driver_id, latitude, longitude, route_latitude, route_longitude')
      .eq('id', order.id)
      .maybeSingle();
    if (latestOrderError) throw latestOrderError;
    if (!latestOrder || latestOrder.status !== 'entregue' || latestOrder.driver_id !== order.driver_id) {
      throw new Error('O status ou entregador do pedido mudou durante a confirmação');
    }

    let saveCodeQuery = db
      .from('orders')
      .update({ delivery_code_confirmado: codeToUse })
      .eq('id', order.id)
      .eq('status', 'entregue');
    saveCodeQuery = filterByDriver(saveCodeQuery, order.driver_id);
    const { data: orderWithCode, error: saveCodeError } = await saveCodeQuery
      .select('id, status, driver_id, latitude, longitude, route_latitude, route_longitude')
      .maybeSingle();
    if (saveCodeError) throw saveCodeError;
    if (!orderWithCode) throw new Error('Não foi possível salvar o código na entrega já concluída');
    finalizedOrder = orderWithCode;

    logger.log('=== [VERIFY-DELIVERY] conclusão reconciliada com o webhook ===', {
      orderId: order.id
    });
  }

  if (order.ifood_customer_id) {
    try {
      const { error: updateClienteError } = await db
        .from('clientes')
        .update({
          ultimo_codigo_confirmacao: codeToUse,
          ultimo_codigo_confirmado_em: new Date().toISOString()
        })
        .eq('ifood_customer_id', order.ifood_customer_id);

      if (updateClienteError) {
        logger.error('=== [VERIFY-DELIVERY] falha ao salvar codigo do cliente ===', updateClienteError);
      }
    } catch (err) {
      logger.error('=== [VERIFY-DELIVERY] falha ao salvar codigo do cliente ===', err);
    }
  }

  if (finalizedOrder.driver_id) {
    try {
      await recordEarnings(db, finalizedOrder);
    } catch (err) {
      logger.error('=== [VERIFY-DELIVERY] falha ao registrar repasse do entregador ===', {
        orderId: order.id,
        error: err.message
      });
    }
  }

  logger.log('=== [VERIFY-DELIVERY] finalização concluída ===', { orderId: order.id });
}

function filterByDriver(query, driverId) {
  return driverId ? query.eq('driver_id', driverId) : query.is('driver_id', null);
}

export default createVerifyDeliveryHandler();
