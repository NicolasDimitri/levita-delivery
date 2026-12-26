// api/ifood/cleanup-webhook-events.js
// A tabela webhook_events s? existe pra dedupe (evitar processar o mesmo
// evento 2x se o iFood reenviar). O iFood n?o reenvia depois de v?rias
// horas, ent?o n?o h? motivo pra guardar essas linhas pra sempre ? sem
// limpeza, a tabela cresceria sem limite. Esse endpoint apaga tudo com
// mais de 48h, e ? chamado automaticamente 1x por dia (veja vercel.json).
//
// Protegido por um header simples (CRON_SECRET) pra ningu?m de fora
// conseguir disparar isso manualmente e tentar limpar o hist?rico de dedupe.

import { supabaseAdmin } from '../../lib/supabaseAdmin.js';
import { handleStoreRouteMetricsReconciliation } from '../../lib/reconcileStoreRouteMetrics.js';

export const maxDuration = 60;

export async function handleWebhookMaintenance(req, res, {
  db = supabaseAdmin, cronSecret = process.env.CRON_SECRET,
  apiKey = process.env.ORS_API_KEY, reconcile
} = {}) {
  const auth = req.headers.authorization || '';

  if (!cronSecret || auth !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'N?o autorizado' });
  }

  const task = req.headers['x-maintenance-task'];
  if (task !== undefined) {
    if (task !== 'reconcile-route-metrics') {
      return res.status(400).json({ error: 'Tarefa de manutenção desconhecida' });
    }
    return handleStoreRouteMetricsReconciliation(req, res, {
      db, secret: cronSecret, apiKey, reconcile
    });
  }

  const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

  const { error, count } = await db
    .from('webhook_events')
    .delete({ count: 'exact' })
    .lt('received_at', cutoff);

  if (error) {
    console.error('Erro ao limpar webhook_events', error);
    return res.status(500).json({ error: error.message });
  }

  const attemptsCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { error: attemptsError, count: attemptsRemoved } = await db
    .from('ifood_webhook_attempts')
    .delete({ count: 'exact' })
    .lt('received_at', attemptsCutoff);

  if (attemptsError) {
    console.error('Erro ao limpar ifood_webhook_attempts', attemptsError);
    return res.status(500).json({ error: attemptsError.message });
  }

  console.log('Limpeza dos registros de webhook concluída', {
    dedupeRemoved: count ?? 0,
    dedupeCutoff: cutoff,
    attemptsRemoved: attemptsRemoved ?? 0,
    attemptsCutoff
  });
  return res.status(200).json({
    dedupeRemoved: count ?? 0,
    dedupeCutoff: cutoff,
    attemptsRemoved: attemptsRemoved ?? 0,
    attemptsCutoff
  });
}

export default async function handler(req, res) {
  return handleWebhookMaintenance(req, res);
}
