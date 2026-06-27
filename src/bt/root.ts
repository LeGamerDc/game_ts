// 移植自 bt/stk.go。
import {
  Stack,
  push,
  top,
  pop,
  TaskNew,
  TaskRunning,
  TaskSuccess,
  TaskFail,
  assert,
  type Ctx,
  type EI,
  type EventTask,
  type TaskI,
  type TaskStatus,
} from './types';
import type { Node } from './node';

/** 节点前置检查：无 guard 视为成功；guard 返回 false（或本身报错语义）视为失败。 */
export function checkGuard<C extends Ctx, E extends EI>(n: Node<C, E>, c: C): TaskStatus {
  if (n.guard === undefined) {
    return TaskSuccess;
  }
  return n.guard(c) ? TaskSuccess : TaskFail;
}

/** 鸭子类型守卫：判断 task 是否实现 onEvent（对应 Go 的 `v.(EventTask)`）。见 decision.md §12。 */
function isEventTask<C extends Ctx, E extends EI>(
  v: TaskI<C, E>,
): v is TaskI<C, E> & EventTask<C, E> {
  return typeof (v as Partial<EventTask<C, E>>).onEvent === 'function';
}

/** Root 是行为树任务子树的入口，持有一条执行栈。 */
export class Root<C extends Ctx, E extends EI> {
  private readonly stk = new Stack<C, E>();
  private n: Node<C, E> | null = null;

  /** 仅当本 Root 无活动栈时才设置根节点。要替换运行中的树，先 cancel 或让其完成。 */
  setNode(n: Node<C, E>): void {
    assert(n !== null && n !== undefined);
    assert(top(this.stk) === null);
    this.n = n;
  }

  execute(c: C): TaskStatus {
    let next: TaskStatus = TaskRunning;
    if (top(this.stk) === null) {
      next = TaskNew;
      push(this.stk, this.n!.generate(c));
    }
    return this.drive(c, next);
  }

  private drive(c: C, next: TaskStatus): TaskStatus {
    for (let v = top(this.stk); v !== null; v = top(this.stk)) {
      next = v.execute(c, this.stk, next);
      if (next >= TaskRunning) {
        // 叶节点处于 Running，整个栈暂停。
        return next;
      } else if (next === TaskNew) {
        // 刚 push 了一个新节点到栈顶。
      } else {
        // 任务完成，弹栈并 onComplete 清理。
        pop(this.stk);
        v.onComplete(c, false);
      }
    }
    return next;
  }

  onEvent(c: C, e: E): TaskStatus {
    const v = top(this.stk);
    if (v !== null) {
      if (!isEventTask(v)) {
        // 无法处理事件，返回 TaskNew 表示事件未处理。
        return TaskNew;
      }
      const next = v.onEvent(c, e);
      if (next >= TaskNew) {
        // 叶节点处理后仍 Running，或无法处理 event。
        return next;
      }
      // 叶节点处理 event 后完成任务，转为正常执行。
      pop(this.stk);
      v.onComplete(c, false);
      return this.drive(c, next);
    }
    return TaskNew;
  }

  cancel(c: C): void {
    // 从栈顶开始（沿树路径向上）调用 onComplete 清理节点。
    for (let v = top(this.stk); v !== null; v = top(this.stk)) {
      pop(this.stk);
      v.onComplete(c, true);
    }
  }
}
