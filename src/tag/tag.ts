// 移植自 tag/tag.go。
import { ArrayMap } from '../lib/array-map';
import { InvalidKey, type DB, type Key } from './db';
import { Expr, ExprOp, type Query } from './query';

/**
 * Tag 是单个实体持有的标签集合。维护两张引用计数表：
 *
 *   - explicit: tag -> 被显式授予的次数（精确集 hasTagExact，支持同一标签多个授予者，
 *     只有当每个授予者都撤销后标签才消失）。
 *   - closure:  tag -> 有多少个不同的显式标签其祖先链（或自身）覆盖了它（层级集 hasTag：
 *     持有 a.b.c 会让 hasTag(a.b) 与 hasTag(a) 为真）。
 *
 * 两张表都增量维护：addTag/removeTag 仅在显式标签 0<->1 跃迁时触碰一条祖先链（O(depth)）。
 *
 * 同一个 Tag 的所有操作必须使用同一个 DB（DB 在 build 后不可变）。
 */
export class Tag {
  private readonly explicit = new ArrayMap<Key, number>();
  private readonly closure = new ArrayMap<Key, number>();

  /** 授予 tag 一次。若已存在，只增加授予计数，闭包不变。 */
  addTag(d: DB, tag: Key): void {
    if (!d.valid(tag)) {
      return;
    }
    const explicit = this.explicit.get(tag);
    if (explicit !== undefined) {
      const [i, v] = explicit;
      this.explicit.setAt(i, v + 1);
      return;
    }
    this.explicit.put(tag, 1);
    // 0 -> 1 跃迁：把该 tag 的整条祖先链加入闭包。
    for (let a = tag; a !== InvalidKey; a = d.parent(a)) {
      const closure = this.closure.get(a);
      if (closure !== undefined) {
        const [i, v] = closure;
        this.closure.setAt(i, v + 1);
      } else {
        this.closure.put(a, 1);
      }
    }
  }

  /** 撤销 tag 的一次授予。只有最后一个授予者被移除后，标签（及其对闭包的贡献）才消失。 */
  removeTag(d: DB, tag: Key): void {
    const explicit = this.explicit.get(tag);
    if (explicit === undefined) {
      return;
    }
    const [i, v] = explicit;
    const nv = v - 1;
    this.explicit.setAt(i, nv);
    if (nv > 0) {
      return;
    }
    this.explicit.remove(i);
    // 1 -> 0 跃迁：把该 tag 的祖先链从闭包移除。
    for (let a = tag; a !== InvalidKey; a = d.parent(a)) {
      const closure = this.closure.get(a);
      if (closure !== undefined) {
        const [j, v] = closure;
        const c = v - 1;
        this.closure.setAt(j, c);
        if (c <= 0) {
          this.closure.remove(j);
        }
      }
    }
  }

  /** tag 是否层级存在：tag 自身或其任一后代被授予。{a.b.c}.hasTag(a) == true。 */
  hasTag(tag: Key): boolean {
    return this.closure.has(tag);
  }

  /** tag 是否被显式授予（忽略层级）。{a.b.c}.hasTagExact(a) == false。 */
  hasTagExact(tag: Key): boolean {
    return this.explicit.has(tag);
  }

  /** 对标签集求值一个已编译的 Query。 */
  match(q: Query): boolean {
    return this.eval(q.root);
  }

  private eval(e: Expr): boolean {
    switch (e.op) {
      case ExprOp.True:
        return true;
      case ExprOp.False:
        return false;
      case ExprOp.AllTags:
        return this.allMatch(e.tags, false);
      case ExprOp.AllTagsExact:
        return this.allMatch(e.tags, true);
      case ExprOp.AnyTags:
        return this.anyMatch(e.tags, false);
      case ExprOp.AnyTagsExact:
        return this.anyMatch(e.tags, true);
      case ExprOp.NoTags:
        return !this.anyMatch(e.tags, false);
      case ExprOp.NoTagsExact:
        return !this.anyMatch(e.tags, true);
      case ExprOp.And:
        for (const c of e.exprs) {
          if (!this.eval(c)) {
            return false;
          }
        }
        return true;
      case ExprOp.Or:
        for (const c of e.exprs) {
          if (this.eval(c)) {
            return true;
          }
        }
        return false;
      case ExprOp.Nor:
        for (const c of e.exprs) {
          if (this.eval(c)) {
            return false;
          }
        }
        return true;
    }
    // 每个已定义的 op 都在上面处理；走到这里是编程错误（如新增 op 未加 eval 分支）。
    throw new Error('tag: unhandled query op in eval');
  }

  private has(tag: Key, exact: boolean): boolean {
    return exact ? this.hasTagExact(tag) : this.hasTag(tag);
  }

  private allMatch(tags: readonly Key[], exact: boolean): boolean {
    for (const tag of tags) {
      if (!this.has(tag, exact)) {
        return false;
      }
    }
    return true;
  }

  private anyMatch(tags: readonly Key[], exact: boolean): boolean {
    for (const tag of tags) {
      if (this.has(tag, exact)) {
        return true;
      }
    }
    return false;
  }
}
