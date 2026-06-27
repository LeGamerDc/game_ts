import { describe, it, expect } from 'vitest';
import { IndexSet } from './index-set';

describe('IndexSet', () => {
  it('put dedups, get returns index, has returns presence', () => {
    const s = new IndexSet<number>();
    s.put(10);
    s.put(20);
    s.put(10); // 重复忽略
    expect(s.get(10)).toBe(0);
    expect(s.get(20)).toBe(1);
    expect(s.get(99)).toBeUndefined();
    expect(s.has(10)).toBe(true);
    expect(s.has(99)).toBe(false);
    expect(s.raw()).toEqual([10, 20]);
  });

  it('remove swaps last into hole', () => {
    const s = new IndexSet<number>();
    s.put(1);
    s.put(2);
    s.put(3);
    s.remove(0); // 移除 1，尾元素 3 填入槽位 0
    expect(s.get(1)).toBeUndefined();
    expect(s.get(3)).toBe(0);
    expect(s.get(2)).toBe(1);
  });

  it('throws on invalid data indexes', () => {
    const s = new IndexSet<number>();
    s.put(1);
    expect(() => s.remove(-1)).toThrow(RangeError);
    expect(() => s.remove(1)).toThrow(RangeError);
  });

  it('iter + clear', () => {
    const s = new IndexSet<number>();
    s.put(5);
    s.put(6);
    const seen: number[] = [];
    s.iter((k) => seen.push(k));
    expect(seen).toEqual([5, 6]);
    s.clear();
    expect(s.raw()).toEqual([]);
    expect(s.get(5)).toBeUndefined();
    expect(s.has(5)).toBe(false);
  });
});
