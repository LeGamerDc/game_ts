import { describe, it, expect } from 'vitest';
import { HeapIndexMap } from './heap-index-map';

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

describe('HeapIndexMap', () => {
  it('push/get/top/setAt/update/filter/pop (mirrors Go TestHeapIndexMap)', () => {
    const m = new HeapIndexMap<string, number, number>();
    m.reserve(10);
    expect(m.size()).toBe(0);

    m.push('task1', 100, 5.5);
    m.push('task2', 200, 2.1);
    m.push('task3', 300, 8.8);
    m.push('task4', 400, 1.0);
    expect(m.size()).toBe(4);
    expect(m.check()).toBe(true);

    m.push('task2', 250, 0.5); // 更新现有
    expect(m.check()).toBe(true);
    expect(m.get('task2')).toEqual([1, 250]);
    {
      const [, k, v, s] = m.top();
      expect([k, v, s]).toEqual(['task2', 250, 0.5]);
    }

    const task1 = m.get('task1');
    expect(task1).toEqual([0, 100]);
    m.setAt(task1![0], 150);
    expect(m.get('task1')).toEqual([0, 150]);

    const task3 = m.get('task3');
    expect(task3).toBeDefined();
    const [i3] = task3!;
    m.update(i3, 0.1);
    expect(m.check()).toBe(true);

    m.filter((v) => v >= 200);
    expect(m.check()).toBe(true);
    m.iter((_k, v) => {
      expect(v).toBeGreaterThanOrEqual(200);
    });

    const before = m.size();
    m.pop();
    expect(m.size()).toBe(before - 1);
    expect(m.check()).toBe(true);
  });

  it('push with existing key updates value and priority', () => {
    const h = new HeapIndexMap<string, number, number>();
    h.push('k1', 1, 5);
    h.push('k1', 2, 1);
    expect(h.size()).toBe(1);
    const [, k, v, s] = h.top();
    expect([k, v, s]).toEqual(['k1', 2, 1]);
  });

  it('pop order is sorted', () => {
    const h = new HeapIndexMap<number, number, number>();
    const rng = lcg(99);
    for (let i = 0; i < 200; i++) h.push(i, i, rng() % 1000);
    expect(h.check()).toBe(true);
    const popped: number[] = [];
    while (h.size() > 0) {
      popped.push(h.top()[3]);
      h.pop();
      expect(h.check()).toBe(true);
    }
    for (let i = 1; i < popped.length; i++) {
      expect(popped[i]).toBeGreaterThanOrEqual(popped[i - 1]);
    }
  });

  it('update sifts up then down', () => {
    const h = new HeapIndexMap<string, number, string>();
    h.push('a', 'A', 10);
    h.push('b', 'B', 20);
    h.push('c', 'C', 30);
    h.push('d', 'D', 40);
    const c = h.get('c');
    expect(c).toBeDefined();
    const [ci] = c!;
    h.update(ci, 0);
    expect(h.check()).toBe(true);
    expect(h.top()[1]).toBe('c');
    h.update(ci, 50);
    expect(h.check()).toBe(true);
    expect(h.top()[1]).toBe('a');
  });

  it('remove root keeps invariant; clear + reuse', () => {
    const h = new HeapIndexMap<number, number, number>();
    [50, 10, 30, 40, 20, 60, 70].forEach((p, i) => h.push(i, i, p));
    expect(h.check()).toBe(true);
    const [rootIdx, rootKey] = h.top();
    h.remove(rootIdx);
    expect(h.check()).toBe(true);
    expect(h.get(rootKey)).toBeUndefined();

    h.clear();
    expect(h.size()).toBe(0);
    expect(h.check()).toBe(true);
    h.push(1, 10, 3);
    h.push(2, 20, 7);
    expect(h.size()).toBe(2);
    expect(h.check()).toBe(true);
    expect(h.top()[1]).toBe(1); // 优先级最小(3) 的 key 1
  });

  it('distinguishes a stored undefined value from a missing key via has', () => {
    const h = new HeapIndexMap<string, number, undefined>();
    h.push('x', undefined, 1);
    expect(h.get('x')).toEqual([0, undefined]);
    expect(h.has('x')).toBe(true);
    expect(h.get('missing')).toBeUndefined();
    expect(h.has('missing')).toBe(false);
  });

  it('throws on invalid data indexes and empty heap access', () => {
    const h = new HeapIndexMap<string, number, number>();
    expect(() => h.top()).toThrow(RangeError);
    expect(() => h.pop()).toThrow(RangeError);
    h.push('x', 1, 1);
    expect(() => h.setAt(1, 2)).toThrow(RangeError);
    expect(() => h.update(-1, 2)).toThrow(RangeError);
    expect(() => h.remove(1)).toThrow(RangeError);
  });
});
