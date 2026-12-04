import test from 'node:test';
import assert from 'node:assert/strict';
import { getStoreToOrderDistance } from './deliveryDistance.js';

test('mostra distância aproximada em linha reta a partir das coordenadas do iFood', () => {
  const distance = getStoreToOrderDistance({
    latitude: -7.224483,
    longitude: -35.868339,
    route_latitude: -7.3,
    route_longitude: -35.9
  });
  assert.deepEqual(distance, { distanceKm: 0, color: 'green', label: '0,0 km' });
  assert.equal(getStoreToOrderDistance({ latitude: null, longitude: -35.8 }), null);
});

test('aplica as faixas de cor de distância até 2 km, até 4 km e acima de 4 km', () => {
  const origin = { latitude: -7.224483, longitude: -35.868339 };
  const orderAtDistance = km => ({
    latitude: origin.latitude + km / 111.195,
    longitude: origin.longitude
  });
  assert.equal(getStoreToOrderDistance(orderAtDistance(1.9)).color, 'green');
  assert.equal(getStoreToOrderDistance(orderAtDistance(2.1)).color, 'yellow');
  assert.equal(getStoreToOrderDistance(orderAtDistance(3.9)).color, 'yellow');
  assert.equal(getStoreToOrderDistance(orderAtDistance(4.1)).color, 'red');
});
