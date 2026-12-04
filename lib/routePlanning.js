import { STORE_COORDINATES } from './deliveryAddress.js';

const DIRECTIONS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car';
const MATRIX_URL = 'https://api.heigit.org/openrouteservice/v2/matrix/driving-car';

function getIfoodCoordinates(order) {
  if (order?.latitude === null || order?.latitude === undefined || String(order.latitude).trim() === '' ||
      order?.longitude === null || order?.longitude === undefined || String(order.longitude).trim() === '') return null;
  const latitude = Number(order?.latitude);
  const longitude = Number(order?.longitude);
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null;
  return [longitude, latitude];
}

function permutations(values) {
  if (!values.length) return [[]];
  return values.flatMap((value, index) =>
    permutations(values.filter((_, i) => i !== index)).map(rest => [value, ...rest])
  );
}

export function bestRoute(indices, distances, maxDetour = Infinity) {
  let best = null;
  for (const sequence of permutations(indices)) {
    let total = 0;
    let previous = 0;
    let valid = true;
    for (const index of sequence) {
      const leg = distances[previous]?.[index];
      const direct = distances[0]?.[index];
      if (!Number.isFinite(leg) || !Number.isFinite(direct) || direct < 0 || leg < 0) {
        valid = false;
        break;
      }
      total += leg;
      if (total > direct * maxDetour + 1e-6) {
        valid = false;
        break;
      }
      previous = index;
    }
    if (valid && (!best || total < best.distance)) best = { sequence, distance: total };
  }
  return best;
}

export function suggestGroups(count, distances, maxDetour = 1.3) {
  const remaining = Array.from({ length: count }, (_, index) => index + 1);
  const groups = [];
  while (remaining.length) {
    const anchor = remaining[0];
    let best = bestRoute([anchor], distances, maxDetour);
    if (!best) throw new Error('Não foi possível calcular todos os percursos.');
    for (let i = 1; i < remaining.length; i++) {
      const pair = bestRoute([anchor, remaining[i]], distances, maxDetour);
      if (pair && (best.sequence.length < 2 || pair.distance < best.distance)) best = pair;
      for (let j = i + 1; j < remaining.length; j++) {
        const triple = bestRoute([anchor, remaining[i], remaining[j]], distances, maxDetour);
        if (triple && (best.sequence.length < 3 || triple.distance < best.distance)) best = triple;
      }
    }
    groups.push(best);
    for (const index of best.sequence) remaining.splice(remaining.indexOf(index), 1);
  }
  return groups;
}

export async function shortestDistanceMatrix(orders, apiKey, fetchImpl = fetch) {
  if (!apiKey?.trim()) throw new Error('ORS_API_KEY não configurada');
  const locations = [STORE_COORDINATES, ...orders.map(order => {
    const coordinates = getIfoodCoordinates(order);
    if (!coordinates) throw new Error('Um pedido não possui coordenadas válidas.');
    return coordinates;
  })];
  const distances = locations.map(() => locations.map(() => null));
  const tasks = [];
  for (let from = 0; from < locations.length; from++) {
    distances[from][from] = 0;
    for (let to = 1; to < locations.length; to++) {
      if (from !== to) tasks.push([from, to]);
    }
  }
  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const [from, to] = tasks[next++];
      if (locations[from][0] === locations[to][0] && locations[from][1] === locations[to][1]) {
        distances[from][to] = 0;
        continue;
      }
      const response = await fetchImpl(DIRECTIONS_URL, {
        method: 'POST',
        headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ coordinates: [locations[from], locations[to]], preference: 'shortest' }),
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error(`OpenRouteService retornou HTTP ${response.status}`);
      const result = await response.json();
      const distance = result?.routes?.[0]?.summary?.distance;
      if (!Number.isFinite(distance) || distance < 0) throw new Error('Distância inválida retornada pelo OpenRouteService.');
      distances[from][to] = distance;
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, tasks.length) }, worker));
  return distances;
}

export async function distanceMatrixFromOrigin(origin, orders, apiKey, fetchImpl = fetch) {
  if (!apiKey?.trim()) throw new Error('ORS_API_KEY não configurada');
  const originCoordinates = getIfoodCoordinates(origin);
  if (!originCoordinates) throw new Error('A origem não possui coordenadas originais válidas.');
  const destinations = orders.map(getIfoodCoordinates);
  if (destinations.some(coordinates => !coordinates)) {
    throw new Error('Um pedido não possui coordenadas originais válidas.');
  }
  if (!destinations.length) return [];

  const response = await fetchImpl(MATRIX_URL, {
    method: 'POST',
    headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      locations: [originCoordinates, ...destinations],
      sources: [0],
      destinations: destinations.map((_, index) => index + 1),
      metrics: ['distance']
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`OpenRouteService retornou HTTP ${response.status}`);
  const result = await response.json();
  const distances = result?.distances?.[0];
  if (!Array.isArray(distances) || distances.length !== orders.length ||
      distances.some(distance => !Number.isFinite(distance) || distance < 0)) {
    throw new Error('Matriz de distâncias inválida retornada pelo OpenRouteService.');
  }
  return distances.map((distance, index) => ({
    orderId: orders[index].id,
    distanceKm: distance / 1000
  }));
}
