import test from 'node:test';
import assert from 'node:assert/strict';
import { nextCamera, pickCamera } from './camera';

const CAMS = [
  { deviceId: 'uw', label: 'Back Ultra Wide Camera' },
  { deviceId: 'main', label: 'Back Camera' },
  { deviceId: 'wide', label: 'Back Wide Camera' },
  { deviceId: 'macro', label: 'Back Macro Camera' },
  { deviceId: 'front', label: 'Front Camera' },
];

test('prefers a non-ultra-wide back camera', () => {
  assert.equal(pickCamera(CAMS), 'main');
  // Order does not matter: ultra-wide first is still skipped.
  assert.equal(pickCamera([...CAMS].reverse()), 'main');
});

test('keeps "wide" when it is the only back camera', () => {
  assert.equal(pickCamera([{ deviceId: 'wide', label: 'Back Wide Camera' }, { deviceId: 'front', label: 'Front Camera' }]), 'wide');
  assert.equal(pickCamera([{ deviceId: 'wide', label: 'Back Wide Camera' }]), 'wide');
});

test('falls back to the remembered device when it still exists', () => {
  assert.equal(pickCamera(CAMS, 'uw'), 'uw');
  // A remembered device that is gone falls back to the normal choice.
  assert.equal(pickCamera(CAMS, 'unplugged'), 'main');
});

test('falls back to the first back camera when only avoided lenses exist, then to any camera', () => {
  assert.equal(pickCamera([{ deviceId: 'uw', label: 'Back Ultra Wide Camera' }, { deviceId: 'tele', label: 'Back Tele Camera' }]), 'uw');
  assert.equal(pickCamera([{ deviceId: 'a', label: 'camera 1' }, { deviceId: 'b', label: 'camera 2' }]), 'a');
  assert.equal(pickCamera([]), null);
});

test('nextCamera cycles through every camera and wraps around', () => {
  assert.equal(nextCamera(CAMS, 'main'), 'wide');
  assert.equal(nextCamera(CAMS, 'front'), 'uw');
  assert.equal(nextCamera(CAMS, 'unknown'), 'uw');
  assert.equal(nextCamera([], 'x'), null);
});
