// 移植自 lib/indexset.go。
import { assertIndex } from './assert';
import { type MapKey } from './common';

/** IndexSet 是 IndexMap 的"只有 key"版本：紧凑数组 + map 索引，Remove 用尾元素填洞。 */
export class IndexSet<K extends MapKey> {
  private index = new Map<K, number>();
  private nk: K[] = [];

  /** 预分配容量。TS 无容量概念，`n` 仅为兼容 Go API；调用会把容器重置为空。 */
  init(_n = 0): void {
    this.index = new Map<K, number>();
    this.nk = [];
  }

  clear(): void {
    this.index.clear();
    this.nk.length = 0;
  }

  /** 返回元素下标；不存在返回 undefined。 */
  get(k: K): number | undefined {
    return this.index.get(k);
  }

  has(k: K): boolean {
    return this.index.has(k);
  }

  put(k: K): void {
    if (this.index.has(k)) {
      return;
    }
    this.index.set(k, this.nk.length);
    this.nk.push(k);
  }

  remove(i: number): void {
    assertIndex(i, this.nk.length, 'IndexSet.remove');
    const removedKey = this.nk[i];
    const n = this.nk.length - 1;
    if (n !== i) {
      this.nk[i] = this.nk[n];
      this.index.set(this.nk[i], i);
    }
    this.index.delete(removedKey);
    this.nk.length = n;
  }

  iter(f: (k: K) => void): void {
    // 进入循环时固定长度（贴近 Go range 语义）；遍历期间禁止结构性增删。
    const n = this.nk.length;
    for (let i = 0; i < n; i++) {
      f(this.nk[i]);
    }
  }

  /** 返回底层 key 数组（与 Go Raw 一致，调用方不应修改其结构）。 */
  raw(): readonly K[] {
    return this.nk;
  }
}
