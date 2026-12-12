import { expect, it } from 'vitest';
import { latencyTone } from '../src/utils/nodeLatency';

it.each([
  [0, 'green'],
  [149.9, 'green'],
  [150, 'yellow'],
  [200, 'yellow'],
  [200.1, 'orange'],
  [300, 'orange'],
  [300.1, 'red'],
])('uses the right color for %s ms', (ms, color) => {
  expect(latencyTone({ status: 'ok', ms })).toBe(color);
});

it.each(['timeout', 'unreachable', 'unavailable', 'restricted', 'invalid', 'unsupported'])(
  'marks a %s result in red',
  status => expect(latencyTone({ status, ms: null })).toBe('red'),
);
