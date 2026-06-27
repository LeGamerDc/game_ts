// 移植自 tag/query.go。
import type { DB } from './db';
import type { Key } from './db';

/** Expr 节点的操作符。枚举顺序须与 Go iota 一致。 */
export enum ExprOp {
  // 常量。False 是零值（故意）：未初始化的 Expr（零值 Query）匹配空集，失败安全。
  False = 0,
  True,

  // 叶子操作符（作用于一组标签）。
  AllTags, // 实体拥有全部标签（层级）
  AnyTags, // 实体至少拥有其一（层级）
  NoTags, // 实体一个都不拥有（层级）
  AllTagsExact, // ……精确匹配（忽略层级）
  AnyTagsExact,
  NoTagsExact,

  // 复合操作符（作用于一组子表达式）。
  And, // 全部子表达式匹配
  Or, // 任一子表达式匹配
  Nor, // 没有子表达式匹配
}

/**
 * Expr 是标签查询表达式树的节点。叶子节点带标签集，复合节点带子表达式。
 * 用构造器（allTags/noTags/and/or/...）搭建，再用 newQueryExpr 编译。
 */
export class Expr {
  // 构造后不可变（对应 Go 未导出字段）：字段与数组均 readonly，规范化只生成新 Expr、不改旧的。
  constructor(
    readonly op: ExprOp,
    readonly tags: readonly Key[] = [],
    readonly exprs: readonly Expr[] = [],
  ) {}
}

// 叶子构造器（层级）。
export function allTags(...tags: Key[]): Expr {
  return new Expr(ExprOp.AllTags, tags);
}
export function anyTags(...tags: Key[]): Expr {
  return new Expr(ExprOp.AnyTags, tags);
}
export function noTags(...tags: Key[]): Expr {
  return new Expr(ExprOp.NoTags, tags);
}

// 叶子构造器（精确）。
export function allTagsExact(...tags: Key[]): Expr {
  return new Expr(ExprOp.AllTagsExact, tags);
}
export function anyTagsExact(...tags: Key[]): Expr {
  return new Expr(ExprOp.AnyTagsExact, tags);
}
export function noTagsExact(...tags: Key[]): Expr {
  return new Expr(ExprOp.NoTagsExact, tags);
}

// 复合构造器。
export function and(...exprs: Expr[]): Expr {
  return new Expr(ExprOp.And, [], exprs);
}
export function or(...exprs: Expr[]): Expr {
  return new Expr(ExprOp.Or, [], exprs);
}
export function nor(...exprs: Expr[]): Expr {
  return new Expr(ExprOp.Nor, [], exprs);
}

/**
 * Query 是编译并规范化后的标签查询，可反复匹配。用 newQuery / newQueryExpr 构建；
 * 零值（root 为 False）匹配空集。
 */
export class Query {
  // 默认 root 为 False，使 `new Query()` 等价于 Go 的零值 Query（匹配空集）。
  constructor(readonly root: Expr = new Expr(ExprOp.False)) {}
}

/**
 * 把任意表达式树编译为 Query。
 *
 * 规范化只做廉价、永远有效的重写：
 *   - 每个叶子去重 + 层级折叠（All 取最具体，Any/None 取最宽泛）——Exact 叶子跳过，
 *     因为祖先/后代彼此独立；
 *   - 对空叶子、以及 And/Or/Nor 在常量子节点上的常量折叠。
 *
 * 它**不**跨兄弟节点证明查询不可满足。不可满足的查询不是错误：它只是永不匹配。
 * 唯一的错误是结构性的（DB 为空）。
 */
export function newQueryExpr(d: DB, root: Expr): Query {
  if (d == null) {
    throw new Error('tag: nil DB');
  }
  return new Query(normalizeExpr(d, root));
}

/**
 * "必需 / 禁止 / 任一" 这种常见形状的便捷封装，等价于
 * `and(allTags(all), noTags(none), anyTags(some))`，空子句省略。
 * 空的 all/none/some 子句不参与；全空的查询匹配一切。
 */
export function newQuery(
  d: DB,
  all?: readonly Key[] | null,
  none?: readonly Key[] | null,
  some?: readonly Key[] | null,
): Query {
  // 仿 Go 的 nil slice：缺省/null/空 子句一律省略（不参与）。
  const children: Expr[] = [];
  if (all && all.length > 0) {
    children.push(allTags(...all));
  }
  if (none && none.length > 0) {
    children.push(noTags(...none));
  }
  if (some && some.length > 0) {
    children.push(anyTags(...some));
  }
  return newQueryExpr(d, and(...children));
}

// ── 规范化 ──────────────────────────────────────────────────────────────────

