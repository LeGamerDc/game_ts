import { describe, it, expect } from 'vitest';
import { HeapArrayMap } from './heap-array-map';

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

describe('HeapArrayMap', () => {
  it('min-heap pop order is sorted, invariant holds', () => {
    const m = new HeapArrayMap<number, number, number>();
    const rng = lcg(12345);
    for (let i = 0; i < 200; i++) m.push(i, i, rng() % 1000);
    expect(m.check()).toBe(true);
    const popped: number[] = [];
    while (m.size() > 0) {
      const [, , , s] = m.top();
      popped.push(s);
      m.pop();
      expect(m.check()).toBe(true);
    }
    for (let i = 1; i < popped.length; i++) {
      expect(popped[i]).toBeGreaterThanOrEqual(popped[i - 1]);
    }
  });

  it('top returns min; update re-heaps; setAt replaces value', () => {
    const m = new HeapArrayMap<string, number, number>();
    m.push('a', 100, 5);
    m.push('b', 200, 2);
    m.push('c', 300, 8);
    expect(m.check()).toBe(true);
    {
      const [, k, v, s] = m.top();
      expect([k, v, s]).toEqual(['b', 200, 2]);
    }
    const found = m.get('a');
    expect(found).toEqual([0, 100]);
    const [i] = found!;
    expect(i).toBeGreaterThanOrEqual(0);
    m.setAt(i, 150);
    expect(m.get('a')).toEqual([i, 150]);

    const c = m.get('c');
    expect(c).toBeDefined();
    const [ci] = c!;
    m.update(ci, 0); // c 优先级降为 0，上浮成堆顶
    expect(m.check()).toBe(true);
    const [, k, v, s] = m.top();
    expect(k).toBe('c');
    expect(v).toBe(300);
    expect(s).toBe(0);
  });

  it('remove keeps invariant', () => {
    const m = new HeapArrayMap<number, number, number>();
    for (const [k, p] of [
      [0, 50],
      [1, 10],
      [2, 30],
      [3, 40],
      [4, 20],
    ] as const) {
      m.push(k, k, p);
    }
    const found = m.get(2);
    expect(found).toBeDefined();
    const [i] = found!;
    m.remove(i);
    expect(m.check()).toBe(true);
    expect(m.get(2)).toBeUndefined();
    expect(m.size()).toBe(4);
  });

  it('distinguishes a stored undefined value from a missing key via has', () => {
    const m = new HeapArrayMap<string, number, undefined>();
    m.push('x', undefined, 1);
    expect(m.get('x')).toEqual([0, undefined]);
    expect(m.has('x')).toBe(true);
    expect(m.get('missing')).toBeUndefined();
    expect(m.has('missing')).toBe(false);
  });

  it('throws on invalid data indexes and empty heap access', () => {
    const m = new HeapArrayMap<string, number, number>();
    expect(() => m.top()).toThrow(RangeError);
    expect(() => m.pop()).toThrow(RangeError);
    m.push('x', 1, 1);
    expect(() => m.setAt(1, 2)).toThrow(RangeError);
    expect(() => m.update(-1, 2)).toThrow(RangeError);
    expect(() => m.remove(1)).toThrow(RangeError);
  });
});
