import { expect, it } from 'vitest';
import { parseCoordinates } from './coordinates';
it('accepts one longitude, latitude pair per line', () => {
  expect(parseCoordinates('100.5, 13.7\n100.6 13.7\n100.6, 13.8')).toEqual([[100.5,13.7],[100.6,13.7],[100.6,13.8]]);
});
it('rejects invalid, fewer than three, and over 200 corners', () => {
  for (const text of ['1,2', '100,13\n99,12\nNaN,10', '200,30\n1,2\n3,4', '1,2\n'.repeat(201)]) expect(parseCoordinates(text)).toBeNull();
});

it('accepts consistently unambiguous latitude, longitude pairs', () => {
  expect(parseCoordinates('13.7, 100.5\n13.7 100.6\n13.8, 100.6')).toEqual([[100.5,13.7],[100.6,13.7],[100.6,13.8]]);
  expect(parseCoordinates('-13.7, -100.5\n-13.7 -100.6\n-13.8, -100.6')).toEqual([[-100.5,-13.7],[-100.6,-13.7],[-100.6,-13.8]]);
});

it('rejects mixed or invalid pair orders, including ambiguous rows in a swapped list', () => {
  for (const text of ['13,100\n100,13\n14,101', '13,100\n14,80\n14,101', '13,181\n13,100\n14,101', '91,100\n13,100\n14,101']) expect(parseCoordinates(text)).toBeNull();
  expect(parseCoordinates('13,14\n14,15\n15,16')).toEqual([[13,14],[14,15],[15,16]]);
});
