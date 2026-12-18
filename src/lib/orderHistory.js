export function getOrderHistory(order, acceptances = []) {
  const entries = [
    order.created_at && { timestamp: order.created_at, text: 'Pedido recebido' },
    ...acceptances.map(acceptance => ({
      timestamp: acceptance.accepted_at,
      text: acceptance.assignment_type === 'assigned'
        ? `Entregador atribuído: ${acceptance.driver_name}`
        : `Entrega aceita por ${acceptance.driver_name}`
    })),
    order.ready_at && { timestamp: order.ready_at, text: 'Pedido pronto' },
    order.ifood_dispatched_at && { timestamp: order.ifood_dispatched_at, text: 'Despacho solicitado ao iFood' },
    order.delivered_at && { timestamp: order.delivered_at, text: 'Entregue' }
  ].filter(Boolean);

  entries.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  if (order.status === 'recebido') entries.push({ text: 'Aguardando aceite da loja', done: false });
  return entries;
}
