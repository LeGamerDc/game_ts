import { describe, it, expect } from 'vitest';
import { IndexMap } from './index-map';

describe('IndexMap', () => {
  it('put/get/update', () => {
    const m = new IndexMap<string, number>();
    m.put('a', 1);
    m.put('b', 2);
    m.put('c', 3);
    expect(m.get('a')).toEqual([0, 1]);
    expect(m.get('b')).toEqual([1, 2]);
    expect(m.get('z')).toBeUndefined();
    expect(m.has('a')).toBe(true);
    expect(m.has('z')).toBe(false);
    m.put('b', 20);
    expect(m.get('b')).toEqual([1, 20]);
  });

  it('setAt replaces a value returned by get', () => {
    const m = new IndexMap<string, number>();
    m.put('a', 1);
    const found = m.get('a');
    expect(found).toEqual([0, 1]);
    const [i] = found!;
    expect(i).toBe(0);
    m.setAt(i, 99);
    expect(m.get('a')).toEqual([0, 99]);
    expect(m.get('missing')).toBeUndefined();
  });

  it('distinguishes a stored undefined value from a missing key via has', () => {
    const m = new IndexMap<string, undefined>();
    m.put('x', undefined);
    expect(m.get('x')).toEqual([0, undefined]);
    expect(m.has('x')).toBe(true);
    expect(m.get('missing')).toBeUndefined();
    expect(m.has('missing')).toBe(false);
  });

  it('remove swaps last into hole and fixes index', () => {
    const m = new IndexMap<string, number>();
    m.put('a', 1);
    m.put('b', 2);
    m.put('c', 3);
    m.put('d', 4);
    m.remove(1); // 移除 'b'，尾元素 'd' 填入槽位 1
    expect(m.get('b')).toBeUndefined();
    expect(m.get('d')).toEqual([1, 4]);
    expect(m.get('a')).toEqual([0, 1]);
    expect(m.get('c')).toEqual([2, 3]);
  });

  it('remove tail', () => {
    const m = new IndexMap<string, number>();
    m.put('a', 1);
    m.put('b', 2);
    m.remove(1);
    expect(m.get('b')).toBeUndefined();
    expect(m.get('a')).toEqual([0, 1]);
  });

  it('throws on invalid data indexes', () => {
    const m = new IndexMap<string, number>();
    m.put('x', 1);
    expect(() => m.setAt(-1, 2)).toThrow(RangeError);
    expect(() => m.setAt(1, 2)).toThrow(RangeError);
    expect(() => m.remove(1)).toThrow(RangeError);
  });

  it('iter + clear', () => {
    const m = new IndexMap<string, number>();
    m.put('a', 1);
    m.put('b', 2);
    const seen: Array<[string, number]> = [];
    m.iter((k, v) => seen.push([k, v]));
    expect(seen).toEqual([
      ['a', 1],
      ['b', 2],
    ]);
    m.clear();
    let count = 0;
    m.iter(() => count++);
    expect(count).toBe(0);
    expect(m.get('a')).toBeUndefined();
  });
});
