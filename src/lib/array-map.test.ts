import { describe, it, expect } from 'vitest';
import { ArrayMap } from './array-map';

describe('ArrayMap', () => {
  it('put does not dedup; get returns first match', () => {
    const m = new ArrayMap<string, number>();
    m.put('a', 1);
    m.put('a', 2); // 允许重复 key
    expect(m.len()).toBe(2);
    expect(m.get('a')).toEqual([0, 1]); // 命中第一个
    expect(m.get('z')).toBeUndefined();
    expect(m.has('a')).toBe(true);
    expect(m.has('z')).toBe(false);
  });

  it('setAt replaces a value returned by get', () => {
    const m = new ArrayMap<string, number>();
    m.put('x', 5);
    const found = m.get('x');
    expect(found).toEqual([0, 5]);
    const [i] = found!;
    expect(i).toBe(0);
    m.setAt(i, 50);
    expect(m.get('x')).toEqual([0, 50]);
    expect(m.get('nope')).toBeUndefined();
  });

  it('distinguishes a stored undefined value from a missing key via has', () => {
    const m = new ArrayMap<string, undefined>();
    m.put('x', undefined);
    expect(m.get('x')).toEqual([0, undefined]);
    expect(m.has('x')).toBe(true);
    expect(m.get('missing')).toBeUndefined();
    expect(m.has('missing')).toBe(false);
  });

  it('remove swaps last; len/clear', () => {
    const m = new ArrayMap<number, string>();
    m.put(1, 'a');
    m.put(2, 'b');
    m.put(3, 'c');
    m.remove(0); // 移除 key1，key3 移入槽位 0
    expect(m.get(1)).toBeUndefined();
    expect(m.get(3)).toEqual([0, 'c']);
    expect(m.len()).toBe(2);
    m.clear();
    expect(m.len()).toBe(0);
  });

  it('throws on invalid data indexes', () => {
    const m = new ArrayMap<string, number>();
    m.put('x', 1);
    expect(() => m.setAt(-1, 2)).toThrow(RangeError);
    expect(() => m.setAt(1, 2)).toThrow(RangeError);
    expect(() => m.remove(1)).toThrow(RangeError);
  });

  it('iter stops when callback returns true', () => {
    const m = new ArrayMap<number, number>();
    m.put(1, 10);
    m.put(2, 20);
    m.put(3, 30);
    const seen: number[] = [];
    m.iter((_k, v) => {
      seen.push(v);
      return v === 20;
    });
    expect(seen).toEqual([10, 20]);
  });
});
