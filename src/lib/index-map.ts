// 移植自 lib/IndexMap.go。
import { assertIndex } from './assert';
import { type MapKey } from './common';

/**
 * IndexMap 用 `map[K]index` + 紧凑数组存储 K/V，Remove 时用尾元素填补空洞保持紧凑。
 *
 * 与 Go 不同：构造即可用（字段初始化已建好内部结构），`init`/容量参数仅为兼容 Go API。
 */
export class IndexMap<K extends MapKey, V> {
  private index = new Map<K, number>();
  private nk: K[] = [];
  private nv: V[] = [];

  /** 预分配容量。TS 无容量概念，`n` 仅为兼容 Go API；调用会把容器重置为空。 */
  init(_n = 0): void {
    this.index = new Map<K, number>();
    this.nk = [];
    this.nv = [];
  }

  clear(): void {
    this.index.clear();
    this.nk.length = 0;
    this.nv.length = 0;
  }

  /** 返回 [下标, 值]；未命中返回 undefined。 */
  get(k: K): [number, V] | undefined {
    const i = this.index.get(k);
    if (i !== undefined) {
      return [i, this.nv[i]];
    }
    return undefined;
  }

  has(k: K): boolean {
    return this.index.has(k);
  }

  /** 替换数据下标 i 的值；i 必须来自 get/top 等本容器 API。 */
  setAt(i: number, v: V): void {
    assertIndex(i, this.nv.length, 'IndexMap.setAt');
    this.nv[i] = v;
  }

  put(k: K, v: V): void {
    const i = this.index.get(k);
    if (i !== undefined) {
      this.nv[i] = v;
      return;
    }
    this.index.set(k, this.nv.length);
    this.nk.push(k);
    this.nv.push(v);
  }

  remove(i: number): void {
    assertIndex(i, this.nv.length, 'IndexMap.remove');
    const removedKey = this.nk[i];
    const n = this.nv.length - 1;
    if (n !== i) {
      this.nk[i] = this.nk[n];
      this.nv[i] = this.nv[n];
      this.index.set(this.nk[i], i);
    }
    this.index.delete(removedKey);
    this.nk.length = n;
    this.nv.length = n;
  }

  iter(f: (k: K, v: V) => void): void {
    // 进入循环时固定长度（贴近 Go range 语义）；遍历期间禁止结构性增删。
    const n = this.nv.length;
    for (let i = 0; i < n; i++) {
      f(this.nk[i], this.nv[i]);
    }
  }
}
