export async function processEventIdempotently(event, { db, process, onDuplicate }) {
  if (!event?.id) {
    throw new Error('Evento do iFood sem identificador; não é possível processá-lo com segurança');
  }

  const { data: already, error: lookupError } = await db
    .from('webhook_events')
    .select('id')
    .eq('id', event.id)
    .maybeSingle();

  if (lookupError) throw lookupError;
  if (already) return onDuplicate(event);

  const outcome = await process(event);
  const { error: insertError } = await db
    .from('webhook_events')
    .insert({ id: event.id });
  if (insertError && insertError.code !== '23505') throw insertError;
  return outcome || 'processed';
}

export async function processWebhookBatch(events, { processEvent, recordAttempt, onError }) {
  let processingFailed = false;
  for (const event of events) {
    await recordAttempt(event, 'received');
    try {
      const outcome = await processEvent(event);
      await recordAttempt(event, outcome);
    } catch (error) {
      processingFailed = true;
      await recordAttempt(event, 'failed', error.message);
      onError(error, event);
    }
  }
  return processingFailed ? 500 : 202;
}
