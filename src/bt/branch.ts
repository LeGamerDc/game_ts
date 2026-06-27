// 移植自 bt/branch.go。
import {
  TaskBase,
  TaskNew,
  TaskRunning,
  TaskSuccess,
  TaskFail,
  countModeCount,
  push,
  type Ctx,
  type EI,
  type EventTask,
  type Rand,
  type Stack,
  type TaskStatus,
} from './types';
import { checkGuard, Root } from './root';
import type { Node } from './node';

/** sequenceBranch 遍历执行子树，直到 require 次成功，否则遍历完都失败。 */
export class SequenceBranch<C extends Ctx, E extends EI> extends TaskBase<C, E> {
  private idx = 0;
  private count = 0;

  constructor(private readonly n: Node<C, E>) {
    super();
  }

  execute(c: C, stk: Stack<C, E>, from: TaskStatus): TaskStatus {
    if (from === TaskNew) {
      const s = checkGuard(this.n, c);
      if (s !== TaskSuccess) {
        return s;
      }
      push(stk, this.n.children[0].generate(c));
      return TaskNew;
    }
    this.idx++;
    if (countModeCount(this.n.countMode, from === TaskSuccess)) {
      this.count++;
    }
    if (this.n.require > 0 && this.count >= this.n.require) {
      return this.n.revise!(TaskSuccess);
    }
    if (this.idx >= this.n.children.length) {
      return this.n.revise!(TaskFail);
    }
    push(stk, this.n.children[this.idx].generate(c));
    return TaskNew;
  }
}

/** stochasticBranch 类似 sequenceBranch，但首次执行前打乱子节点顺序。 */
export class StochasticBranch<C extends Ctx, E extends EI> extends TaskBase<C, E> {
  private idx = 0;
  private count = 0;
  private order: number[] = [];

  constructor(private readonly n: Node<C, E>) {
    super();
  }

  execute(c: C, stk: Stack<C, E>, from: TaskStatus): TaskStatus {
    if (from === TaskNew) {
      const s = checkGuard(this.n, c);
      if (s !== TaskSuccess) {
        return s;
      }
      this.order = shuffleOrder(this.n.rand!, this.n.children.length);
      push(stk, this.n.children[this.order[0]].generate(c));
      return TaskNew;
    }
    this.idx++;
    if (countModeCount(this.n.countMode, from === TaskSuccess)) {
      this.count++;
    }
    if (this.n.require > 0 && this.count >= this.n.require) {
      return this.n.revise!(TaskSuccess);
    }
    if (this.idx >= this.n.children.length) {
      return this.n.revise!(TaskFail);
    }
    push(stk, this.n.children[this.order[this.idx]].generate(c));
    return TaskNew;
  }
}

/**
 * joinBranch（parallel）所有子树同时运行，直到满足 require 或全部完成。满足后仍 Running 的子树被 Cancel。
 * 它本地为每个子节点维护一个 Root，自身是一个重建栈的 leaf（实现 EventTask）。
 */
export class JoinBranch<C extends Ctx, E extends EI> extends TaskBase<C, E> implements EventTask<C, E> {
  private roots: Root<C, E>[] = [];
  private tasks: TaskStatus[] = [];
  private success = 0;
  private complete = 0;

  constructor(private readonly n: Node<C, E>) {
    super();
  }

  override onComplete(c: C, _cancel: boolean): void {
    for (let i = 0; i < this.roots.length; i++) {
      if (this.tasks[i] >= TaskRunning) {
        this.roots[i].cancel(c);
      }
    }
  }

  onEvent(c: C, e: E): TaskStatus {
    let consumed = false;
    for (let i = 0; i < this.roots.length; i++) {
      if (this.tasks[i] >= TaskRunning) {
        const st = this.roots[i].onEvent(c, e);
        if (st === TaskNew) {
          continue;
        }
        consumed = true;
        this.tasks[i] = st;
        if (st < TaskNew) {
          // 完成（成功/失败）
          this.complete++;
          if (st === TaskSuccess) {
            this.success++;
          }
        }
      }
    }
    if (!consumed) {
      return TaskNew;
    }
    return this.settle(this.runningNext());
  }

  execute(c: C, _stk: Stack<C, E>, from: TaskStatus): TaskStatus {
    if (from === TaskNew) {
      const s = checkGuard(this.n, c);
      if (s !== TaskSuccess) {
        return s;
      }
      const l = this.n.children.length;
      this.roots = [];
      this.tasks = [];
      for (let i = 0; i < l; i++) {
        const r = new Root<C, E>();
        r.setNode(this.n.children[i]);
        this.roots.push(r);
        this.tasks.push(TaskNew);
      }
    }
    for (let i = 0; i < this.roots.length; i++) {
      if (this.tasks[i] >= TaskNew) {
        // New 或 Running
        this.tasks[i] = this.roots[i].execute(c);
        if (this.tasks[i] < TaskNew) {
          // 完成
          this.complete++;
          if (this.tasks[i] === TaskSuccess) {
            this.success++;
          }
        }
      }
    }
    return this.settle(this.runningNext());
  }

