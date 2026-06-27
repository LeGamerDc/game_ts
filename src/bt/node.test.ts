import { describe, it, expect } from 'vitest';
import {
  Node,
  newSuccess,
  newFail,
  newInverter,
  newRepeatUntilNSuccess,
  newPostGuard,
  newAlwaysGuard,
  newGuard,
  newTask,
  newSelector,
  newSelectorN,
  newSequence,
  newStochasticSelector,
  newParallel,
} from './node';
import { Root } from './root';
import {
  NodeType,
  CountMode,
  countModeCount,
  TaskNew,
  TaskSuccess,
  TaskFail,
  type LeafTaskI,
  type TaskCreator,
} from './types';
import {
  TestCtx,
  TestEvent,
  newTestCtx,
  successGuard,
  failGuard,
  boolGuard,
  TestTask,
  EvtLeaf,
  FuncLeaf,
  newTestTaskCreator,
  newInterruptibleWaitTaskCreator,
  newWaitTaskCreator,
  SeededRand,
} from './fixtures';

type R = Root<TestCtx, TestEvent>;
function root(n: Node<TestCtx, TestEvent>): R {
  const r = new Root<TestCtx, TestEvent>();
  r.setNode(n);
  return r;
}

describe('basic node types', () => {
  it('selector returns success on the first succeeding child', () => {
    let executedS = false;
    const sCreator: TaskCreator<TestCtx, TestEvent> = () => {
      const t = new TestTask('s', TaskSuccess);
      const wrap: LeafTaskI<TestCtx, TestEvent> = {
        execute: (c) => {
          executedS = true;
          return t.execute(c);
        },
        onComplete: (c, cancel) => t.onComplete(c, cancel),
        onEvent: (c, e) => t.onEvent(c, e),
      };
      return wrap;
    };
    const sel = newSelector(
      successGuard,
      newTask(successGuard, newTestTaskCreator('f', TaskFail)),
      newTask(successGuard, sCreator),
    );
    expect(root(sel).execute(newTestCtx())).toBe(TaskSuccess);
    expect(executedS).toBe(true);
  });

  it('selector fails when all children fail', () => {
    const sel = newSelector(
      successGuard,
      newTask(successGuard, newTestTaskCreator('f1', TaskFail)),
      newTask(successGuard, newTestTaskCreator('f2', TaskFail)),
    );
    expect(root(sel).execute(newTestCtx())).toBe(TaskFail);
  });

  it('sequence succeeds only when all children succeed', () => {
    const seq = newSequence(
      successGuard,
      newTask(successGuard, newTestTaskCreator('s1', TaskSuccess)),
      newTask(successGuard, newTestTaskCreator('s2', TaskSuccess)),
    );
    expect(root(seq).execute(newTestCtx())).toBe(TaskSuccess);
  });

  it('sequence fails early on the first failing child', () => {
    const seq = newSequence(
      successGuard,
      newTask(successGuard, newTestTaskCreator('s', TaskSuccess)),
      newTask(successGuard, newTestTaskCreator('f', TaskFail)),
      newTask(successGuard, newTestTaskCreator('never', TaskSuccess)),
    );
    expect(root(seq).execute(newTestCtx())).toBe(TaskFail);
  });

  it('success / fail / inverter decorators rewrite the child result', () => {
    expect(
      root(newSuccess(successGuard, newTask(successGuard, newTestTaskCreator('f', TaskFail)))).execute(
        newTestCtx(),
      ),
    ).toBe(TaskSuccess);
    expect(
      root(newFail(successGuard, newTask(successGuard, newTestTaskCreator('s', TaskSuccess)))).execute(
        newTestCtx(),
      ),
    ).toBe(TaskFail);
    expect(
      root(newInverter(successGuard, newTask(successGuard, newTestTaskCreator('s', TaskSuccess)))).execute(
        newTestCtx(),
      ),
    ).toBe(TaskFail);
  });

  it('guard blocks the task when its condition is false', () => {
    expect(root(newGuard<TestCtx, TestEvent>(failGuard)).execute(newTestCtx())).toBe(TaskFail);
    expect(root(newGuard<TestCtx, TestEvent>(successGuard)).execute(newTestCtx())).toBe(TaskSuccess);
    // a failing guard on a task fails the task without executing it
    let executed = false;
    const creator: TaskCreator<TestCtx, TestEvent> = () =>
      new (class implements LeafTaskI<TestCtx, TestEvent> {
        execute() {
          executed = true;
          return TaskSuccess;
        }
        onComplete() {}
        onEvent() {
          return TaskNew;
        }
      })();
    expect(root(newTask(failGuard, creator)).execute(newTestCtx())).toBe(TaskFail);
    expect(executed).toBe(false);
  });
});

