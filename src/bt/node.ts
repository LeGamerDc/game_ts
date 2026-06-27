// 移植自 bt/node.go。
import {
  NodeType,
  CountMode,
  assert,
  invert,
  success,
  fail,
  direct,
  type Ctx,
  type EI,
  type Guard,
  type Rand,
  type ReviseFn,
  type TaskCreator,
  type TaskI,
} from './types';
import { Revise, Repeat, PostGuard, AlwaysGuard, GuardTask, Task } from './decorator';
import { SequenceBranch, StochasticBranch, JoinBranch, ReactiveBranch } from './branch';

const errWrongChildCount = new Error('wrong child count');
function badParam(s: string): Error {
  return new Error(`bad param: ${s}`);
}

/** Node 的初始化字段（对应 Go struct 字面量）。 */
interface NodeInit<C extends Ctx, E extends EI> {
  type: NodeType;
  children?: Node<C, E>[];
  maxLoop?: number;
  require?: number;
  countMode?: CountMode;
  failRequire?: number;
  failFast?: boolean;
  guard?: Guard<C>;
  task?: TaskCreator<C, E>;
  revise?: ReviseFn;
  rand?: Rand;
}

export class Node<C extends Ctx, E extends EI> {
  type: NodeType;
  children: Node<C, E>[];
  maxLoop: number;
  require: number; // sequence/selector/repeat 阈值；parallel 成功阈值
  countMode: CountMode;

  // 仅 parallel (JoinBranch) 用：
  failRequire: number; // 使 parallel 失败的失败子节点数
  failFast: boolean; // 一旦无法凑齐 require 个成功就立即失败

  guard?: Guard<C>;
  task?: TaskCreator<C, E>;
  revise?: ReviseFn;
  rand?: Rand; // 仅随机分支用

  constructor(init: NodeInit<C, E>) {
    this.type = init.type;
    this.children = init.children ?? [];
    this.maxLoop = init.maxLoop ?? 0;
    this.require = init.require ?? 0;
    this.countMode = init.countMode ?? CountMode.None;
    this.failRequire = init.failRequire ?? 0;
    this.failFast = init.failFast ?? false;
    this.guard = init.guard;
    this.task = init.task;
    this.revise = init.revise;
    this.rand = init.rand;
  }

  /**
   * 用户自设参数时调用 check 检查当前节点参数是否合理。只检查当前节点，不递归子树。
   * 返回 Error（非法）或 null（合法）——对应 Go 的 error 返回（见 decision.md §8：校验返回值而非抛异常）。
   */
  check(): Error | null {
    switch (this.type) {
      case NodeType.Revise:
        if (this.children.length !== 1) {
          return errWrongChildCount;
        }
        if (this.revise === undefined) {
          return badParam('revise');
        }
        break;
      case NodeType.Repeat:
        if (this.children.length !== 1) {
          return errWrongChildCount;
        }
        if (this.require <= 0) {
          return badParam('require');
        }
        if (this.maxLoop <= 0) {
          return badParam('maxLoop');
        }
        if (this.require > this.maxLoop) {
          return badParam('require');
        }
        break;
      case NodeType.PostGuard:
      case NodeType.AlwaysGuard:
        if (this.children.length !== 1) {
          return errWrongChildCount;
        }
        break;
      case NodeType.Guard:
      case NodeType.Task:
        if (this.children.length !== 0) {
          return errWrongChildCount;
        }
        break;
      case NodeType.SequenceBranch:
      case NodeType.StochasticBranch:
        if (this.children.length === 0) {
          return errWrongChildCount;
        }
        if (this.revise === undefined) {
          return badParam('revise');
        }
        if (this.type === NodeType.StochasticBranch && this.rand === undefined) {
          return badParam('rand');
        }
        break;
      case NodeType.ReactiveSelector:
      case NodeType.ReactiveSequence:
        if (this.children.length === 0) {
          return errWrongChildCount;
        }
        break;
      case NodeType.JoinBranch: {
        if (this.children.length === 0) {
          return errWrongChildCount;
        }
        const l = this.children.length;
        if (this.require <= 0 || this.require > l) {
          return badParam('successRequire');
        }
        if (this.failRequire < 0 || this.failRequire > l) {
          // 0 = disabled
          return badParam('failRequire');
        }
        break;
      }
      default:
        return new Error('unknown node type');
    }
    return null;
  }

