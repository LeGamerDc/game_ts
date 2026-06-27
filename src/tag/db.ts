// 移植自 tag/db.go。
//
// 说明：tag 字符串假定为 ASCII 标识符（小写 + 点分段）。Go 按字节切片/比较，TS 按 UTF-16
// code unit；对 ASCII 二者一致。见 decision.md §13。

/**
 * Key 是层级标签的紧凑标识，由 build 分配。对应 Go 的 `uint16`（见 decision.md §2）。
 * 零值（InvalidKey）表示"无标签"/"无父节点"；真实 id 从 1 开始，故一个 DB 最多 65535 个标签。
 */
export type Key = number;

/** 不存在的标签或根标签的父节点的哨兵值。 */
export const InvalidKey: Key = 0;

/** 小写化并校验一个标签字符串；非法时抛异常（见 decision.md §8）。 */
function normalize(s: string): string {
  s = s.toLowerCase();
  if (s === '') {
    throw new Error('tag: empty tag string');
  }
  if (s[0] === '.' || s[s.length - 1] === '.') {
    throw new Error(`tag: leading/trailing dot in ${JSON.stringify(s)}`);
  }
  if (s.includes('..')) {
    throw new Error(`tag: empty segment in ${JSON.stringify(s)}`);
  }
  return s;
}

/**
 * DB 是不可变的标签字典。由全部（可能用到的）标签经 build 一次性构建，之后只读。
 *
 * 标签是点分层级字符串（"a.b.c"）。build 会折叠大小写、校验语法、展开所有祖先前缀、排序，
 * 并从 1 开始分配稠密 id（id 0 == InvalidKey）。排序后的分配让相同输入集得到确定性的 id。
 */
export class DB {
  private constructor(
    private readonly s2i: Map<string, Key>, // 规范化字符串 -> id
    private readonly i2s: string[], // id -> 字符串（下标 0 为非法哨兵）
    private readonly pi: Key[], // id -> 父 id（根为 InvalidKey）
  ) {}

  /**
   * 从标签字符串流构建不可变 DB。每个标签会被小写化并校验；祖先前缀自动创建
   * （注册 "a.b.c" 也会注册 "a.b" 和 "a"）。非法标签或超过 65535 个标签时抛异常。
   */
  static build(tags: Iterable<string>): DB {
    // string 本身可迭代（按字符），但 Go 的 iter.Seq[string] 不接受裸 string——拦下这个常见误用。
    if (typeof tags === 'string') {
      throw new Error('tag: build expects an iterable of tag strings, not a single string');
    }
    const set = new Set<string>();
    for (const raw of tags) {
      const s = normalize(raw);
      // 注册 s 及其每个祖先前缀。
      for (let i = 0; i <= s.length; i++) {
        if (i === s.length || s[i] === '.') {
          set.add(s.substring(0, i));
        }
      }
    }

    // 用与 Go `slices.Sort`（字符串 `<`）一致的字节序/code-unit 序排序。
    const sorted = Array.from(set).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    // id 取值 1..len(sorted)；Key 是 uint16，故字典上限 65535。
    if (sorted.length > 0xffff) {
      throw new Error(`tag: too many tags (${sorted.length}), max is 65535`);
    }

    const s2i = new Map<string, Key>();
    const i2s = new Array<string>(sorted.length + 1).fill('');
    const pi = new Array<Key>(sorted.length + 1).fill(InvalidKey);

    for (let idx = 0; idx < sorted.length; idx++) {
      const id = idx + 1;
      s2i.set(sorted[idx], id);
      i2s[id] = sorted[idx];
    }
    // 解析父节点。真前缀总排在完整串之前，故父 id 严格更小——不可能成环。
    for (let idx = 0; idx < sorted.length; idx++) {
      const id = idx + 1;
      const s = sorted[idx];
      const dot = s.lastIndexOf('.');
      if (dot >= 0) {
        pi[id] = s2i.get(s.substring(0, dot))!;
      }
    }
    return new DB(s2i, i2s, pi);
  }

  /** 把标签字符串（大小写不敏感）解析为 id；不存在返回 undefined。 */
  lookup(s: string): Key | undefined {
    return this.s2i.get(s.toLowerCase());
  }

  /**
   * i 是否为有效 id。跨模块（Tag、Query）需要，故为 public（Go 中为包私有）。
   *
   * ⚠️ 比 Go 多了整数/范围校验：Go 的 Key 是 uint16，天然在 [0, 65535]；TS 的 `Key = number` 不再有
   * 此保证，故显式拒绝非整数、负数、NaN/Infinity，避免把 `-1`/`1.5` 等当成有效 key 写坏内部数组。
   */
  valid(i: Key): boolean {
    return Number.isInteger(i) && i > InvalidKey && i < this.pi.length;
  }

  /** 返回 i 的父 id；i 为根或非法时返回 InvalidKey。 */
  parent(i: Key): Key {
    if (!this.valid(i)) {
      return InvalidKey;
    }
    return this.pi[i];
  }

  /** p 是否为 i 的祖先或等于 i。 */
  isAncestor(p: Key, i: Key): boolean {
    if (!this.valid(p)) {
      return false;
    }
    while (this.valid(i)) {
      if (i === p) {
        return true;
      }
      i = this.pi[i];
    }
    return false;
  }

  /** 返回 i 的完整点分字符串；非法时返回 "_"。 */
  string(i: Key): string {
    if (!this.valid(i)) {
      return '_';
    }
    return this.i2s[i];
  }
}

/** 对应 Go 包函数 `tag.Build`，是 `DB.build` 的别名。 */
export function build(tags: Iterable<string>): DB {
  return DB.build(tags);
}
