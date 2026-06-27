// 移植自 lib/heapindexmap.go。
import { assertIndex, assertNotEmpty } from './assert';
import { type MapKey, type Ordered } from './common';

/** 堆节点：i 为数据下标，sk 为排序键。对应 Go 的 `index[S]`。 */
interface HeapEntry<S> {
  i: number;
  sk: S;
}

function parent(j: number): number {
  return Math.trunc((j - 1) / 2);
}

/**
 * HeapIndexMap：在 HeapArrayMap 基础上加 `index: Map<K, 下标>`，把 O(n) 查找降为 O(1)，
 * 并支持按 K 去重的 Push、以及 Filter。被 sched/ser 调度器用作 ref -> deadline 的定时堆。
 */
export class HeapIndexMap<K extends MapKey, S extends Ordered, V> {
  private nk: K[] = [];
  private nv: V[] = [];
  private np: number[] = [];
  private index = new Map<K, number>();
  private h: HeapEntry<S>[] = [];

  clear(): void {
    this.index.clear();
    this.nk.length = 0;
    this.nv.length = 0;
    this.np.length = 0;
    this.h.length = 0;
  }

  /**
   * 预留容量。对应 Go 的 `make([]T, 0, n)`：会把容器**重置为空**（Go 的 Reserve 即如此），
   * 通常只在初始化时调用。TS 无容量概念，仅做重置。
   */
  reserve(_n: number): void {
    this.nk = [];
    this.nv = [];
    this.np = [];
    this.index = new Map<K, number>();
    this.h = [];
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

  /** 替换数据下标 i 的值，不修改堆排序键。 */
  setAt(i: number, v: V): void {
    assertIndex(i, this.nv.length, 'HeapIndexMap.setAt');
    this.nv[i] = v;
  }

  update(i: number, s: S): void {
    assertIndex(i, this.np.length, 'HeapIndexMap.update');
    const p = this.np[i];
    this.h[p].sk = s;
    this.np[i] = this.fix(p);
  }

  /** 按数据下标移除。 */
  remove(i: number): void {
    assertIndex(i, this.nk.length, 'HeapIndexMap.remove');
    const removedKey = this.nk[i];
    const n = this.nk.length - 1;
    this.removeHeap(this.np[i]);
    if (n !== i) {
      this.nk[i] = this.nk[n];
      this.nv[i] = this.nv[n];
      this.np[i] = this.np[n];
      this.h[this.np[i]].i = i;
      this.index.set(this.nk[i], i);
    }
    this.index.delete(removedKey);
    this.nk.length = n;
    this.nv.length = n;
    this.np.length = n;
  }

  /** 设置 kv 与排序键 s；K 已存在则更新值与排序键。 */
  push(k: K, v: V, s: S): void {
    const exist = this.index.get(k);
    if (exist !== undefined) {
      this.nv[exist] = v;
      this.update(exist, s);
      return;
    }
    const n = this.nv.length;
    this.index.set(k, n);
    this.nk.push(k);
    this.nv.push(v);
    this.np.push(n);
    this.pushHeap({ i: n, sk: s });
  }

  /** 返回堆顶 [下标, K, V, S]。空堆时抛 RangeError。 */
  top(): [number, K, V, S] {
    assertNotEmpty(this.h.length, 'HeapIndexMap.top');
    const i = this.h[0].i;
    return [i, this.nk[i], this.nv[i], this.h[0].sk];
  }

  pop(): void {
    assertNotEmpty(this.h.length, 'HeapIndexMap.pop');
    this.remove(this.h[0].i);
  }

  size(): number {
    return this.nk.length;
  }

  iter(f: (k: K, v: V) => void): void {
    // 进入循环时固定长度（贴近 Go range 语义）；遍历期间禁止结构性增删。
    const n = this.nv.length;
    for (let i = 0; i < n; i++) {
      f(this.nk[i], this.nv[i]);
    }
  }

  /** 保留 f 返回 true 的元素，移除其余（就地、保持紧凑）。 */
  filter(f: (v: V) => boolean): void {
    let n = this.nk.length - 1;
    for (let i = 0; i <= n; ) {
      if (f(this.nv[i])) {
        i++;
      } else {
        this.remove(i);
        n--;
      }
    }
  }

  // ── 堆内部操作 ────────────────────────────────────────────────────────────

  private up(j: number): number {
    for (;;) {
      const i = parent(j);
      if (i === j || this.h[i].sk <= this.h[j].sk) {
        break;
      }
      this.np[this.h[i].i] = j;
      this.np[this.h[j].i] = i;
      const tmp = this.h[i];
      this.h[i] = this.h[j];
      this.h[j] = tmp;
      j = i;
    }
    return j;
  }

  private down(i0: number, n: number): number {
    let i = i0;
    for (;;) {
      const j1 = 2 * i + 1;
      if (j1 >= n) {
        break;
      }
      let j = j1;
      const j2 = j1 + 1;
      if (j2 < n && this.h[j2].sk <= this.h[j].sk) {
        j = j2;
      }
      if (this.h[i].sk <= this.h[j].sk) {
        break;
      }
      this.np[this.h[i].i] = j;
      this.np[this.h[j].i] = i;
      const tmp = this.h[i];
      this.h[i] = this.h[j];
      this.h[j] = tmp;
      i = j;
    }
    return i;
  }

  private fix(i: number): number {
    const ni = this.down(i, this.h.length);
    if (ni === i) {
      return this.up(i);
    }
    return ni;
  }

  private pushHeap(x: HeapEntry<S>): number {
    this.h.push(x);
    return this.up(this.h.length - 1);
  }

  /** 对应 Go 内部 `pop()`，当前 Go 源码未调用，移植以保持一致。 */
  private popHeap(): HeapEntry<S> {
    const n = this.h.length - 1;
    this.np[this.h[n].i] = 0;
    const tmp = this.h[0];
    this.h[0] = this.h[n];
    this.h[n] = tmp;
    this.down(0, n);
    const x = this.h[n];
    this.h.length = n;
    return x;
  }

  private removeHeap(i: number): void {
    const n = this.h.length - 1;
    if (n !== i) {
      this.np[this.h[n].i] = i;
      const tmp = this.h[i];
      this.h[i] = this.h[n];
      this.h[n] = tmp;
      if (this.down(i, n) === i) {
        this.up(i);
      }
    }
    this.h.length = n;
  }

  /** 堆不变量自检（Go 内部 check()，移植为 public 供测试调用）。 */
  check(): boolean {
    const n = this.h.length;
    if (
      this.nk.length !== n ||
      this.nv.length !== n ||
      this.np.length !== n ||
      this.index.size !== n
    ) {
      return false;
    }
    for (let i = 0; i < n; i++) {
      if (this.h[this.np[i]].i !== i) {
        return false;
      }
      if (this.index.get(this.nk[i]) !== i) {
        return false;
      }
    }
    return true;
  }
}
