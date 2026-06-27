// 移植自 bt/node.go + bt/stk.go 的公共类型与栈原语。见 docs/decision.md §2、§12。

/** 事件抽象。对应 Go EI。 */
export interface EI {
  kind(): number;
}

/** 行为树上下文。对应 Go Ctx，只要求提供当前时间。 */
export interface Ctx {
  now(): number;
}

/**
 * Rand 是随机分支使用的随机源，注入以保证可复现（replay/lockstep）。对应 Go Rand。
 * 注意：若一棵 Node 树被多个 owner 并发 tick，需自备并发安全的 Rand 或每 owner 独立树。
 */
export interface Rand {
  shuffle(n: number, swap: (i: number, j: number) => void): void;
}

/**
 * TaskStatus 紧凑编码（节点执行与事件派发共用）：
 *   - >0：运行中，值是下次 update 前的相对延迟提示。
 *   - 0：内部"刚 push 了子节点"标记，或"事件未处理"。
 *   - -1：成功。
 *   - <=-2：失败。
 * 见 decision.md §2：本质是 number。
 */
export type TaskStatus = number;
export const TaskRunning: TaskStatus = 1;
export const TaskNew: TaskStatus = 0;
export const TaskSuccess: TaskStatus = -1;
export const TaskFail: TaskStatus = -2;

export enum NodeType {
  Invalid = 0,
  Revise,
  Repeat,
  PostGuard,
  AlwaysGuard,
  Guard,
  Task,
  SequenceBranch,
  StochasticBranch,
  JoinBranch,
  // Reactive 复合节点每次 update 都从第一个子节点重新评估，使更高优先级子节点的条件重新成立时可抢占
  // 正在运行的较低优先级子节点。
  ReactiveSelector,
  ReactiveSequence,
}

export enum CountMode {
  None = 0,
  Success = 1,
  Fail = 2,
  All = 3, // Success | Fail
}

export function countModeCount(c: CountMode, success: boolean): boolean {
  switch (c) {
    case CountMode.Success:
      return success;
    case CountMode.Fail:
      return !success;
    case CountMode.All:
      return true;
    default:
      return false;
  }
}

export function countModeRequire(c: CountMode, complete: number, success: number): number {
  switch (c) {
    case CountMode.Success:
      return success;
    case CountMode.Fail:
      return complete - success;
    case CountMode.All:
      return complete;
    default:
      return 0;
  }
}

/**
 * TaskI 是行为树执行栈中节点的接口（侵入式链表：每个节点持有 parent 引用）。
 *
 * execute：from 标记 Task 在模拟栈中的弹出时机。首次运行 from=TaskNew；子节点结束再次弹出时
 * from=TaskSuccess/TaskFail；叶节点（含重建栈的节点）处于 Running 被反复执行时 from=TaskRunning。
 */
export interface TaskI<C extends Ctx, E extends EI> {
  execute(c: C, stk: Stack<C, E>, from: TaskStatus): TaskStatus;
  parent(): TaskI<C, E> | null;
  setParent(p: TaskI<C, E> | null): void;
  onComplete(c: C, cancel: boolean): void;
}

/**
 * EventTask：只有叶子节点（含重建栈的节点）且可能处于 Running 时才需实现 onEvent，用于实时响应事件。
 * 返回 TaskSuccess/TaskFail 表示处理后完成；TaskNew 表示无法处理；正数表示仍 Running 且预估 s 后再 update。
 */
export interface EventTask<C extends Ctx, E extends EI> {
  onEvent(c: C, e: E): TaskStatus;
}

/** 用户接入叶节点需实现的接口。对应 Go LeafTaskI。 */
export interface LeafTaskI<C extends Ctx, E extends EI> {
  // 必须返回 Running(>0) / TaskSuccess / TaskFail 之一，不允许返回 TaskNew(0)。
  execute(c: C): TaskStatus;
  // 任务执行完毕调用，cancel 标记是被取消还是正常结束。
  onComplete(c: C, cancel: boolean): void;
  // 事件驱动接口。返回 TaskNew 表示无法处理；s>0 表示仍 Running 且预估 s 后再 update。
  onEvent(c: C, e: E): TaskStatus;
}

/** 创建叶节点的函数；返回 undefined 则该节点立即失败。 */
export type TaskCreator<C extends Ctx, E extends EI> = (c: C) => LeafTaskI<C, E> | undefined;

/** 节点前置检查，返回 false 则节点直接失败。 */
export type Guard<C extends Ctx> = (c: C) => boolean;

/** Revise 函数：根据子树结果修改最终结果。 */
export type ReviseFn = (s: TaskStatus) => TaskStatus;

// ── 执行栈原语（对应 Go stk.go 的 *TaskI 与 push/top/pop）──────────────────────

/**
 * Stack 是"栈顶可变 cell"：等价于 Go 的 `*TaskI`。每个 TaskI 通过 parent() 链接成栈，Stack.top 持栈顶。
 */
export class Stack<C extends Ctx, E extends EI> {
  top: TaskI<C, E> | null = null;
}

export function push<C extends Ctx, E extends EI>(s: Stack<C, E>, t: TaskI<C, E>): void {
  t.setParent(s.top);
  s.top = t;
}

export function top<C extends Ctx, E extends EI>(s: Stack<C, E>): TaskI<C, E> | null {
  return s.top;
}

export function pop<C extends Ctx, E extends EI>(s: Stack<C, E>): TaskI<C, E> {
  const v = s.top as TaskI<C, E>;
  s.top = v.parent();
  v.setParent(null);
  return v;
}

/**
 * TaskBase 提供所有 task 共用的 parent 链样板（对应 Go 各 struct 重复的 parent 字段 + Parent/SetParent）。
 * 默认 onComplete 为 no-op，需要清理的子类覆盖它。
 */
export abstract class TaskBase<C extends Ctx, E extends EI> implements TaskI<C, E> {
  protected parentTask: TaskI<C, E> | null = null;

  parent(): TaskI<C, E> | null {
    return this.parentTask;
  }

  setParent(p: TaskI<C, E> | null): void {
    this.parentTask = p;
  }

  onComplete(_c: C, _cancel: boolean): void {}

  abstract execute(c: C, stk: Stack<C, E>, from: TaskStatus): TaskStatus;
}

// ── 小工具（对应 Go 的 _assert / _invert / _success / _fail / _direct）────────────

export function assert(x: boolean): asserts x {
  if (!x) {
    throw new Error('assertion');
  }
}

export function invert(x: TaskStatus): TaskStatus {
  return x === TaskSuccess ? TaskFail : TaskSuccess;
}

export function success(_x: TaskStatus): TaskStatus {
  return TaskSuccess;
}

export function fail(_x: TaskStatus): TaskStatus {
  return TaskFail;
}

export function direct(x: TaskStatus): TaskStatus {
  return x;
}