function normalizeExpr(d: DB, e: Expr): Expr {
  switch (e.op) {
    case ExprOp.AllTags:
    case ExprOp.AnyTags:
    case ExprOp.NoTags: {
      let tags = dedupKeys(e.tags.slice());
      tags = collapse(d, e.op, tags);
      return foldLeaf(e.op, tags);
    }
    case ExprOp.AllTagsExact:
    case ExprOp.AnyTagsExact:
    case ExprOp.NoTagsExact: {
      // Exact 叶子只去重：精确匹配下祖先与后代互不蕴含。
      const tags = dedupKeys(e.tags.slice());
      return foldLeaf(e.op, tags);
    }
    case ExprOp.And:
    case ExprOp.Or:
    case ExprOp.Nor: {
      const kids: Expr[] = [];
      for (const child of e.exprs) {
        kids.push(normalizeExpr(d, child));
      }
      return foldCompound(e.op, kids);
    }
    default: // True, False
      return e;
  }
}

/** 去除叶子集合中层级冗余的标签。 */
function collapse(d: DB, op: ExprOp, tags: Key[]): Key[] {
  switch (op) {
    case ExprOp.AllTags:
      return keepMostSpecific(d, tags);
    case ExprOp.AnyTags:
    case ExprOp.NoTags:
      return keepBroadest(d, tags);
  }
  return tags;
}

/** 把空叶子折叠为相应常量。 */
function foldLeaf(op: ExprOp, tags: Key[]): Expr {
  if (tags.length === 0) {
    switch (op) {
      case ExprOp.AllTags:
      case ExprOp.AllTagsExact:
      case ExprOp.NoTags:
      case ExprOp.NoTagsExact:
        // "拥有空集的全部" 和 "不拥有空集的任一" 都空真。
        return new Expr(ExprOp.True);
      case ExprOp.AnyTags:
      case ExprOp.AnyTagsExact:
        // "拥有空集的任一" 为假。
        return new Expr(ExprOp.False);
    }
  }
  return new Expr(op, tags);
}

/** 子节点规范化后应用布尔恒等式。 */
function foldCompound(op: ExprOp, kids: Expr[]): Expr {
  switch (op) {
    case ExprOp.And: {
      const out: Expr[] = [];
      for (const k of kids) {
        if (k.op === ExprOp.False) {
          return new Expr(ExprOp.False);
        } else if (k.op === ExprOp.True) {
          // 丢弃
        } else {
          out.push(k);
        }
      }
      switch (out.length) {
        case 0:
          return new Expr(ExprOp.True);
        case 1:
          return out[0];
        default:
          return new Expr(ExprOp.And, [], out);
      }
    }
    case ExprOp.Or: {
      const out: Expr[] = [];
      for (const k of kids) {
        if (k.op === ExprOp.True) {
          return new Expr(ExprOp.True);
        } else if (k.op === ExprOp.False) {
          // 丢弃
        } else {
          out.push(k);
        }
      }
      switch (out.length) {
        case 0:
          return new Expr(ExprOp.False);
        case 1:
          return out[0];
        default:
          return new Expr(ExprOp.Or, [], out);
      }
    }
    case ExprOp.Nor: {
      const out: Expr[] = [];
      for (const k of kids) {
        if (k.op === ExprOp.True) {
          // Nor 仅当每个子节点为假时才真。
          return new Expr(ExprOp.False);
        } else if (k.op === ExprOp.False) {
          // 丢弃
        } else {
          out.push(k);
        }
      }
      if (out.length === 0) {
        return new Expr(ExprOp.True);
      }
      // 单子节点的 Nor 即 "not child"，无法进一步折叠。
      return new Expr(ExprOp.Nor, [], out);
    }
  }
  return new Expr(op, [], kids);
}

// ── helpers ─────────────────────────────────────────────────────────────────

/** 排序后去除重复（就地排序传入数组）。 */
function dedupKeys(tags: Key[]): Key[] {
  tags.sort((a, b) => a - b);
  const out: Key[] = [];
  for (const t of tags) {
    if (out.length === 0 || out[out.length - 1] !== t) {
      out.push(t);
    }
  }
  return out;
}

/**
 * 当集合中另有更具体的 y（x 是 y 的祖先）时移除 x：要求 y 已经通过祖先闭包蕴含 x。
 */
function keepMostSpecific(d: DB, tags: Key[]): Key[] {
  let j = 0;
  for (let i = 0; i < tags.length; i++) {
    const x = tags[i];
    let redundant = false;
    for (let k = 0; k < tags.length; k++) {
      if (i !== k && d.isAncestor(x, tags[k])) {
        redundant = true;
        break;
      }
    }
    if (!redundant) {
      tags[j] = x;
      j++;
    }
  }
  return tags.slice(0, j);
}

/**
 * 当集合中另有更宽泛的 y（y 是 x 的祖先）时移除 x。用于 none（祖先禁令包含后代禁令）
 * 和 some（祖先匹配更易满足）。
 */
function keepBroadest(d: DB, tags: Key[]): Key[] {
  let j = 0;
  for (let i = 0; i < tags.length; i++) {
    const x = tags[i];
    let redundant = false;
    for (let k = 0; k < tags.length; k++) {
      if (i !== k && d.isAncestor(tags[k], x)) {
        redundant = true;
        break;
      }
    }
    if (!redundant) {
      tags[j] = x;
      j++;
    }
  }
  return tags.slice(0, j);
}
