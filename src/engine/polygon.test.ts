import { describe, it, expect } from 'vitest';
import { cleanRing, ringArea, ensureCCW, validateRing } from './polygon';
import type { Ring } from './types';

const rect = (w: number, h: number): Ring => [[0, 0], [w, 0], [w, h], [0, h]];

describe('polygon basics', () => {
  it('area is signed, positive for CCW', () => {
    expect(ringArea(rect(10, 20))).toBeCloseTo(200);
    expect(ringArea([...rect(10, 20)].reverse())).toBeCloseTo(-200);
  });

  it('ensureCCW reverses clockwise rings and reports it', () => {
    const { ring, reversed } = ensureCCW([...rect(10, 20)].reverse());
    expect(reversed).toBe(true);
    expect(ringArea(ring)).toBeGreaterThan(0);
  });

  it('clean drops duplicates, closing vertex and collinear vertices', () => {
    const r: Ring = [[0, 0], [0, 0], [5, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
    const { ring } = cleanRing(r);
    expect(ring).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
  });

  it('clean merges edges shorter than 0.5 m', () => {
    const r: Ring = [[0, 0], [20, 0], [20.2, 0.1], [20, 20], [0, 20]];
    const { ring, merged } = cleanRing(r);
    expect(ring.length).toBe(4);
    expect(merged).toBeGreaterThan(0);
  });

  it('clean keeps a map to source edge indices', () => {
    const r: Ring = [[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]];
    const { ring, sourceEdge } = cleanRing(r);
    expect(ring.length).toBe(4);
    // cleaned edge 1 (10,0)->(10,10) was drawn edge 2
    expect(sourceEdge[1]).toBe(2);
  });
});

describe('validateRing', () => {
  it('accepts a 20 x 30 rectangle', () => {
    expect(validateRing(rect(20, 30))).toEqual([]);
  });

  it('rejects fewer than 3 vertices', () => {
    const issues = validateRing([[0, 0], [10, 0]]);
    expect(issues[0].code).toBe('too-few-vertices');
    expect(issues[0].severity).toBe('error');
  });

  it('rejects a bow-tie and names the crossing edges', () => {
    const issues = validateRing([[0, 0], [30, 30], [30, 0], [0, 30]]);
    const i = issues.find((x) => x.code === 'self-intersection')!;
    expect(i).toBeDefined();
    expect(i.edgeIndices).toEqual([0, 2]);
    expect(i.message).toMatch(/edges? 1 and 3/);
  });

  it('rejects a figure-8 that touches itself at a shared vertex', () => {
    const r: Ring = [[0, 0], [20, 0], [20, 20], [40, 20], [40, 40], [20, 40], [20, 20], [0, 20]];
    const issues = validateRing(r);
    expect(issues.some((x) => x.code === 'self-touching')).toBe(true);
  });

  it('rejects a vertex lying on a non-adjacent edge', () => {
    // vertex 4 (20,0) lies on edge 0
    const r: Ring = [[0, 0], [40, 0], [40, 30], [30, 30], [20, 0], [10, 30], [0, 30]];
    const issues = validateRing(r);
    const i = issues.find((x) => x.code === 'self-touching')!;
    expect(i).toBeDefined();
    expect(i.edgeIndices).toContain(0);
  });

  it('rejects < 100 m2 as too-small', () => {
    expect(validateRing(rect(6, 10)).map((x) => x.code)).toContain('too-small');
  });

  it('rejects > 50,000 m2 as too-large', () => {
    expect(validateRing(rect(250, 250)).map((x) => x.code)).toContain('too-large');
  });
});
