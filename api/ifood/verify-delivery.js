// api/ifood/verify-delivery.js
// Chamado pela tela do entregador quando ele confirma uma entrega.
// Body esperado: { orderId: <uuid do supabase>, code?: string, useStoredCode?: boolean }

import { waitUntil } from '@vercel/functions';
import { supabaseAdmin } from '../../lib/supabaseAdmin.js';
import { verifyDeliveryCode } from '../../lib/ifood.js';
import { recordDriverEarnings } from '../../lib/driverRouteEarnings.js';

const ORDER_FIELDS = 'id, driver_id, latitude, longitude, route_latitude, route_longitude';

export function createVerifyDeliveryHandler({
  db,
  verifyCode,
  recordEarnings,
  scheduleBackground
}) {
  return async function handler(req, res) {
    console.log('=== [API /api/ifood/verify-delivery] REQUISIÇÃO RECEBIDA ===', {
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
      console.log('=== [API /api/ifood/verify-delivery] FALHA NA AUTENTICAÇÃO ===');
      return res.status(401).json({ error: 'Não autenticado' });
    }
    const requesterId = userData.user.id;

    const { orderId, code, useStoredCode } = req.body || {};

    console.log('=== [VERIFY-DELIVERY] requisição recebida do app do entregador ===', {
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
      console.log('=== [API /api/ifood/verify-delivery] PEDIDO NÃO ENCONTRADO ===', { orderId, orderError: Boolean(orderError) });
      return res.status(404).json({ error: 'Pedido não encontrado' });
    }

    if (order.status !== 'em_rota') {
      return res.status(409).json({ error: 'A entrega só pode ser confirmada depois do despacho' });
    }

    // Só o entregador responsável ou um admin pode confirmar essa entrega.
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
      console.log('=== [VERIFY-DELIVERY] resposta do iFood (verifyDeliveryCode) ===', { valid: Boolean(result?.valid) });
    } catch (err) {
      console.error('=== [VERIFY-DELIVERY] erro retornado pelo iFood ===');
      console.error(err.message);
      return res.status(502).json({ error: err.message });
    }

    if (!result?.valid) {
      return res.status(200).json({ valid: false });
    }

    console.log('=== [API /api/ifood/verify-delivery] iFood confirmou; respondendo antes da finalização local ===');
    res.status(200).json({ valid: true });

    const finalization = finalizeSuccessfulDelivery({
      db,
      order,
      codeToUse,
      recordEarnings
    }).catch((err) => {
      console.error('=== [VERIFY-DELIVERY] erro inesperado na finalização pós-resposta ===', {
        orderId: order.id,
        error: err?.message || String(err)
      });
    });

    try {
      scheduleBackground(finalization);
    } catch (err) {
      console.error('=== [VERIFY-DELIVERY] não foi possível registrar a finalização em background ===', {
        orderId: order.id,
        error: err?.message || String(err)
      });
    }
  };
}

async function finalizeSuccessfulDelivery({ db, order, codeToUse, recordEarnings }) {
  let deliveredOrder = null;
  const updateValues = {
    status: 'entregue',
    delivery_code_confirmado: codeToUse,
    delivered_at: new Date().toISOString()
  };

  try {
    let updateOrderQuery = db
      .from('orders')
      .update(updateValues)
      .eq('id', order.id)
      .eq('status', 'em_rota');
    updateOrderQuery = order.driver_id
      ? updateOrderQuery.eq('driver_id', order.driver_id)
      : updateOrderQuery.is('driver_id', null);
    const { data, error } = await updateOrderQuery.select(ORDER_FIELDS).maybeSingle();

    if (error) {
      console.error('iFood confirmou a entrega, mas a atualização local falhou; aguardando reconciliação do webhook', {
        orderId: order.id,
        error
      });
    } else {
      deliveredOrder = data;
    }
  } catch (err) {
    console.error('iFood confirmou a entrega, mas a atualização local falhou; aguardando reconciliação do webhook', {
      orderId: order.id,
      error: err?.message || String(err)
    });
  }

  if (!deliveredOrder) {
    try {
      const { data: latestOrder, error } = await db
        .from('orders')
        .select(`status, ${ORDER_FIELDS}`)
        .eq('id', order.id)
        .maybeSingle();

      if (error) throw error;
      if (latestOrder?.status === 'entregue') {
        deliveredOrder = latestOrder;
        const { error: codeUpdateError } = await db
          .from('orders')
          .update({ delivery_code_confirmado: codeToUse })
          .eq('id', order.id)
          .eq('status', 'entregue');
        if (codeUpdateError) {
          console.error('iFood confirmou a entrega, mas não foi possível salvar o código no pedido', {
            orderId: order.id,
            error: codeUpdateError
          });
        }
      } else {
        console.error('iFood confirmou a entrega, mas o pedido não pôde ser finalizado localmente; aguardando webhook', {
          orderId: order.id,
          currentStatus: latestOrder?.status || null
        });
      }
    } catch (err) {
      console.error('Não foi possível consultar o estado do pedido após a confirmação do iFood', {
        orderId: order.id,
        error: err?.message || String(err)
      });
    }
  }

  if (order.ifood_customer_id) {
    try {
      const { error } = await db
        .from('clientes')
        .update({
          ultimo_codigo_confirmacao: codeToUse,
          ultimo_codigo_confirmado_em: new Date().toISOString()
        })
        .eq('ifood_customer_id', order.ifood_customer_id);

      if (error) {
        console.error('=== [VERIFY-DELIVERY] falha ao salvar codigo do cliente ===', error);
      }
    } catch (err) {
      console.error('=== [VERIFY-DELIVERY] falha ao salvar codigo do cliente ===', {
        orderId: order.id,
        error: err?.message || String(err)
      });
    }
  }

  if (deliveredOrder?.driver_id) {
    try {
      await recordEarnings(db, deliveredOrder);
    } catch (err) {
      console.error('iFood confirmou a entrega, mas o registro do repasse falhou', {
        orderId: order.id,
        error: err?.message || String(err)
      });
    }
  }
}

export default createVerifyDeliveryHandler({
  db: supabaseAdmin,
  verifyCode: verifyDeliveryCode,
  recordEarnings: recordDriverEarnings,
  scheduleBackground: waitUntil
});
