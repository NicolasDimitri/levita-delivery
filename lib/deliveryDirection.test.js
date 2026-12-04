import test from 'node:test';
import assert from 'node:assert/strict';
import { getDeliveryDirection } from './deliveryDirection.js';

test('classifica as oito direções usando as coordenadas originais do iFood', () => {
  const cases = [
    [-7.12, -35.868339, 'Norte', '↑'],
    [-7.12, -35.76, 'Nordeste', '↗'],
    [-7.224483, -35.76, 'Leste', '→'],
    [-7.33, -35.76, 'Sudeste', '↘'],
    [-7.33, -35.868339, 'Sul', '↓'],
    [-7.33, -35.98, 'Sudoeste', '↙'],
    [-7.224483, -35.98, 'Oeste', '←'],
    [-7.12, -35.98, 'Noroeste', '↖']
  ];
  for (const [latitude, longitude, name, arrow] of cases) {
    const direction = getDeliveryDirection({ latitude, longitude });
    assert.equal(direction.name, name);
    assert.equal(direction.arrow, arrow);
  }
});

test('coordenadas ausentes ou inválidas não geram direção', () => {
  assert.equal(getDeliveryDirection({}), null);
  assert.equal(getDeliveryDirection({ latitude: 91, longitude: 0 }), null);
  assert.equal(getDeliveryDirection({ latitude: '', longitude: 0 }), null);
  assert.equal(getDeliveryDirection({ latitude: 0, longitude: 'NaN' }), null);
  assert.equal(getDeliveryDirection({ latitude: '-7.224483', longitude: '-35.868339' }).name, 'Na loja');
  assert.equal(getDeliveryDirection({ latitude: -7.12, longitude: -35.868339, route_latitude: 90, route_longitude: 0 }).name, 'Norte');
});
