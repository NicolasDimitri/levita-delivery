import { supabaseAdmin } from '../../lib/supabaseAdmin.js';
import { handleStoreRouteMetricsReconciliation } from '../../lib/reconcileStoreRouteMetrics.js';

export const maxDuration = 120;

export default async function handler(req, res) {
  return handleStoreRouteMetricsReconciliation(req, res, {
    db: supabaseAdmin,
    secret: process.env.CRON_SECRET,
    apiKey: process.env.ORS_API_KEY
  });
}
