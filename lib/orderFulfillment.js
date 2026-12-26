export const FULFILLMENT_TYPES = ['delivery', 'pickup', 'external'];

// Classifica o atendimento pelo snapshot do pedido no iFood.
// TAKEOUT/DINE_IN/INDOOR (ou qualquer tipo diferente de DELIVERY) = retirada;
// DELIVERY com deliveredBy diferente de MERCHANT = logística do iFood.
// Sem orderType mantém entrega própria, que é o padrão seguro dos pedidos antigos.
export function classifyFulfillment(details) {
  const orderType = typeof details?.orderType === 'string' ? details.orderType.trim().toUpperCase() : '';
  if (!orderType) return 'delivery';
  if (orderType !== 'DELIVERY') return 'pickup';
  const deliveredBy = typeof details?.delivery?.deliveredBy === 'string'
    ? details.delivery.deliveredBy.trim().toUpperCase()
    : '';
  if (!deliveredBy || deliveredBy === 'MERCHANT') return 'delivery';
  return 'external';
}

export function isOwnDelivery(order) {
  return (order?.fulfillment_type ?? 'delivery') === 'delivery';
}

// Crédito do entregador: somente entrega própria, com despacho registrado e entregador atual.
// Atribuição sozinha nunca gera crédito.
export function isEligibleForDriverCredit(order) {
  return isOwnDelivery(order) && Boolean(order?.driver_id) && Boolean(order?.ifood_dispatched_at);
}
