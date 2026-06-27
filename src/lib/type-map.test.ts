import { describe, it, expect } from 'vitest';
import { TypeMap } from './type-map';

describe('TypeMap', () => {
  it('insert/get/has/remove(swap)/len/clear', () => {
    const m = new TypeMap<number>();
    m.insert(10, 100);
    m.insert(20, 200);
    m.insert(30, 300);
    expect(m.len()).toBe(3);
    expect(m.get(20)).toBe(200);
    expect(m.has(20)).toBe(true);
    expect(m.get(99)).toBeUndefined();
    expect(m.has(99)).toBe(false);

    m.insert(10, 111);
    expect(m.get(10)).toBe(111);

    expect(m.remove(20)).toBe(true); // 尾元素 30 填入 20 的空洞
    expect(m.get(20)).toBeUndefined();
    expect(m.has(20)).toBe(false);
    expect(m.get(30)).toBe(300);
    expect(m.remove(20)).toBe(false);
    expect(m.len()).toBe(2);

    m.clear();
    expect(m.len()).toBe(0);
    expect(m.get(10)).toBeUndefined();
  });

  it('ensure creates a slot via factory and returns existing object values by reference', () => {
    const m = new TypeMap<{ n: number }>();
    const v = m.ensure(1, () => ({ n: 0 }));
    expect(v).toEqual({ n: 0 });
    v.n = 42; // 对象值直接改字段
    expect(m.get(1)).toEqual({ n: 42 });

    let calls = 0;
    const v2 = m.ensure(1, () => {
      calls++;
      return { n: 99 };
    });
    expect(v2).toBe(v);
    expect(calls).toBe(0);
  });

  it('ensure can create primitive values; insert replaces them later', () => {
    const m = new TypeMap<number>();
    const v = m.ensure(5, () => 7);
    expect(v).toBe(7);
    expect(m.get(5)).toBe(7);
    m.insert(5, 8);
    expect(m.get(5)).toBe(8);
  });

  it('has distinguishes a stored undefined value from a missing id', () => {
    const m = new TypeMap<undefined>();
    m.insert(1, undefined);
    expect(m.get(1)).toBeUndefined();
    expect(m.has(1)).toBe(true);
    expect(m.get(2)).toBeUndefined();
    expect(m.has(2)).toBe(false);
  });

  it('iter passes values; objects mutate by reference; stops on true', () => {
    const objects = new TypeMap<{ n: number }>();
    objects.insert(1, { n: 10 });
    objects.insert(2, { n: 20 });
    objects.iter((_id, v) => {
      v.n++;
      return false;
    });
    expect(objects.get(1)).toEqual({ n: 11 });

    const m = new TypeMap<number>();
    m.insert(1, 10);
    m.insert(2, 20);
    m.insert(3, 30);
    const ids: number[] = [];
    m.iter((id, v) => {
      ids.push(id);
      m.insert(id, v + 1);
      return false;
    });
    expect(ids).toEqual([1, 2, 3]);
    expect(m.get(1)).toBe(11);

    const visited: number[] = [];
    m.iter((id) => {
      visited.push(id);
      return id === 2;
    });
    expect(visited).toEqual([1, 2]);
  });
});
