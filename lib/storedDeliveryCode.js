import { sealDeliveryToken } from './deliveryConfirmationToken.js';

export async function getStoredDeliveryCodeCredentials(db, orders, requesterId, sealToken = sealDeliveryToken) {
  const eligibleOrders = orders.filter(order =>
    order?.status === 'em_rota' && order.ifood_customer_id
  );
  const customerIds = [...new Set(eligibleOrders.map(order => order.ifood_customer_id))];
  if (!customerIds.length) return new Map();

  const { data: customers, error } = await db.from('clientes')
    .select('ifood_customer_id, ultimo_codigo_confirmacao')
    .in('ifood_customer_id', customerIds);
  if (error) throw error;

  const codesByCustomer = new Map((customers || []).map(customer =>
    [customer.ifood_customer_id, customer.ultimo_codigo_confirmacao]
  ));
  return new Map(eligibleOrders.map(order => {
    const code = codesByCustomer.get(order.ifood_customer_id);
    if (!code) return [order.id, { hasStoredCode: false, storedCodeCredential: null }];
    return [order.id, {
      hasStoredCode: true,
      storedCodeCredential: sealToken({
        orderId: order.id,
        requesterId,
        driverId: order.driver_id,
        customerId: order.ifood_customer_id,
        code
      }, 'stored-code', 15 * 60 * 1000)
    }];
  }));
}
