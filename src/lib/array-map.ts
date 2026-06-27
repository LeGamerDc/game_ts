// 移植自 lib/arraymap.go。
import { assertIndex } from './assert';
import { type MapKey } from './common';

/**
 * ArrayMap 用两条平行数组线性存储 K/V，按 `===` 线性查找。Put 为了性能不检查重复 K。
 * 适合小规模、写多查少或允许重复语义的场景（tag 包用它存引用计数）。
 */
export class ArrayMap<K extends MapKey, V> {
  private nk: K[] = [];
  private nv: V[] = [];

  len(): number {
    return this.nk.length;
  }

  clear(): void {
    this.nk.length = 0;
    this.nv.length = 0;
  }

  /** 预留容量。TS 无容量概念，实现为 no-op（保留以兼容 Go API）。 */
  reserve(_n: number): void {
    // no-op
  }

  /** 返回 [下标, 值]；未命中返回 undefined。 */
  get(k: K): [number, V] | undefined {
    for (let i = 0; i < this.nk.length; i++) {
      if (this.nk[i] === k) {
        return [i, this.nv[i]];
      }
    }
    return undefined;
  }

  has(k: K): boolean {
    for (let i = 0; i < this.nk.length; i++) {
      if (this.nk[i] === k) {
        return true;
      }
    }
    return false;
  }

  /** 替换数据下标 i 的值；i 必须来自 get/top 等本容器 API。 */
  setAt(i: number, v: V): void {
    assertIndex(i, this.nv.length, 'ArrayMap.setAt');
    this.nv[i] = v;
  }

  /** 设置 kv，为了更好的性能不检查重复 K。 */
  put(k: K, v: V): void {
    this.nk.push(k);
    this.nv.push(v);
  }

  remove(i: number): void {
    assertIndex(i, this.nk.length, 'ArrayMap.remove');
    const n = this.nk.length - 1;
    if (n !== i) {
      this.nk[i] = this.nk[n];
      this.nv[i] = this.nv[n];
    }
    this.nk.length = n;
    this.nv.length = n;
  }

  /** 遍历；回调返回 true 提前停止。遍历期间禁止结构性增删。 */
  iter(f: (k: K, v: V) => boolean): void {
    const n = this.nk.length;
    for (let i = 0; i < n; i++) {
      if (f(this.nk[i], this.nv[i])) {
        return;
      }
    }
  }
}
