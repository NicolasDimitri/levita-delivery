import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { clampFloatingPosition, isFloatingDrag } from './floatingPosition.js';

test('mantém o botão dentro da área visível mesmo após redimensionamento', () => {
  assert.deepEqual(clampFloatingPosition({ x: 900, y: -20 }, { width: 320, height: 640 }), { x: 252, y: 12 });
  assert.deepEqual(clampFloatingPosition({ x: 0, y: 0 }, { width: 40, height: 40 }), { x: 12, y: 12 });
});

test('distingue pequenos movimentos de um arraste', () => {
  assert.equal(isFloatingDrag({ x: 0, y: 0 }, { x: 3, y: 4 }), false);
  assert.equal(isFloatingDrag({ x: 0, y: 0 }, { x: 7, y: 0 }), true);
});