  // c 未使用（与 Go Generate 一致，保留参数以维持调用形状）。
  generate(_c: C): TaskI<C, E> {
    switch (this.type) {
      case NodeType.Revise:
        return new Revise<C, E>(this);
      case NodeType.Repeat:
        return new Repeat<C, E>(this);
      case NodeType.PostGuard:
        return new PostGuard<C, E>(this);
      case NodeType.AlwaysGuard:
        return new AlwaysGuard<C, E>(this);
      case NodeType.Guard:
        return new GuardTask<C, E>(this);
      case NodeType.Task:
        return new Task<C, E>(this);
      case NodeType.SequenceBranch:
        return new SequenceBranch<C, E>(this);
      case NodeType.StochasticBranch:
        return new StochasticBranch<C, E>(this);
      case NodeType.JoinBranch:
        return new JoinBranch<C, E>(this);
      case NodeType.ReactiveSelector:
        return new ReactiveBranch<C, E>(this, false);
      case NodeType.ReactiveSequence:
        return new ReactiveBranch<C, E>(this, true);
      default:
        throw new Error('unreachable');
    }
  }
}

// ── 构造器（对应 Go New*）──────────────────────────────────────────────────────
// 约定：guard 作为首参（Go 也是），无 guard 传 undefined。

/** 运行子树并把结果改写为成功。 */
export function newSuccess<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  ch: Node<C, E>,
): Node<C, E> {
  assert(ch !== null && ch !== undefined);
  return new Node<C, E>({ type: NodeType.Revise, children: [ch], guard: g, revise: success });
}

/** 运行子树并把结果改写为失败。 */
export function newFail<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  ch: Node<C, E>,
): Node<C, E> {
  assert(ch !== null && ch !== undefined);
  return new Node<C, E>({ type: NodeType.Revise, children: [ch], guard: g, revise: fail });
}

/** 运行子树并取反结果。 */
export function newInverter<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  ch: Node<C, E>,
): Node<C, E> {
  assert(ch !== null && ch !== undefined);
  return new Node<C, E>({ type: NodeType.Revise, children: [ch], guard: g, revise: invert });
}

/** 持续运行子树直到完成 require 次成功；maxLoop 后仍未完成则返回失败。 */
export function newRepeatUntilNSuccess<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  require: number,
  maxLoop: number,
  ch: Node<C, E>,
): Node<C, E> {
  assert(ch !== null && ch !== undefined);
  assert(require > 0);
  assert(maxLoop > 0);
  assert(require <= maxLoop);
  return new Node<C, E>({
    type: NodeType.Repeat,
    children: [ch],
    maxLoop,
    require,
    countMode: CountMode.Success,
    guard: g,
  });
}

/** 运行子树后再 check guard，并用 guard 的返回值充当结果。 */
export function newPostGuard<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  ch: Node<C, E>,
): Node<C, E> {
  assert(ch !== null && ch !== undefined);
  return new Node<C, E>({ type: NodeType.PostGuard, children: [ch], guard: g });
}

/** 每次 update 都检查 guard，检测失败则 Cancel 子树后返回。 */
export function newAlwaysGuard<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  ch: Node<C, E>,
): Node<C, E> {
  assert(ch !== null && ch !== undefined);
  return new Node<C, E>({ type: NodeType.AlwaysGuard, children: [ch], guard: g });
}

/** 运行用户指定逻辑的 guard。 */
export function newGuard<C extends Ctx, E extends EI>(g: Guard<C> | undefined): Node<C, E> {
  return new Node<C, E>({ type: NodeType.Guard, guard: g });
}

/** 运行用户指定逻辑的 leaf task。 */
export function newTask<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  task: TaskCreator<C, E>,
): Node<C, E> {
  assert(task !== null && task !== undefined);
  return new Node<C, E>({ type: NodeType.Task, guard: g, task });
}

/** 顺序/随机分支节点的公共构造逻辑。 */
function newBranch<C extends Ctx, E extends EI>(
  t: NodeType,
  g: Guard<C> | undefined,
  require: number,
  mode: CountMode,
  revise: ReviseFn,
  rng: Rand | undefined,
  ch: Node<C, E>[],
): Node<C, E> {
  assert(ch.length > 0);
  for (const c of ch) {
    assert(c !== null && c !== undefined);
  }
  return new Node<C, E>({
    type: t,
    children: ch,
    require,
    countMode: mode,
    guard: g,
    revise,
    rand: rng,
  });
}

