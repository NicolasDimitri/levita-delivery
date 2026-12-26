import { getOrderDestinationCoordinates, STORE_COORDINATES } from './deliveryAddress.js';

const DIRECTIONS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car';
const MATRIX_URL = 'https://api.heigit.org/openrouteservice/v2/matrix/driving-car';

function getIfoodCoordinates(order) {
  const coordinates = getOrderDestinationCoordinates(order);
  return coordinates ? [coordinates.longitude, coordinates.latitude] : null;
}

// Métricas de criação do pedido: Matrix (distância exibida) + Directions shortest (duração e repasse).
// Agrupamento e roteirização de vários pedidos foram removidos.
export async function routeMetricsFromOrigin(origin, orders, apiKey, fetchImpl = fetch) {
  if (!apiKey?.trim()) throw new Error('ORS_API_KEY não configurada');
  const originCoordinates = getIfoodCoordinates(origin);
  if (!originCoordinates) throw new Error('A origem não possui coordenadas válidas.');
  const destinations = orders.map(getIfoodCoordinates);
  if (destinations.some(coordinates => !coordinates)) {
    throw new Error('Um pedido não possui coordenadas válidas.');
  }
  if (!destinations.length) return [];

  // The Matrix distance is the displayed estimate; payout uses the separately
  // persisted shortest distance from Directions.
  const matrixResponse = await fetchImpl(MATRIX_URL, {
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
  if (!matrixResponse.ok) throw new Error(`OpenRouteService retornou HTTP ${matrixResponse.status}`);
  const matrix = await matrixResponse.json();
  const distances = matrix?.distances?.[0];
  if (!Array.isArray(distances) || distances.length !== orders.length ||
      distances.some(distance => !Number.isFinite(distance) || distance < 0)) {
    throw new Error('Matriz de distâncias inválida retornada pelo OpenRouteService.');
  }

  // Distância e tempo shortest vêm da mesma resposta Directions.
  const metrics = [];
  for (let index = 0; index < orders.length; index += 1) {
    const directionsResponse = await fetchImpl(DIRECTIONS_URL, {
      method: 'POST',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        coordinates: [originCoordinates, destinations[index]],
        preference: 'shortest'
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!directionsResponse.ok) {
      throw new Error(`OpenRouteService retornou HTTP ${directionsResponse.status}`);
    }
    const route = await directionsResponse.json();
    const durationSeconds = route?.routes?.[0]?.summary?.duration;
    const shortestDistanceMeters = route?.routes?.[0]?.summary?.distance;
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
      throw new Error('Duração de rota inválida retornada pelo OpenRouteService.');
    }
    if (!Number.isFinite(shortestDistanceMeters) || shortestDistanceMeters < 0) {
      throw new Error('Distância de rota inválida retornada pelo OpenRouteService.');
    }
    metrics.push({
      orderId: orders[index].id,
      distanceKm: distances[index] / 1000,
      durationMinutes: durationSeconds / 60,
      matrixDistanceMeters: distances[index],
      shortestDistanceMeters
    });
  }
  return metrics;
}
