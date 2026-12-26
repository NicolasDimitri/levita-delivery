// api/ifood/webhook.js
// Endpoint que o iFood chama quando acontece um evento de pedido.
// Configure essa URL no Portal do Desenvolvedor: https://SEU_DOMINIO.vercel.app/api/ifood/webhook
//
// IMPORTANTE: precisamos do corpo "crú" (raw) da requisição pra validar a assinatura
// HMAC corretamente, por isso desabilitamos o bodyParser automático do Vercel.

import crypto from 'crypto';
import { Buffer } from 'node:buffer';
import { supabaseAdmin } from '../../lib/supabaseAdmin.js';
import { getOrderDetails, classifyPayment } from '../../lib/ifood.js';
import { getDeliveryCoordinates, getPreviousRouteCorrection } from '../../lib/deliveryAddress.js';
import { recordDriverEarnings, ensureMetricsAndFillEarnings } from '../../lib/driverRouteEarnings.js';
import { classifyFulfillment } from '../../lib/orderFulfillment.js';
import { processEventIdempotently, processWebhookBatch } from '../../lib/ifoodWebhookEvents.js';

export const config = {
  api: { bodyParser: false }
};

const ROUTE_ORDER_FIELDS = 'id, fulfillment_type, latitude, longitude, route_latitude, route_longitude';

