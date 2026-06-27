// 测试夹具（对应 Go bt 测试里的 testCtx/testEvent/testTask/evtLeaf/funcLeaf 等）。
// Go 测试用 cc 表达式编译器构造 guard/task；cc 不在移植范围内，这里改用等价的纯函数。
import {
  TaskNew,
  TaskSuccess,
  type Ctx,
  type EI,
  type Guard,
  type LeafTaskI,
  type Rand,
  type TaskCreator,
  type TaskStatus,
} from './types';

export class TestCtx implements Ctx {
  private bb = new Map<string, unknown>();
  time = 0;

  now(): number {
    return this.time;
  }

  get<T = unknown>(key: string): T | undefined {
    return this.bb.get(key) as T | undefined;
  }

  set(key: string, value: unknown): void {
    this.bb.set(key, value);
  }

  del(key: string): void {
    this.bb.delete(key);
  }
}

export class TestEvent implements EI {
  constructor(
    public kindVal: number,
    public data = '',
  ) {}

  kind(): number {
    return this.kindVal;
  }
}

export function newTestCtx(): TestCtx {
  return new TestCtx();
}

export function successGuard(_c: TestCtx): boolean {
  return true;
}

export function failGuard(_c: TestCtx): boolean {
  return false;
}

export function boolGuard(key: string): Guard<TestCtx> {
  return (c: TestCtx) => {
    return c.get<boolean>(key) ?? false;
  };
}

/** 同步叶节点：execute 返回固定 result；onEvent 可选返回 eventResult。 */
export class TestTask implements LeafTaskI<TestCtx, TestEvent> {
  executed = false;
  canceled = false;

  constructor(
    public name: string,
    public result: TaskStatus,
    public eventResult: TaskStatus = TaskNew,
  ) {}

  execute(_c: TestCtx): TaskStatus {
    this.executed = true;
    return this.result;
  }

  onComplete(_c: TestCtx, cancel: boolean): void {
    this.canceled = cancel;
  }

  onEvent(_c: TestCtx, _e: TestEvent): TaskStatus {
    return this.eventResult !== TaskNew ? this.eventResult : TaskNew;
  }
}

export function newTestTaskCreator(name: string, result: TaskStatus): TaskCreator<TestCtx, TestEvent> {
  return () => new TestTask(name, result);
}

/** 可控叶节点：running 时报告 delay，收到 kind==wantKind 的事件时以 TaskSuccess 完成。 */
export class EvtLeaf implements LeafTaskI<TestCtx, TestEvent> {
  started = false;
  done = false;
  canceled = false;

  constructor(
    public wantKind: number,
    public delay: TaskStatus,
  ) {}

  execute(_c: TestCtx): TaskStatus {
    this.started = true;
    return this.delay;
  }

  onComplete(_c: TestCtx, cancel: boolean): void {
    this.done = true;
    this.canceled = cancel;
  }

  onEvent(_c: TestCtx, e: TestEvent): TaskStatus {
    return this.wantKind > 0 && e.kind() === this.wantKind ? TaskSuccess : TaskNew;
  }
}

/** 每次 execute 跑一个闭包，用于建模有状态动作。 */
export class FuncLeaf implements LeafTaskI<TestCtx, TestEvent> {
  constructor(
    public exec: () => TaskStatus,
    public onCompleteFn?: (cancel: boolean) => void,
  ) {}

  execute(_c: TestCtx): TaskStatus {
    return this.exec();
  }

  onComplete(_c: TestCtx, cancel: boolean): void {
    if (this.onCompleteFn) {
      this.onCompleteFn(cancel);
    }
  }

  onEvent(_c: TestCtx, _e: TestEvent): TaskStatus {
    return TaskNew;
  }
}

/** 可被特定事件打断的等待任务：到 deadline 成功，否则报告剩余延迟。 */
export class WaitTask implements LeafTaskI<TestCtx, TestEvent> {
  done = false;
  canceled = false;

  constructor(
    private readonly deadline: number,
    private readonly interruptEvent: number,
  ) {}

  execute(c: TestCtx): TaskStatus {
    return c.now() >= this.deadline ? TaskSuccess : this.deadline - c.now();
  }

  onComplete(_c: TestCtx, cancel: boolean): void {
    this.canceled = cancel;
    this.done = true;
  }

  onEvent(c: TestCtx, e: TestEvent): TaskStatus {
    if (this.interruptEvent > 0 && e.kind() === this.interruptEvent) {
      c.set('interrupted', true);
      return TaskSuccess;
    }
    return TaskNew;
  }
}

export function newWaitTaskCreator(wait: number): TaskCreator<TestCtx, TestEvent> {
  return (c) => new WaitTask(c.now() + wait, 0);
}

export function newInterruptibleWaitTaskCreator(
  wait: number,
  interruptEvent: number,
): TaskCreator<TestCtx, TestEvent> {
  return (c) => new WaitTask(c.now() + wait, interruptEvent);
}

/** 确定性 RNG（Fisher–Yates），同 seed 复现打乱顺序。 */
export class SeededRand implements Rand {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0 || 1;
  }

  private next(): number {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return this.state;
  }

  shuffle(n: number, swap: (i: number, j: number) => void): void {
    for (let i = n - 1; i > 0; i--) {
      const j = this.next() % (i + 1);
      swap(i, j);
    }
  }
}
