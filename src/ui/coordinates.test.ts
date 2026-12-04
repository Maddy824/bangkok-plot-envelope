import { expect, it } from 'vitest';
import { parseCoordinates } from './coordinates';
it('accepts one longitude, latitude pair per line', () => {
  expect(parseCoordinates('100.5, 13.7\n100.6 13.7\n100.6, 13.8')).toEqual([[100.5,13.7],[100.6,13.7],[100.6,13.8]]);
});
it('rejects invalid, fewer than three, and over 200 corners', () => {
  for (const text of ['1,2', '100,13\n99,12\nNaN,10', '200,30\n1,2\n3,4', '1,2\n'.repeat(201)]) expect(parseCoordinates(text)).toBeNull();
});