// Único ponto do webhook que pode chamar o ORS: pedido novo (ou PLC repetido/recuperação) de entrega própria.
async function cacheOrderRouteMetrics(order) {
  await ensureMetricsAndFillEarnings(supabaseAdmin, [order], process.env.ORS_API_KEY);
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function isValidSignature(rawBody, signatureHeader) {
  if (!signatureHeader) return false;

  const expected = crypto
    .createHmac('sha256', process.env.IFOOD_CLIENT_SECRET)
    .update(rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader, 'utf8');

  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export default async function handler(req, res) {
  const startedAt = Date.now();
  console.log('=== [API /api/ifood/webhook] REQUISIÇÃO RECEBIDA ===', {
    method: req.method,
    hasSignature: Boolean(req.headers['x-ifood-signature'])
  });

  if (req.method !== 'POST') {
    console.warn('=== [API /api/ifood/webhook] MÉTODO NÃO PERMITIDO ===', { method: req.method });
    return res.status(405).send('Method not allowed');
  }

  let rawBody;
  try {
    rawBody = await readRawBody(req);
  } catch (err) {
    console.error('=== [API /api/ifood/webhook] FALHA AO LER CORPO ===', { error: err.message });
    return res.status(500).send('Could not read request body');
  }
  const signature = req.headers['x-ifood-signature'];

  if (!isValidSignature(rawBody, signature)) {
    console.warn('=== [API /api/ifood/webhook] ASSINATURA INVÁLIDA ===', {
      hasSignature: Boolean(signature),
      bodyLength: rawBody.length
    });
    return res.status(401).send('Invalid signature');
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch (err) {
    console.error('=== [API /api/ifood/webhook] JSON INVÁLIDO ===', { error: err.message });
    return res.status(400).send('Invalid JSON');
  }

  // o iFood pode mandar um evento único ou um array de eventos no mesmo POST
  const events = Array.isArray(payload) ? payload : [payload];

  console.log('=== [WEBHOOK] evento(s) recebido(s) do iFood ===', { count: events.length });

  const statusCode = await processWebhookBatch(events, {
    processEvent,
    recordAttempt: recordWebhookAttempt,
    onError: (err, event) => {
      console.error('=== [WEBHOOK] FALHA AO PROCESSAR EVENTO ===', {
        eventId: event?.id || null,
        code: event?.code || null,
        orderId: event?.orderId || null,
        error: err.message,
        codeError: err.code || null,
        details: err.details || null,
        hint: err.hint || null
      });
    }
  });
  console.log('=== [API /api/ifood/webhook] PROCESSAMENTO FINALIZADO ===', {
    eventCount: events.length,
    statusCode,
    durationMs: Date.now() - startedAt
  });
  return res.status(statusCode).send();
}

async function processEvent(event) {
  console.log('=== [WEBHOOK] processando evento do iFood ===', {
    eventId: event?.id || null,
    code: event?.code || null,
    orderId: event?.orderId || null
  });
  return processEventIdempotently(event, {
    db: supabaseAdmin,
    process: processEventBody,
    onDuplicate: async duplicate => {
      console.log('=== [WEBHOOK] evento duplicado ignorado ===', { eventId: duplicate.id, code: duplicate.code });
      if (['PLC', 'PLACED'].includes(String(duplicate.code || '').toUpperCase())) {
        await syncOrderSubtotalForOrder(duplicate);
        await ensureExistingPlacedOrderMetrics(duplicate);
      }
      return 'duplicate';
    }
  });
}

async function processEventBody(event) {
  switch (String(event.code || '').toUpperCase()) {
    case 'KEEPALIVE':
      console.log('=== [WEBHOOK] keepalive do iFood recebido ===', { eventId: event.id });
      break;
    case 'PLC':
    case 'PLACED':
      await handlePlaced(event);
      break;
    case 'CFM':
    case 'CONFIRMED':
      await handleConfirmed(event);
      break;
    case 'RTP':
      await handleReadyToPickup(event);
      break;
    case 'DSP':
    case 'DISPATCHED':
      await handleDispatched(event);
      break;
    case 'CONC':
    case 'CON':
    case 'CONCLUDED':
      await handleConcluded(event);
      break;
    case 'CAN':
    case 'CANCELLED':
      await handleCancelled(event);
      break;
    default:
      console.warn('=== [WEBHOOK] evento recebido, mas não tratado ===', {
        eventId: event.id,
        code: event.code || null,
        orderId: event.orderId || null
      });
      break;
  }

  console.log('=== [WEBHOOK] evento processado ===', {
    eventId: event.id,
    code: event.code || null,
    orderId: event.orderId || null
  });
  return 'processed';
}

async function ensureExistingPlacedOrderMetrics(event) {
  const { data: order, error } = await supabaseAdmin.from('orders')
    .select(ROUTE_ORDER_FIELDS)
    .eq('ifood_order_id', event.orderId)
    .maybeSingle();
  if (error) throw error;
  if (!order) throw new Error(`Pedido ${event.orderId} não encontrado para calcular métricas de rota`);
  await cacheOrderRouteMetrics(order);
}

async function recordWebhookAttempt(event, outcome, errorMessage = null) {
  const { error } = await supabaseAdmin
    .from('ifood_webhook_attempts')
    .insert({
      event_id: typeof event?.id === 'string' ? event.id : null,
      order_id: typeof event?.orderId === 'string' ? event.orderId : null,
      code: typeof event?.code === 'string' ? event.code : null,
      outcome,
      error_message: errorMessage ? String(errorMessage).slice(0, 500) : null
    });

  if (error) {
    console.error('=== [WEBHOOK] FALHA AO REGISTRAR TENTATIVA NO BANCO ===', {
      eventId: event?.id || null,
      code: event?.code || null,
      orderId: event?.orderId || null,
      outcome,
      error: error.message,
      codeError: error.code || null
    });
  }
}

// Eventos podem chegar fora de ordem: só avança o status, nunca regride.
// Pedido ainda inexistente é importado primeiro (como um PLC) antes de aplicar o evento.
async function findOrderForEvent(event, fields) {
  const { data: order, error } = await supabaseAdmin
    .from('orders')
    .select(fields)
    .eq('ifood_order_id', event.orderId)
    .maybeSingle();
  if (error) throw error;
  if (order) return order;
  console.warn('=== [WEBHOOK] evento antes do pedido existir; importando pedido ===', {
    eventId: event.id,
    code: event.code,
    orderId: event.orderId
  });
  await handlePlaced(event);
  const { data: imported, error: importedError } = await supabaseAdmin
    .from('orders')
    .select(fields)
    .eq('ifood_order_id', event.orderId)
    .maybeSingle();
  if (importedError) throw importedError;
  if (!imported) throw new Error(`Pedido ${event.orderId} não encontrado para evento ${event.code}`);
  return imported;
}

async function updateOrderStatusFromEvent(event, targetStatus, allowedStatuses, additionalValues = {}) {
  const order = await findOrderForEvent(event, 'id, status');

  if (!allowedStatuses.includes(order.status)) {
    console.log('=== [WEBHOOK] transição já aplicada ou status mais avançado; sem alteração ===', {
      eventId: event.id,
      code: event.code,
      orderId: event.orderId,
      currentStatus: order.status,
      targetStatus
    });
    return;
  }

  const { data: updatedOrder, error: updateError } = await supabaseAdmin
    .from('orders')
    .update({ ...additionalValues, status: targetStatus })
    .eq('id', order.id)
    .in('status', allowedStatuses)
    .select('id')
    .maybeSingle();
  if (updateError) throw updateError;

  if (!updatedOrder) {
    const { data: latestOrder, error: latestOrderError } = await supabaseAdmin
      .from('orders')
      .select('status')
      .eq('id', order.id)
      .single();
    if (latestOrderError) throw latestOrderError;
    if (!allowedStatuses.includes(latestOrder.status)) return;
    throw new Error(`Não foi possível atualizar o pedido ${event.orderId} para ${targetStatus}`);
  }

  console.log('=== [WEBHOOK] status do pedido atualizado pelo evento ===', {
    eventId: event.id,
    code: event.code,
    orderId: event.orderId,
    status: targetStatus
  });
}

async function handleConfirmed(event) {
  await updateOrderStatusFromEvent(event, 'em_preparo', ['recebido']);
  await syncOrderSubtotalForOrder(event);
}

async function handleDispatched(event) {
  const order = await findOrderForEvent(event, 'id, status, ifood_dispatched_at');
  const dispatchedAt = order.ifood_dispatched_at || new Date().toISOString();
  if (['recebido', 'em_preparo', 'pronto'].includes(order.status)) {
    await updateOrderStatusFromEvent(event, 'em_rota', ['recebido', 'em_preparo', 'pronto'], {
      ifood_dispatched_at: dispatchedAt,
      ifood_dispatching_at: null
    });
  } else if (!order.ifood_dispatched_at) {
    // DSP atrasado (pedido já em rota, entregue ou cancelado): registra a prova de saída sem mudar o status.
    const { error } = await supabaseAdmin.from('orders')
      .update({ ifood_dispatched_at: dispatchedAt, ifood_dispatching_at: null })
      .eq('id', order.id)
      .is('ifood_dispatched_at', null);
    if (error) throw error;
  }
  await syncOrderSubtotalForOrder(event);
  if (['entregue', 'cancelado'].includes(order.status)) {
    await recordDriverEarnings(supabaseAdmin, order);
  }
}

async function handleReadyToPickup(event) {
  await updateOrderStatusFromEvent(event, 'pronto', ['recebido', 'em_preparo']);
  await syncOrderSubtotalForOrder(event);
}

async function handlePlaced(event) {
  const { data: existingOrder, error: existingOrderError } = await supabaseAdmin
    .from('orders')
    .select(ROUTE_ORDER_FIELDS)
    .eq('ifood_order_id', event.orderId)
    .maybeSingle();
  if (existingOrderError) throw existingOrderError;
  if (existingOrder) {
    console.log('=== [WEBHOOK] pedido já existe; PLC não duplicado ===', {
      eventId: event.id,
      orderId: event.orderId,
      localOrderId: existingOrder.id
    });
    await syncOrderSubtotalForOrder(event);
    await ensureExistingPlacedOrderMetrics(event);
    return;
  }

  const order = await getOrderDetails(event.orderId);

  console.log('=== [WEBHOOK] pedido carregado do iFood ===', {
    eventId: event.id,
    orderId: order?.id,
    displayId: order?.displayId,
    deliveryDateTime: order?.delivery?.deliveryDateTime || null
  });

  if (!order) throw new Error(`Pedido ${event.orderId} ainda não está disponível no iFood`);

  const payments = order.payment || order.payments;
  const paymentCategory = classifyPayment(payments);

  const customer = order.customer || {};
  const delivery = order.delivery || {};
  const address = delivery.deliveryAddress || {};
  const coordinates = getDeliveryCoordinates(address, delivery);

  if (customer.id) {
    const { error: customerError } = await supabaseAdmin
      .from('clientes')
      .upsert(
        { ifood_customer_id: customer.id, nome: customer.name },
        { onConflict: 'ifood_customer_id', ignoreDuplicates: false }
      );
    if (customerError) throw customerError;
  }

  const fulfillmentType = classifyFulfillment(order);
  if (!order.orderType) {
    console.warn('=== [WEBHOOK] pedido sem orderType; tratado como entrega própria ===', {
      eventId: event.id,
      orderId: order.id
    });
  }

  const orderData = {
      ifood_order_id: order.id,
      fulfillment_type: fulfillmentType,
      display_id: order.displayId,
      merchant_id: order.merchant?.id,
      ifood_customer_id: customer.id,
      customer_name: customer.name,
      street: address.streetName,
      street_number: address.streetNumber,
      neighborhood: address.neighborhood,
      complement: address.complement,
      reference: address.reference,
      city: address.city,
      state: address.state,
      postal_code: address.postalCode,
      latitude: coordinates?.latitude ?? null,
      longitude: coordinates?.longitude ?? null,
      payment_category: paymentCategory,
      payment_raw: payments,
      total_value: order.total?.orderAmount ?? 0,
      subtotal: order,
      delivery_fee: order.total?.deliveryFee ?? 0,
      benefits_raw: order.benefits ?? [],
      benefits_value: order.total?.benefits ?? 0,
      delivery_date_time: delivery.deliveryDateTime || null,
      status: 'recebido'
  };
  const correction = await getPreviousRouteCorrection(supabaseAdmin, customer.id, orderData);
  if (correction) Object.assign(orderData, correction);
  const { data: insertedOrder, error } = await supabaseAdmin
    .from('orders')
    .insert(orderData)
    .select()
    .single();

  if (error) {
    if (error.code === '23505') {
      console.warn('=== [WEBHOOK] inserção concorrente do pedido; mantendo evento para retry ===', {
        eventId: event.id,
        orderId: order.id
      });
      throw error;
    }
    console.error('=== [WEBHOOK] FALHA AO INSERIR PEDIDO NO SUPABASE ===', {
      eventId: event.id,
      orderId: order.id,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint
    });
    throw error;
  }

  let savedSubtotal = insertedOrder.subtotal;
  if (savedSubtotal == null) {
    const { data: updatedOrder, error: subtotalUpdateError } = await supabaseAdmin
      .from('orders')
      .update({ subtotal: order })
      .eq('id', insertedOrder.id)
      .select('subtotal')
      .single();
    if (subtotalUpdateError) {
      console.error('=== [WEBHOOK] FALHA AO ATUALIZAR SNAPSHOT DO PEDIDO ===', {
        eventId: event.id,
        orderId: order.id,
        code: subtotalUpdateError.code,
        message: subtotalUpdateError.message,
        details: subtotalUpdateError.details
      });
      throw subtotalUpdateError;
    }
    savedSubtotal = updatedOrder.subtotal;
  }

  if (savedSubtotal == null) {
    throw new Error(`O banco não persistiu o snapshot do pedido ${order.id} na coluna subtotal`);
  }

  console.log('=== [WEBHOOK] pedido criado no Supabase ===', {
    eventId: event.id,
    orderId: order.id,
    localOrderId: insertedOrder.id,
    displayId: order.displayId,
    hasSubtotalSnapshot: true,
    orderFields: Object.keys(order),
    totalFields: Object.keys(order.total || {})
  });

  // NOTA: os nomes de campo abaixo (item.options, item.unitPrice) seguem o formato
  // documentado publicamente, mas vale conferir com um pedido de teste real no
  // ambiente sandbox do iFood antes de ir pra produção — adicionais podem vir
  // com um nome de campo levemente diferente dependendo da categoria do pedido.
  const items = order.items || [];
  for (const item of items) {
    const { data: insertedItem, error: itemError } = await supabaseAdmin
      .from('order_items')
      .insert({
        order_id: insertedOrder.id,
        name: item.name,
        quantity: item.quantity,
        unit_price: item.unitPrice ?? item.price ?? 0
      })
      .select()
      .single();

    if (itemError || !insertedItem) {
      console.error('=== [WEBHOOK] FALHA AO INSERIR ITEM DO PEDIDO ===', {
        eventId: event.id,
        orderId: order.id,
        localOrderId: insertedOrder.id,
        itemName: item.name,
        error: itemError?.message || 'Insert returned no item',
        code: itemError?.code || null
      });
      continue;
    }

    const additions = item.options || item.subItems || [];
    for (const add of additions) {
      const { error: additionError } = await supabaseAdmin.from('order_item_additions').insert({
        order_item_id: insertedItem.id,
        name: add.name,
        quantity: add.quantity ?? 1,
        unit_price: add.unitPrice ?? add.price ?? 0
      });
      if (additionError) {
        console.error('=== [WEBHOOK] FALHA AO INSERIR ADICIONAL DO PEDIDO ===', {
          eventId: event.id,
          orderId: order.id,
          localOrderId: insertedOrder.id,
          itemName: item.name,
          additionName: add.name,
          error: additionError.message,
          code: additionError.code
        });
      }
    }
  }

  await cacheOrderRouteMetrics(insertedOrder);
}

async function handleConcluded(event) {
  const order = await findOrderForEvent(event, 'id, status, driver_id, ifood_order_id, subtotal');
  if (order.status === 'cancelado') {
    console.warn('=== [WEBHOOK] CONCLUSÃO IGNORADA: pedido já cancelado ===', {
      eventId: event.id,
      orderId: event.orderId,
      localOrderId: order.id
    });
    return;
  }

  await syncOrderSubtotal(order, event);

  let statusUpdated = false;
  if (order.status !== 'entregue') {
    const { data: updatedOrder, error: updateError } = await supabaseAdmin
      .from('orders')
      .update({ status: 'entregue', delivered_at: new Date().toISOString() })
      .eq('id', order.id)
      .neq('status', 'cancelado')
      .select('id, status')
      .maybeSingle();
    if (updateError) throw updateError;
    statusUpdated = Boolean(updatedOrder);
    if (!updatedOrder) {
      const { data: latestOrder, error: latestOrderError } = await supabaseAdmin
        .from('orders')
        .select('id, status')
        .eq('id', order.id)
        .single();
      if (latestOrderError) throw latestOrderError;
      if (latestOrder.status === 'cancelado') return;
      if (latestOrder.status !== 'entregue') throw new Error('Não foi possível atualizar o status concluído');
    }
  }

  console.log('=== [WEBHOOK] pedido concluído no Supabase ===', {
    eventId: event.id,
    orderId: event.orderId,
    localOrderId: order.id,
    previousStatus: order.status,
    status: 'entregue',
    statusUpdated
  });

  // O crédito relê o pedido: exige entrega própria, despacho registrado e usa o entregador atual.
  await recordDriverEarnings(supabaseAdmin, order);
}

async function syncOrderSubtotalForOrder(event) {
  const { data: order, error } = await supabaseAdmin
    .from('orders')
    .select('id, ifood_order_id, subtotal')
    .eq('ifood_order_id', event.orderId)
    .maybeSingle();
  if (error) throw error;
  if (!order) {
    console.warn('=== [WEBHOOK] pedido não encontrado para sincronizar subtotal ===', {
      eventId: event.id,
      orderId: event.orderId
    });
    return;
  }
  await syncOrderSubtotal(order, event);
}

async function syncOrderSubtotal(order, event) {
  if (
    order.subtotal &&
    typeof order.subtotal === 'object' &&
    !Array.isArray(order.subtotal) &&
    Object.prototype.hasOwnProperty.call(order.subtotal, 'total')
  ) return;

  const orderDetails = await getOrderDetails(order.ifood_order_id);
  if (!orderDetails) {
    console.warn('=== [WEBHOOK] detalhes indisponíveis para sincronizar subtotal ===', {
      eventId: event.id,
      orderId: order.ifood_order_id
    });
    return;
  }
  const values = { subtotal: orderDetails };
  // Snapshot que faltava na criação também define o tipo de atendimento.
  if (orderDetails.orderType) values.fulfillment_type = classifyFulfillment(orderDetails);
  const { error } = await supabaseAdmin
    .from('orders')
    .update(values)
    .eq('id', order.id);
  if (error) throw error;

  console.log('=== [WEBHOOK] subtotal atualizado pelo iFood ===', {
    eventId: event.id,
    orderId: order.ifood_order_id,
    orderFields: Object.keys(orderDetails),
    totalFields: Object.keys(orderDetails.total || {})
  });
}

async function handleCancelled(event) {
  const order = await findOrderForEvent(event, 'id, status');
  if (order.status === 'entregue') return;

  if (order.status !== 'cancelado') {
    const { error: updateError } = await supabaseAdmin
      .from('orders')
      .update({ status: 'cancelado' })
      .eq('id', order.id)
      .neq('status', 'entregue');
    if (updateError) throw updateError;
  }

  // Despacho é a prova de saída: quem saiu com o pedido cancelado recebe o repasse.
  await recordDriverEarnings(supabaseAdmin, order);
}
