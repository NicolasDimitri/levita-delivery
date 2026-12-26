import retryRouteEarnings from '../../lib/retryRouteEarnings.js';
import routePlanningHandler from '../../lib/routePlanningHandler.js';

// Preserve the existing URL for route actions, not for withdrawal requests.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (req.body?.action === 'retry_route_earnings') return retryRouteEarnings(req, res);
  if (['suggest_delivery_groups', 'suggest_delivery_order', 'recalculate_route_distances', 'get_store_metrics', 'calculate_store_metrics'].includes(req.body?.action)) {
    return routePlanningHandler(req, res);
  }
  return res.status(400).json({ error: 'Ação não suportada.' });
}