describe('selectorN counting', () => {
  it('threshold met exactly at the last child', () => {
    const sel = newSelectorN(
      successGuard,
      2,
      newTask(successGuard, newTestTaskCreator('f', TaskFail)),
      newTask(successGuard, newTestTaskCreator('s1', TaskSuccess)),
      newTask(successGuard, newTestTaskCreator('s2', TaskSuccess)),
    );
    expect(root(sel).execute(newTestCtx())).toBe(TaskSuccess);
  });

  it('not enough successes fails', () => {
    const sel = newSelectorN(
      successGuard,
      2,
      newTask(successGuard, newTestTaskCreator('f1', TaskFail)),
      newTask(successGuard, newTestTaskCreator('s', TaskSuccess)),
      newTask(successGuard, newTestTaskCreator('f2', TaskFail)),
    );
    expect(root(sel).execute(newTestCtx())).toBe(TaskFail);
  });
});

describe('running state & events', () => {
  it('sequence forwards an event to its running leaf, then resumes', () => {
    let leaf: EvtLeaf | null = null;
    const creator: TaskCreator<TestCtx, TestEvent> = () => {
      leaf = new EvtLeaf(7, 30);
      return leaf;
    };
    const tree = newSequence(
      successGuard,
      newTask(successGuard, newTestTaskCreator('a', TaskSuccess)),
      newTask(successGuard, creator),
    );
    const r = root(tree);
    expect(r.execute(newTestCtx())).toBe(30); // a succeeds, b runs
    const ctx = newTestCtx();
    expect(r.onEvent(ctx, new TestEvent(7))).toBe(TaskSuccess);
    expect(leaf!.done && !leaf!.canceled).toBe(true);
  });

  it('inverter passes a running hint through then inverts the terminal result', () => {
    let leaf: EvtLeaf | null = null;
    const creator: TaskCreator<TestCtx, TestEvent> = () => {
      leaf = new EvtLeaf(1, 20);
      return leaf;
    };
    const r = root(newInverter(successGuard, newTask(successGuard, creator)));
    expect(r.execute(newTestCtx())).toBe(20);
    expect(r.onEvent(newTestCtx(), new TestEvent(1))).toBe(TaskFail);
  });

  it('postGuard runs the child first, then uses the guard (ignoring child result)', () => {
    const ctx = newTestCtx();
    ctx.set('ok', true);
    let leaf: EvtLeaf | null = null;
    const creator: TaskCreator<TestCtx, TestEvent> = () => {
      leaf = new EvtLeaf(2, 15);
      return leaf;
    };
    const r = root(newPostGuard(boolGuard('ok'), newTask(successGuard, creator)));
    expect(r.execute(ctx)).toBe(15); // child running; guard not yet evaluated
    expect(r.onEvent(ctx, new TestEvent(2))).toBe(TaskSuccess);

    // ignores the child result: child FAILS but guard is true -> success
    const ctx2 = newTestCtx();
    ctx2.set('ok', true);
    const r2 = root(newPostGuard(boolGuard('ok'), newTask(successGuard, newTestTaskCreator('f', TaskFail))));
    expect(r2.execute(ctx2)).toBe(TaskSuccess);
  });

  it('repeat regenerates its child across event-driven completions', () => {
    let iter = 0;
    const creator: TaskCreator<TestCtx, TestEvent> = () => {
      iter++;
      return new EvtLeaf(1, 10);
    };
    const r = root(newRepeatUntilNSuccess(successGuard, 2, 5, newTask(successGuard, creator)));
    const ctx = newTestCtx();
    expect(r.execute(ctx)).toBe(10); // iter 1 running
    expect(r.onEvent(ctx, new TestEvent(1))).toBe(10); // iter1 done -> iter2 running
    expect(r.onEvent(ctx, new TestEvent(1))).toBe(TaskSuccess); // iter2 done -> 2 successes
    expect(iter).toBe(2);
  });

  it('alwaysGuard cancels the running inner task with cancel=true on guard loss', () => {
    const ctx = newTestCtx();
    ctx.set('ok', true);
    let leaf: EvtLeaf | null = null;
    const creator: TaskCreator<TestCtx, TestEvent> = () => {
      leaf = new EvtLeaf(99, 50);
      return leaf;
    };
    const r = root(newAlwaysGuard(boolGuard('ok'), newTask(successGuard, creator)));
    expect(r.execute(ctx)).toBe(50);
    expect(leaf!.started).toBe(true);
    ctx.set('ok', false);
    expect(r.execute(ctx)).toBe(TaskFail);
    expect(leaf!.canceled).toBe(true);
  });

  it('cancel tears down a running tree with cancel=true', () => {
    let leaf: EvtLeaf | null = null;
    const creator: TaskCreator<TestCtx, TestEvent> = () => {
      leaf = new EvtLeaf(99, 40);
      return leaf;
    };
    const r = root(newSequence(successGuard, newTask(successGuard, creator)));
    expect(r.execute(newTestCtx())).toBe(40);
    r.cancel(newTestCtx());
    expect(leaf!.done && leaf!.canceled).toBe(true);
  });
});

