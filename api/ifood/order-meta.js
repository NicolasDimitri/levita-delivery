// Prepara uma credencial cifrada sem expor o código salvo ao navegador.
import { supabaseAdmin } from '../../lib/supabaseAdmin.js';
import { sealDeliveryToken } from '../../lib/deliveryConfirmationToken.js';
import { canAccessDeliveries } from '../../lib/deliveryAccess.js';

export function createOrderMetaHandler({ db, sealToken = sealDeliveryToken }) {
  return async function handler(req, res) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const jwt = (req.headers.authorization || '').replace('Bearer ', '');
    const { data: userData, error: userError } = await db.auth.getUser(jwt);
    if (userError || !userData?.user) return res.status(401).json({ error: 'Não autenticado' });

    const { orderId } = req.query;
    if (!orderId) return res.status(400).json({ error: 'orderId é obrigatório' });
    const { data: profile, error: profileError } = await db.from('profiles')
      .select('role, driver_approved').eq('id', userData.user.id).single();
    if (profileError || !canAccessDeliveries(profile)) return res.status(403).json({ error: 'Sem permissão' });
    const { data: order, error: orderError } = await db.from('orders')
      .select('driver_id, ifood_customer_id, status, fulfillment_type').eq('id', orderId).single();
    if (orderError || !order) return res.status(404).json({ error: 'Pedido não encontrado' });

    if (order.fulfillment_type !== 'delivery' || (order.driver_id !== userData.user.id && profile.role !== 'admin')) {
      return res.status(403).json({ error: 'Sem permissão' });
    }

    let storedCodeCredential = null;
    if (order.ifood_customer_id && order.status === 'em_rota') {
      const { data: cliente, error } = await db.from('clientes')
        .select('ultimo_codigo_confirmacao').eq('ifood_customer_id', order.ifood_customer_id).maybeSingle();
      if (error) {
        console.error('=== [ORDER-META] falha ao consultar código salvo ===', { orderId, code: error.code || null });
        return res.status(500).json({ error: 'Não foi possível consultar o código salvo' });
      }
      if (cliente?.ultimo_codigo_confirmacao) {
        try {
          storedCodeCredential = sealToken({
            orderId,
            requesterId: userData.user.id,
            driverId: order.driver_id,
            customerId: order.ifood_customer_id,
            code: cliente.ultimo_codigo_confirmacao
          }, 'stored-code', 15 * 60 * 1000);
        } catch {
          console.error('=== [ORDER-META] falha ao gerar credencial ===', { orderId });
          return res.status(500).json({ error: 'Não foi possível preparar o código salvo' });
        }
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ hasStoredCode: Boolean(storedCodeCredential), storedCodeCredential });
  };
}

export default createOrderMetaHandler({ db: supabaseAdmin });
