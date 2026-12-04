export async function dispatchOrdersInBatches(orderIds, dispatch) {
  const results = [];
  for (let index = 0; index < orderIds.length; index += 3) {
    const batch = orderIds.slice(index, index + 3);
    try {
      const response = await dispatch(batch);
      if (!Array.isArray(response.results)) throw new Error('Resposta de despacho inválida.');
      results.push(...response.results);
    } catch (error) {
      return { results, failedBatch: { error, remaining: orderIds.length - index - batch.length } };
    }
  }
  return { results, failedBatch: null };
}