describe('parallel (join)', () => {
  it('failFast: fails and cancels survivors when success becomes impossible', () => {
    let r1: TestTask | null = null;
    let r2: TestTask | null = null;
    const run1: TaskCreator<TestCtx, TestEvent> = () => {
      r1 = new TestTask('r1', 5);
      return r1;
    };
    const run2: TaskCreator<TestCtx, TestEvent> = () => {
      r2 = new TestTask('r2', 5);
      return r2;
    };
    const par = newParallel(
      successGuard,
      3,
      0,
      true,
      newTask(successGuard, newTestTaskCreator('fail', TaskFail)),
      newTask(successGuard, run1),
      newTask(successGuard, run2),
    );
    expect(root(par).execute(newTestCtx())).toBe(TaskFail);
    expect(r1!.canceled).toBe(true);
    expect(r2!.canceled).toBe(true);
  });

  it('no failFast keeps survivors running', () => {
    const run: TaskCreator<TestCtx, TestEvent> = () => new TestTask('run', 5);
    const par = newParallel(
      successGuard,
      3,
      0,
      false,
      newTask(successGuard, newTestTaskCreator('fail', TaskFail)),
      newTask(successGuard, run),
      newTask(successGuard, run),
    );
    expect(root(par).execute(newTestCtx())).toBe(5);
  });

  it('failRequire=0 disables the independent failure threshold', () => {
    const run: TaskCreator<TestCtx, TestEvent> = () => new TestTask('run', 5);
    const par = newParallel(
      successGuard,
      2,
      0,
      false,
      newTask(successGuard, newTestTaskCreator('f', TaskFail)),
      newTask(successGuard, run),
      newTask(successGuard, run),
    );
    expect(root(par).execute(newTestCtx())).toBe(5);
  });

  it('failRequire is an independent failure threshold', () => {
    const par = newParallel(
      successGuard,
      3,
      2,
      false,
      newTask(successGuard, newTestTaskCreator('f1', TaskFail)),
      newTask(successGuard, newTestTaskCreator('f2', TaskFail)),
      newTask(successGuard, newTestTaskCreator('s1', TaskSuccess)),
      newTask(successGuard, newTestTaskCreator('s2', TaskSuccess)),
    );
    expect(root(par).execute(newTestCtx())).toBe(TaskFail);
  });

  it('failFast equality boundary (success+running == require) keeps running', () => {
    const run: TaskCreator<TestCtx, TestEvent> = () => new TestTask('run', 5);
    const par = newParallel(
      successGuard,
      2,
      0,
      true,
      newTask(successGuard, newTestTaskCreator('s', TaskSuccess)),
      newTask(successGuard, run),
    );
    expect(root(par).execute(newTestCtx())).toBe(5);
  });

  it('broadcasts an event to all running children', () => {
    let l1: EvtLeaf | null = null;
    let l2: EvtLeaf | null = null;
    const c1: TaskCreator<TestCtx, TestEvent> = () => {
      l1 = new EvtLeaf(5, 100);
      return l1;
    };
    const c2: TaskCreator<TestCtx, TestEvent> = () => {
      l2 = new EvtLeaf(5, 100);
      return l2;
    };
    const par = newParallel(successGuard, 1, 0, false, newTask(successGuard, c1), newTask(successGuard, c2));
    const r = root(par);
    expect(r.execute(newTestCtx())).toBe(100);
    expect(r.onEvent(newTestCtx(), new TestEvent(5))).toBe(TaskSuccess);
    expect(l1!.done && !l1!.canceled).toBe(true);
    expect(l2!.done && !l2!.canceled).toBe(true);
  });

  it('forwards events through nested parallels', () => {
    let leaf: EvtLeaf | null = null;
    const creator: TaskCreator<TestCtx, TestEvent> = () => {
      leaf = new EvtLeaf(3, 40);
      return leaf;
    };
    const inner = newParallel(successGuard, 1, 0, false, newTask(successGuard, creator));
    const outer = newParallel(successGuard, 1, 0, false, inner);
    const r = root(outer);
    expect(r.execute(newTestCtx())).toBe(40);
    expect(r.onEvent(newTestCtx(), new TestEvent(3))).toBe(TaskSuccess);
    expect(leaf!.done && !leaf!.canceled).toBe(true);
  });
});

