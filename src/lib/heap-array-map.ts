// 移植自 lib/heaparraymap.go。
import { assertIndex, assertNotEmpty } from './assert';
import { type MapKey, type Ordered } from './common';

/** 堆节点：i 为数据下标，sk 为排序键。对应 Go 的 `index[S]`。 */
interface HeapEntry<S> {
  i: number;
  sk: S;
}

/** 父节点下标，复刻 Go `(j-1)/2` 向零截断（j=0 时得 0）。 */
function parent(j: number): number {
  return Math.trunc((j - 1) / 2);
}

/**
 * HeapArrayMap：线性查找的 ArrayMap 叠加一个按 S 排序的最小堆。
 *   - nk/nv：数据数组，按数据下标存储。
 *   - np：数据下标 -> 堆位置。
 *   - h：堆数组，h[pos].i 为该位置对应的数据下标。
 * 不变量：h[np[d]].i == d。
 */
export class HeapArrayMap<K extends MapKey, S extends Ordered, V> {
  private nk: K[] = [];
  private nv: V[] = [];
  private np: number[] = [];
  private h: HeapEntry<S>[] = [];

  clear(): void {
    this.nk.length = 0;
    this.nv.length = 0;
    this.np.length = 0;
    this.h.length = 0;
  }

  /** 预留容量。对应 Go 的 slices.Grow（保留已有数据），TS 无容量概念，实现为 no-op。 */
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

  /** 替换数据下标 i 的值，不修改堆排序键。 */
  setAt(i: number, v: V): void {
    assertIndex(i, this.nv.length, 'HeapArrayMap.setAt');
    this.nv[i] = v;
  }

  /** 更新数据下标 i 的排序键为 s，并修复堆。 */
  update(i: number, s: S): void {
    assertIndex(i, this.np.length, 'HeapArrayMap.update');
    const p = this.np[i];
    this.h[p].sk = s;
    this.np[i] = this.fix(p);
  }

  /** 按数据下标移除。 */
  remove(i: number): void {
    assertIndex(i, this.nk.length, 'HeapArrayMap.remove');
    this.removeHeap(this.np[i]);
    const n = this.nk.length - 1;
    if (n !== i) {
      this.nk[i] = this.nk[n];
      this.nv[i] = this.nv[n];
      this.np[i] = this.np[n];
      this.h[this.np[i]].i = i;
    }
    this.nk.length = n;
    this.nv.length = n;
    this.np.length = n;
  }

  /** 设置 kv 与排序键 s，为了更好的性能不检查重复 K。 */
  push(k: K, v: V, s: S): void {
    const n = this.nk.length;
    this.nk.push(k);
    this.nv.push(v);
    this.np.push(n);
    this.pushHeap({ i: n, sk: s });
  }

  /** 返回堆顶 [下标, K, V, S]。空堆时抛 RangeError。 */
  top(): [number, K, V, S] {
    assertNotEmpty(this.h.length, 'HeapArrayMap.top');
    const d = this.h[0].i;
    return [d, this.nk[d], this.nv[d], this.h[0].sk];
  }

  pop(): void {
    assertNotEmpty(this.h.length, 'HeapArrayMap.pop');
    this.remove(this.h[0].i);
  }

  size(): number {
    return this.nk.length;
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

  // ── 堆内部操作（对应 Go 的 up/down/fix/push/pop/remove/check）─────────────────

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
    if (this.nk.length !== n || this.nv.length !== n || this.np.length !== n) {
      return false;
    }
    for (let i = 0; i < n; i++) {
      if (this.h[this.np[i]].i !== i) {
        return false;
      }
    }
    return true;
  }
}
