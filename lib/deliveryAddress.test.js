import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoogleMapsRouteBatches,
  buildWazeDestinationUrl,
  getGoogleMapsDestination,
  getOrderCopyAddress,
  getOrderDestinationCoordinates,
  getPreviousRouteCorrection,
  parseCoordinatePair
} from './deliveryAddress.js';

test('navegação prioriza endereço manual e preserva correções antigas por coordenadas', () => {
  const order = { latitude: '-7.23', longitude: '-35.87', route_address: 'Local antigo', street: 'Rua A', street_number: '10' };
  assert.equal(getGoogleMapsDestination(order).destination, '-7.23,-35.87');
  const corrected = { ...order, route_latitude: '-7.24', route_longitude: '-35.88' };
  assert.equal(getGoogleMapsDestination(corrected).destination, '-7.24,-35.88');
  assert.equal(getGoogleMapsDestination(corrected).source, 'admin');
  const manual = { ...corrected, manual_navigation_address: 'Praça da Bandeira, Campina Grande' };
  assert.equal(getGoogleMapsDestination(manual).destination, 'Praça da Bandeira, Campina Grande');
  assert.equal(getGoogleMapsDestination(manual).source, 'manual');
  assert.equal(getGoogleMapsDestination({ ...order, route_latitude: -7.24 }).destination, '');
  assert.equal(getGoogleMapsDestination({ latitude: null, longitude: null }).destination, '');
});

test('Waze aceita coordenadas ou endereço textual e o Google Maps mantém as paradas da rota', () => {
  const coordinates = '-7.24,-35.88';
  const waze = new URL(buildWazeDestinationUrl(coordinates));
  assert.equal(waze.searchParams.get('ll'), coordinates);
  assert.equal(waze.searchParams.get('navigate'), 'yes');
  const address = new URL(buildWazeDestinationUrl('Rua A, 10, Campina Grande'));
  assert.equal(address.searchParams.get('q'), 'Rua A, 10, Campina Grande');
  assert.equal(address.searchParams.get('ll'), null);
  const route = buildGoogleMapsRouteBatches([coordinates, '-7.25,-35.89', 'Loja']);
  const maps = new URL(route.batches[0].url);
  assert.equal(maps.searchParams.get('waypoints'), `${coordinates}|-7.25,-35.89`);
  assert.equal(maps.searchParams.get('destination'), 'Loja');
});

test('aceita e valida coordenadas em graus decimais', () => {
  assert.deepEqual(parseCoordinatePair(' -7.223361, -35.936778 '), { latitude: -7.223361, longitude: -35.936778 });
  assert.deepEqual(parseCoordinatePair('0; 0'), { latitude: 0, longitude: 0 });
  for (const value of ['', '-91, -35', '-7, -181', '-7', 'foo, bar', '-7,2, -35,8']) {
    assert.equal(parseCoordinatePair(value), null);
  }
  assert.deepEqual(getOrderDestinationCoordinates({ route_latitude: null, route_longitude: null, latitude: '0', longitude: '0' }), { latitude: 0, longitude: 0 });
});

test('cópia usa rua, número e bairro mesmo sem coordenadas ou número', () => {
  assert.equal(getOrderCopyAddress({ street: ' Rua A ', street_number: '123', neighborhood: 'Centro', route_address: 'Outro local' }), 'Rua A, 123, Centro');
  assert.equal(getOrderCopyAddress({ street: 'Rua A', street_number: '', neighborhood: 'Centro' }), 'Rua A, Centro');
  assert.equal(getOrderCopyAddress({}), '');
  assert.equal(getOrderCopyAddress({ street: 'Rua A', route_label: 'Rua B, 123' }), 'Rua B, 123');
  assert.equal(getOrderCopyAddress({ manual_navigation_address: 'Praça da Bandeira' }), 'Praça da Bandeira');
});

test('reutiliza somente a correção do último pedido com endereço e coordenadas originais iguais', async () => {
  const order = { latitude: -7.23, longitude: -35.87, street: 'Rua A', street_number: null, city: 'Campina Grande' };
  let previous = { ...order, route_latitude: -7.24, route_longitude: -35.88, route_label: 'Rua A, 123' };
  const query = {
    select() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; },
    async maybeSingle() { return { data: previous, error: null }; }
  };
  const db = { from() { return query; } };
  assert.deepEqual(await getPreviousRouteCorrection(db, 'customer', order), {
    route_latitude: -7.24, route_longitude: -35.88, route_label: 'Rua A, 123'
  });
  assert.equal(await getPreviousRouteCorrection(db, 'customer', { ...order, longitude: -35.86 }), null);
  assert.equal(await getPreviousRouteCorrection(db, 'customer', { ...order, street: 'Rua B' }), null);
  assert.equal(await getPreviousRouteCorrection(db, 'customer', { ...order, latitude: null }), null);
  previous = { ...previous, route_latitude: null, route_longitude: null };
  assert.equal(await getPreviousRouteCorrection(db, 'customer', order), null);
});