  /** 仍在运行的子节点的最小唤醒提示，无则 TaskNew(0)。 */
  private runningNext(): TaskStatus {
    let next: TaskStatus = TaskNew;
    for (let i = 0; i < this.tasks.length; i++) {
      if (this.tasks[i] >= TaskRunning) {
        next = next === TaskNew ? this.tasks[i] : Math.min(next, this.tasks[i]);
      }
    }
    return next;
  }

  /** 根据 success/fail 计数裁决 parallel 的聚合状态。 */
  private settle(next: TaskStatus): TaskStatus {
    if (this.success >= this.n.require) {
      return TaskSuccess;
    }
    if (this.n.failRequire > 0 && this.complete - this.success >= this.n.failRequire) {
      return TaskFail;
    }
    const running = this.roots.length - this.complete;
    if (running === 0) {
      return TaskFail; // 全部完成但成功数不足
    }
    if (this.n.failFast && this.success + running < this.n.require) {
      return TaskFail; // 再也无法凑齐 require 个成功
    }
    return next;
  }
}

function shuffleOrder(rng: Rand, n: number): number[] {
  const o: number[] = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    o[i] = i;
  }
  rng.shuffle(n, (i, j) => {
    const t = o[i];
    o[i] = o[j];
    o[j] = t;
  });
  return o;
}

/**
 * reactiveBranch 每次 update 都从第一个子节点重新评估，使更高优先级子节点条件重新成立时可抢占运行中的
 * 较低优先级子节点。execute 做完整重扫；onEvent 在转发事件给活动子节点前重检更高优先级子节点。
 * 它为每个子节点维护一个 Root，自身是重建栈的 leaf（实现 EventTask）。
 */
export class ReactiveBranch<C extends Ctx, E extends EI>
  extends TaskBase<C, E>
  implements EventTask<C, E>
{
  private roots: Root<C, E>[] = [];
  private active = -1; // 当前运行子节点的下标，或 -1

  constructor(
    private readonly n: Node<C, E>,
    private readonly sequence: boolean, // true: ReactiveSequence；false: ReactiveSelector
  ) {
    super();
  }

  override onComplete(c: C, _cancel: boolean): void {
    for (let i = 0; i < this.roots.length; i++) {
      this.roots[i].cancel(c);
    }
  }

  execute(c: C, _stk: Stack<C, E>, from: TaskStatus): TaskStatus {
    if (from === TaskNew) {
      const s = checkGuard(this.n, c);
      if (s !== TaskSuccess) {
        return s;
      }
      const l = this.n.children.length;
      this.roots = [];
      for (let i = 0; i < l; i++) {
        const r = new Root<C, E>();
        r.setNode(this.n.children[i]);
        this.roots.push(r);
      }
      this.active = -1;
    }
    // 每次 update 都从第一个子节点重扫。
    return this.sweep(c, 0);
  }

  /** 从下标 i 起依次 tick 子节点，直到某个变为 Running 或分支裁决。 */
  private sweep(c: C, i: number): TaskStatus {
    const n = this.roots.length;
    for (; i < n; i++) {
      const r = this.classify(c, i, this.roots[i].execute(c));
      if (r !== TaskNew) {
        return r;
      }
    }
    this.active = -1;
    if (this.sequence) {
      return TaskSuccess; // 所有子节点成功
    }
    return TaskFail; // selector：所有子节点失败
  }

  /** 按 reactive 策略解释子节点 i 的结果 st。返回 TaskNew 表示"前进到下一个子节点"。 */
  private classify(c: C, i: number, st: TaskStatus): TaskStatus {
    if (st >= TaskRunning) {
      this.haltFrom(c, i + 1);
      this.active = i;
      return st;
    }
    if (this.sequence) {
      if (st === TaskSuccess) {
        return TaskNew; // 前进到下一个
      }
      this.haltFrom(c, i + 1);
      this.active = -1;
      return TaskFail;
    }
    // selector
    if (st === TaskSuccess) {
      this.haltFrom(c, i + 1);
      this.active = -1;
      return TaskSuccess;
    }
    return TaskNew; // 失败：前进到下一个
  }

  /** Cancel 区间 [i, len) 内仍持有活动栈的 Root。 */
  private haltFrom(c: C, i: number): void {
    for (; i < this.roots.length; i++) {
      this.roots[i].cancel(c);
    }
  }

  onEvent(c: C, e: E): TaskStatus {
    if (this.active < 0) {
      return TaskNew;
    }
    const active = this.active;
    // Phase 1：更高优先级的休眠子节点可能因事件改变世界而抢占（selector）或中止分支（sequence）。
    for (let i = 0; i < active; i++) {
      const r = this.classify(c, i, this.roots[i].execute(c));
      if (r !== TaskNew) {
        return r;
      }
    }
    // Phase 2：无抢占——活动子节点消费事件。
    const st = this.roots[active].onEvent(c, e);
    if (st === TaskNew) {
      return TaskNew; // 未处理
    }
    if (st >= TaskRunning) {
      return st; // 仍 Running，active 不变
    }
    // 活动子节点通过事件完成：从它之后继续（用已完成的结果 classify，再 sweep 剩余）。
    const r = this.classify(c, active, st);
    if (r !== TaskNew) {
      return r;
    }
    return this.sweep(c, active + 1);
  }
}
