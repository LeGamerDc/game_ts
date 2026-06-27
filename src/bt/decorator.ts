// 移植自 bt/decorator.go。decorator 下的所有 task 最多只有一颗子树。
import {
  TaskBase,
  TaskNew,
  TaskSuccess,
  TaskFail,
  countModeCount,
  push,
  type Ctx,
  type EI,
  type EventTask,
  type LeafTaskI,
  type Stack,
  type TaskStatus,
} from './types';
import { checkGuard, Root } from './root';
import type { Node } from './node';

/** revise 等待子节点执行完毕后，根据 revise 函数修改执行结果。 */
export class Revise<C extends Ctx, E extends EI> extends TaskBase<C, E> {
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
    return this.n.revise!(from);
  }
}

/** repeat 重复执行子节点最多 maxLoop 次，直到满足 require 次成功。 */
export class Repeat<C extends Ctx, E extends EI> extends TaskBase<C, E> {
  private curLoop = 0;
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
    this.curLoop++;
    if (countModeCount(this.n.countMode, from === TaskSuccess)) {
      this.count++;
    }
    if (this.n.require > 0 && this.count >= this.n.require) {
      return TaskSuccess;
    }
    if (this.n.maxLoop > 0 && this.curLoop >= this.n.maxLoop) {
      return TaskFail;
    }
    push(stk, this.n.children[0].generate(c));
    return TaskNew;
  }
}

/** postGuard 在子树完成后才 checkGuard，并用其结果替代子树结果。 */
export class PostGuard<C extends Ctx, E extends EI> extends TaskBase<C, E> {
  constructor(private readonly n: Node<C, E>) {
    super();
  }

  execute(c: C, stk: Stack<C, E>, from: TaskStatus): TaskStatus {
    if (from === TaskNew) {
      push(stk, this.n.children[0].generate(c));
      return TaskNew;
    }
    if (checkGuard(this.n, c) !== TaskSuccess) {
      return TaskFail;
    }
    return TaskSuccess;
  }
}

/**
 * alwaysGuard 每次 update 都检查 guard。它本地重建栈，因此自身是一个 leaf task（实现 EventTask）。
 */
export class AlwaysGuard<C extends Ctx, E extends EI>
  extends TaskBase<C, E>
  implements EventTask<C, E>
{
  private readonly r = new Root<C, E>();

  constructor(private readonly n: Node<C, E>) {
    super();
  }

  override onComplete(c: C, _cancel: boolean): void {
    this.r.cancel(c);
  }

  execute(c: C, _stk: Stack<C, E>, from: TaskStatus): TaskStatus {
    const s = checkGuard(this.n, c);
    if (s !== TaskSuccess) {
      return s;
    }
    if (from === TaskNew) {
      this.r.setNode(this.n.children[0]);
    }
    return this.r.execute(c);
  }

  onEvent(c: C, e: E): TaskStatus {
    // 与 execute 路径一致，每个事件都重新检查 guard。
    const s = checkGuard(this.n, c);
    if (s !== TaskSuccess) {
      return s;
    }
    return this.r.onEvent(c, e);
  }
}

/** guard 是一种 leaf task，单纯执行一次 checkGuard 并返回。 */
export class GuardTask<C extends Ctx, E extends EI> extends TaskBase<C, E> {
  constructor(private readonly n: Node<C, E>) {
    super();
  }

  execute(c: C, _stk: Stack<C, E>, _from: TaskStatus): TaskStatus {
    return checkGuard(this.n, c);
  }
}

/** task 是一种 leaf task，用户传入 TaskCreator 决定其逻辑（实现 EventTask）。 */
export class Task<C extends Ctx, E extends EI> extends TaskBase<C, E> implements EventTask<C, E> {
  private tt: LeafTaskI<C, E> | null = null;

  constructor(private readonly n: Node<C, E>) {
    super();
  }

  override onComplete(c: C, cancel: boolean): void {
    if (this.tt !== null) {
      this.tt.onComplete(c, cancel);
    }
  }

  onEvent(c: C, e: E): TaskStatus {
    return this.tt!.onEvent(c, e);
  }

  execute(c: C, _stk: Stack<C, E>, from: TaskStatus): TaskStatus {
    if (from === TaskNew) {
      const s = checkGuard(this.n, c);
      if (s !== TaskSuccess) {
        return s;
      }
      // creator 成功时必须返回非 null 叶节点；null/undefined 视为创建失败（否则下面 execute 会 npe）。
      // 用 `== null` 同时拦截 null 与 undefined，增强无类型 JS 调用方的边界稳健性。
      const tt = this.n.task!(c);
      if (tt == null) {
        return TaskFail;
      }
      this.tt = tt;
    }
    // 叶节点必须报告 Running(>0)/Success/Fail，绝不能是 TaskNew(0)：引擎会把 TaskNew 读作"push 了子节点"
    // 而无限重入。把非法返回转成失败，使行为不端的叶子只失败自己的子树而不挂起 tick。
    const st = this.tt!.execute(c);
    if (st !== TaskNew) {
      return st;
    }
    return TaskFail;
  }
}
