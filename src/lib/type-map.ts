// 移植自 lib/typemap.go。

/**
 * TypeMap 通过 id->下标 的映射，将 V 紧凑地存放在连续的 data 数组中，避免直接使用 Map<id, V>。
 * Remove 时用最后一个元素填补空洞，保持 data 紧凑。
 */
export class TypeMap<V> {
  private ki = new Map<number, number>(); // id -> 下标
  private ik: number[] = []; // 下标 -> id
  private data: V[] = [];

  /** 预分配容量。TS 无容量概念，`n` 仅为兼容 Go API；调用会把容器重置为空。 */
  init(_n = 0): void {
    this.ki = new Map<number, number>();
    this.ik = [];
    this.data = [];
  }

  len(): number {
    return this.data.length;
  }

  clear(): void {
    this.ki.clear();
    this.ik.length = 0;
    this.data.length = 0;
  }

  /** 插入或更新 id 对应的值。 */
  insert(id: number, v: V): void {
    const i = this.ki.get(id);
    if (i !== undefined) {
      this.data[i] = v;
      return;
    }
    this.ki.set(id, this.data.length);
    this.ik.push(id);
    this.data.push(v);
  }

  /** 返回 id 对应的值；不存在时用 make 创建、保存并返回。 */
  ensure(id: number, make: () => V): V {
    const i = this.ki.get(id);
    if (i !== undefined) {
      return this.data[i];
    }
    const n = this.data.length;
    const v = make();
    this.ki.set(id, n);
    this.ik.push(id);
    this.data.push(v);
    return v;
  }

  /** 返回值；不存在返回 undefined。 */
  get(id: number): V | undefined {
    const i = this.ki.get(id);
    if (i !== undefined) {
      return this.data[i];
    }
    return undefined;
  }

  has(id: number): boolean {
    return this.ki.has(id);
  }

  /** 删除 id，返回是否存在。删除后把最后一个元素搬到空洞处，保持紧凑。 */
  remove(id: number): boolean {
    const i = this.ki.get(id);
    if (i === undefined) {
      return false;
    }
    const n = this.data.length - 1;
    if (i !== n) {
      const last = this.ik[n];
      this.data[i] = this.data[n];
      this.ik[i] = last;
      this.ki.set(last, i);
    }
    this.data.length = n;
    this.ik.length = n;
    this.ki.delete(id);
    return true;
  }

  /**
   * 按 data 顺序遍历，f 返回 true 时提前结束。对象值可在回调内直接改字段；遍历期间禁止结构性增删。
   */
  iter(f: (id: number, v: V) => boolean): void {
    const n = this.data.length;
    for (let i = 0; i < n; i++) {
      if (f(this.ik[i], this.data[i])) {
        return;
      }
    }
  }
}
