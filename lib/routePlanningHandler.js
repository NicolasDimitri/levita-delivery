import { supabaseAdmin } from './supabaseAdmin.js';
import { STORE_COORDINATES } from './deliveryAddress.js';
import { bestRoute, shortestDistanceMatrix, suggestGroups } from './routePlanning.js';

const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export async function handleRoutePlanning(req, res, {
  db = supabaseAdmin, apiKey = process.env.ORS_API_KEY, fetchImpl = fetch
} = {}) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth?.user) return res.status(401).json({ error: 'Não autenticado' });
  const { data: profile, error: profileError } = await db.from('profiles')
    .select('role').eq('id', auth.user.id).single();
  if (profileError || !['admin', 'driver'].includes(profile?.role)) {
    return res.status(403).json({ error: 'Acesso não autorizado' });
  }

  const { action } = req.body;
  if (!apiKey?.trim()) return res.status(503).json({ error: 'Serviço de rotas não configurado.' });

  if (action === 'geocode_address') {
    if (profile.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores podem pesquisar endereços.' });
    const text = typeof req.body.address === 'string' ? req.body.address.trim() : '';
    if (text.length < 3 || text.length > 200) return res.status(400).json({ error: 'Informe um endereço entre 3 e 200 caracteres.' });
    try {
      const params = new URLSearchParams({
        text, size: '5', 'focus.point.lon': String(STORE_COORDINATES[0]),
        'focus.point.lat': String(STORE_COORDINATES[1]), 'boundary.country': 'BRA'
      });
      const response = await fetchImpl(`https://api.heigit.org/pelias/v1/search?${params}`, {
        headers: { Authorization: apiKey }, signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error(`OpenRouteService retornou HTTP ${response.status}`);
      const result = await response.json();
      if (!Array.isArray(result.features)) throw new Error('Resposta de geocodificação inválida.');
      const results = result.features.flatMap(feature => {
        const [longitude, latitude] = feature.geometry?.coordinates || [];
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
            Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return [];
        return [{ label: feature.properties?.label || 'Localização sem descrição', latitude, longitude }];
      });
      return res.status(200).json({ results });
    } catch (error) {
      console.error('Falha ao pesquisar endereço', error.message);
      return res.status(502).json({ error: 'Não foi possível pesquisar o endereço. Tente novamente.' });
    }
  }

  const { orderIds } = req.body;
  const grouping = action === 'suggest_delivery_groups';
  const maxOrders = grouping ? 6 : 3;
  if (!Array.isArray(orderIds) || orderIds.length < 1 || orderIds.length > maxOrders ||
      orderIds.some(id => !uuid(id)) || new Set(orderIds).size !== orderIds.length) {
    return res.status(400).json({ error: `Selecione de 1 a ${maxOrders} pedidos válidos.` });
  }
  const { data, error } = await db.from('orders')
    .select('id, driver_id, status, ifood_dispatched_at, ifood_dispatching_at, latitude, longitude, route_latitude, route_longitude')
    .in('id', orderIds);
  if (error) {
    console.error('Falha ao buscar pedidos para rotas', error);
    return res.status(500).json({ error: 'Não foi possível consultar os pedidos.' });
  }
  const byId = new Map((data || []).map(order => [order.id, order]));
  const orders = orderIds.map(id => byId.get(id));
  const eligible = order => {
    if (!order) return false;
    if (!grouping) return profile.role === 'driver' && order.driver_id === auth.user.id && order.status === 'em_rota';
    return !order.driver_id && !order.ifood_dispatching_at &&
      ((['recebido', 'em_preparo', 'pronto'].includes(order.status) && !order.ifood_dispatched_at) ||
       (order.status === 'em_rota' && Boolean(order.ifood_dispatched_at)));
  };
  if (!orders.every(eligible)) return res.status(409).json({ error: 'Os pedidos mudaram ou não estão disponíveis para esta operação. Atualize a tela.' });
  try {
    const distances = await shortestDistanceMatrix(orders, apiKey, fetchImpl);
    const plans = grouping ? suggestGroups(orders.length, distances) : [bestRoute(orders.map((_, i) => i + 1), distances)];
    if (plans.some(plan => !plan)) throw new Error('Percurso indisponível.');
    return res.status(200).json({
      groups: plans.map(plan => ({ orderIds: plan.sequence.map(index => orders[index - 1].id), distance: plan.distance }))
    });
  } catch (routeError) {
    console.error('Falha ao planejar rota', routeError.message);
    return res.status(502).json({ error: `Não foi possível calcular a rota: ${routeError.message}` });
  }

}

export default handleRoutePlanning;