/** 顺序遍历子树，发现一个成功就提前成功，全部失败算失败。 */
export function newSelector<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  ...ch: Node<C, E>[]
): Node<C, E> {
  return newBranch(NodeType.SequenceBranch, g, 1, CountMode.Success, direct, undefined, ch);
}

/** 顺序遍历子树，累计 n 个成功就提前成功，遍历完仍不足则失败。 */
export function newSelectorN<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  n: number,
  ...ch: Node<C, E>[]
): Node<C, E> {
  assert(n > 0 && n <= ch.length);
  return newBranch(NodeType.SequenceBranch, g, n, CountMode.Success, direct, undefined, ch);
}

/** 顺序遍历子树，全部成功算成功，发现失败提前退出并失败。 */
export function newSequence<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  ...ch: Node<C, E>[]
): Node<C, E> {
  return newBranch(NodeType.SequenceBranch, g, 1, CountMode.Fail, invert, undefined, ch);
}

/** 与 newSelector 相同，但首次访问前用注入的 rng 打乱子节点顺序。 */
export function newStochasticSelector<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  rng: Rand,
  ...ch: Node<C, E>[]
): Node<C, E> {
  assert(rng !== null && rng !== undefined);
  return newBranch(NodeType.StochasticBranch, g, 1, CountMode.Success, direct, rng, ch);
}

/** 与 newSelectorN 相同，但首次访问前用注入的 rng 打乱子节点顺序。 */
export function newStochasticSelectorN<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  n: number,
  rng: Rand,
  ...ch: Node<C, E>[]
): Node<C, E> {
  assert(rng !== null && rng !== undefined);
  assert(n > 0 && n <= ch.length);
  return newBranch(NodeType.StochasticBranch, g, n, CountMode.Success, direct, rng, ch);
}

/** 与 newSequence 相同，但首次访问前用注入的 rng 打乱子节点顺序。 */
export function newStochasticSequence<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  rng: Rand,
  ...ch: Node<C, E>[]
): Node<C, E> {
  assert(rng !== null && rng !== undefined);
  return newBranch(NodeType.StochasticBranch, g, 1, CountMode.Fail, invert, rng, ch);
}

/** 反应式选择器：子节点是一组按优先级排列的互斥备选，每次 update 从第一个重新评估，高优先级可抢占。 */
export function newReactiveSelector<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  ...ch: Node<C, E>[]
): Node<C, E> {
  assert(ch.length > 0);
  for (const c of ch) {
    assert(c !== null && c !== undefined);
  }
  return new Node<C, E>({ type: NodeType.ReactiveSelector, children: ch, guard: g });
}

/** 反应式序列器：一串"前置条件 + 动作"，每次 update 从第一个重新评估，前置失效立即中止。 */
export function newReactiveSequence<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  ...ch: Node<C, E>[]
): Node<C, E> {
  assert(ch.length > 0);
  for (const c of ch) {
    assert(c !== null && c !== undefined);
  }
  return new Node<C, E>({ type: NodeType.ReactiveSequence, children: ch, guard: g });
}

/**
 * 同时运行所有子树：成功数达 successRequire 立即成功并 Cancel 其余；failRequire>0 且失败数达标则立即失败；
 * failFast=true 时一旦无法凑齐 successRequire 个成功立即失败；全部完成仍不足则失败。
 */
export function newParallel<C extends Ctx, E extends EI>(
  g: Guard<C> | undefined,
  successRequire: number,
  failRequire: number,
  failFast: boolean,
  ...ch: Node<C, E>[]
): Node<C, E> {
  assert(ch.length > 0);
  assert(successRequire > 0 && successRequire <= ch.length);
  assert(failRequire >= 0 && failRequire <= ch.length);
  for (const c of ch) {
    assert(c !== null && c !== undefined);
  }
  return new Node<C, E>({
    type: NodeType.JoinBranch,
    children: ch,
    require: successRequire,
    failRequire,
    failFast,
    guard: g,
  });
}