describe('validation & defensive behavior', () => {
  it('check() validates the current node only (no recursion)', () => {
    const invalidSeq = new Node<TestCtx, TestEvent>({ type: NodeType.SequenceBranch, children: [] });
    expect(invalidSeq.check()).not.toBeNull();

    const validSeq = newSequence(successGuard, newTask(successGuard, newTestTaskCreator('t', TaskSuccess)));
    expect(validSeq.check()).toBeNull();

    // shallow: parent valid even though child is invalid
    const shallowParent = newSuccess(successGuard, invalidSeq);
    expect(shallowParent.check()).toBeNull();

    const invalidRepeat = new Node<TestCtx, TestEvent>({
      type: NodeType.Repeat,
      children: [newTask(successGuard, newTestTaskCreator('t', TaskSuccess))],
      require: 2,
      maxLoop: 1,
      countMode: CountMode.Success,
    });
    expect(invalidRepeat.check()).not.toBeNull();
  });

  it('newRepeatUntilNSuccess constructor validates params', () => {
    const child = (): Node<TestCtx, TestEvent> =>
      newTask(successGuard, newTestTaskCreator('t', TaskSuccess));
    expect(() => newRepeatUntilNSuccess(successGuard, 0, 1, child())).toThrow();
    expect(() => newRepeatUntilNSuccess(successGuard, 1, 0, child())).toThrow();
    expect(() => newRepeatUntilNSuccess(successGuard, 2, 1, child())).toThrow();
    expect(() => newRepeatUntilNSuccess(successGuard, 1, 1, child())).not.toThrow();
  });

  it('Root.setNode requires an empty stack', () => {
    const r = root(newTask(successGuard, newWaitTaskCreator(5)));
    expect(r.execute(newTestCtx())).toBe(5);
    expect(() => r.setNode(newTask(successGuard, newTestTaskCreator('x', TaskSuccess)))).toThrow();
  });

  it('a leaf returning TaskNew is defensively converted to failure (created once)', () => {
    let creates = 0;
    let completed = 0;
    const creator: TaskCreator<TestCtx, TestEvent> = () => {
      creates++;
      return new FuncLeaf(
        () => TaskNew, // illegal leaf return
        () => {
          completed++;
        },
      );
    };
    const r = root(newTask(successGuard, creator));
    expect(r.execute(newTestCtx())).toBe(TaskFail);
    expect(creates).toBe(1);
    expect(completed).toBe(1);
  });

  it('a creator returning undefined fails without panic', () => {
    const creator: TaskCreator<TestCtx, TestEvent> = () => undefined;
    const r = root(newTask(successGuard, creator));
    expect(() => expect(r.execute(newTestCtx())).toBe(TaskFail)).not.toThrow();
  });
});

describe('count modes & stochastic', () => {
  it('countModeCount matches Go CountMode.Count', () => {
    expect(countModeCount(CountMode.Success, true)).toBe(true);
    expect(countModeCount(CountMode.Success, false)).toBe(false);
    expect(countModeCount(CountMode.Fail, true)).toBe(false);
    expect(countModeCount(CountMode.Fail, false)).toBe(true);
    expect(countModeCount(CountMode.All, true)).toBe(true);
    expect(countModeCount(CountMode.All, false)).toBe(true);
  });

  it('stochastic order is reproducible with the same seed and visits all children', () => {
    const run = (seed: number): string => {
      const order: string[] = [];
      const mk = (name: string): TaskCreator<TestCtx, TestEvent> => () => {
        order.push(name);
        return new TestTask(name, TaskFail);
      };
      const tree = newStochasticSelector(
        successGuard,
        new SeededRand(seed),
        newTask(successGuard, mk('a')),
        newTask(successGuard, mk('b')),
        newTask(successGuard, mk('c')),
        newTask(successGuard, mk('d')),
      );
      root(tree).execute(newTestCtx());
      return order.join(',');
    };
    expect(run(42)).toBe(run(42));
    expect(run(7).split(',')).toHaveLength(4);
  });
});
