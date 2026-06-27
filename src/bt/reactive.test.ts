import { describe, it, expect } from 'vitest';
import {
  Node,
  newReactiveSelector,
  newReactiveSequence,
  newSequence,
  newGuard,
  newTask,
  newAlwaysGuard,
} from './node';
import { Root } from './root';
import { TaskNew, TaskSuccess, TaskFail, type LeafTaskI, type TaskCreator } from './types';
import {
  TestCtx,
  TestEvent,
  newTestCtx,
  successGuard,
  boolGuard,
  TestTask,
  EvtLeaf,
  FuncLeaf,
  newTestTaskCreator,
  newInterruptibleWaitTaskCreator,
} from './fixtures';

function root(n: Node<TestCtx, TestEvent>): Root<TestCtx, TestEvent> {
  const r = new Root<TestCtx, TestEvent>();
  r.setNode(n);
  return r;
}

describe('reactive selector / sequence (tick-driven)', () => {
  it('higher-priority branch preempts a running lower-priority branch when its condition flips', () => {
    const ctx = newTestCtx();
    ctx.set('g', false);
    let high: TestTask | null = null;
    let low: TestTask | null = null;
    const highCreator: TaskCreator<TestCtx, TestEvent> = () => {
      high = new TestTask('high', 7);
      return high;
    };
    const lowCreator: TaskCreator<TestCtx, TestEvent> = () => {
      low = new TestTask('low', 10);
      return low;
    };
    const tree = newReactiveSelector(
      successGuard,
      newSequence(successGuard, newGuard<TestCtx, TestEvent>(boolGuard('g')), newTask(successGuard, highCreator)),
      newTask(successGuard, lowCreator),
    );
    const r = root(tree);

    expect(r.execute(ctx)).toBe(10); // g=false -> high guard fails -> low runs
    expect(low).not.toBeNull();
    expect(low!.executed).toBe(true);
    expect(high).toBeNull();

    ctx.set('g', true);
    expect(r.execute(ctx)).toBe(7); // preempts low
    expect(high).not.toBeNull();
    expect(high!.executed).toBe(true);
    expect(low!.canceled).toBe(true);
  });

  it('reactive sequence aborts the running action when an earlier condition is lost', () => {
    const ctx = newTestCtx();
    ctx.set('ok', true);
    let act: TestTask | null = null;
    const actCreator: TaskCreator<TestCtx, TestEvent> = () => {
      act = new TestTask('act', 5);
      return act;
    };
    const tree = newReactiveSequence(
      successGuard,
      newGuard<TestCtx, TestEvent>(boolGuard('ok')),
      newTask(successGuard, actCreator),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(5);
    expect(act!.executed).toBe(true);
    ctx.set('ok', false);
    expect(r.execute(ctx)).toBe(TaskFail);
    expect(act!.canceled).toBe(true);
  });

  it('resumes the active child across ticks without regenerating it', () => {
    const ctx = newTestCtx();
    ctx.set('g', false);
    let lowCreates = 0;
    const lowCreator: TaskCreator<TestCtx, TestEvent> = () => {
      lowCreates++;
      return new FuncLeaf(() => 10);
    };
    const tree = newReactiveSelector(
      successGuard,
      newTask(boolGuard('g'), newTestTaskCreator('high', TaskSuccess)),
      newTask(successGuard, lowCreator),
    );
    const r = root(tree);
    for (let i = 0; i < 3; i++) {
      expect(r.execute(ctx)).toBe(10);
    }
    expect(lowCreates).toBe(1);
  });
});

describe('reactive event-driven preemption / abort', () => {
  it('forwards an interrupt event to the running child and settles', () => {
    const ctx = newTestCtx();
    ctx.set('g', false);
    const tree = newReactiveSelector(
      successGuard,
      newSequence(
        successGuard,
        newGuard<TestCtx, TestEvent>(boolGuard('g')),
        newTask(successGuard, newTestTaskCreator('high', TaskSuccess)),
      ),
      newTask(successGuard, newInterruptibleWaitTaskCreator(10, 1)),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(10);
    expect(r.onEvent(ctx, new TestEvent(1))).toBe(TaskSuccess);
    const interrupted = ctx.get<boolean>('interrupted');
    expect(interrupted).toBeDefined();
    expect(interrupted).toBe(true);
  });

  it('event preempts to a higher option that now succeeds synchronously', () => {
    const ctx = newTestCtx();
    ctx.set('g', false);
    let low: EvtLeaf | null = null;
    const lowCreator: TaskCreator<TestCtx, TestEvent> = () => {
      low = new EvtLeaf(99, 1000);
      return low;
    };
    const tree = newReactiveSelector(
      successGuard,
      newTask(boolGuard('g'), newTestTaskCreator('high', TaskSuccess)),
      newTask(successGuard, lowCreator),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(1000); // active = low
    ctx.set('g', true);
    expect(r.onEvent(ctx, new TestEvent(1))).toBe(TaskSuccess); // kind 1; low only handles 99
    expect(low!.canceled).toBe(true);
  });

  it('event preempts to a higher option that becomes Running', () => {
    const ctx = newTestCtx();
    ctx.set('g', false);
    let high: EvtLeaf | null = null;
    let low: EvtLeaf | null = null;
    const highCreator: TaskCreator<TestCtx, TestEvent> = () => {
      high = new EvtLeaf(7, 50);
      return high;
    };
    const lowCreator: TaskCreator<TestCtx, TestEvent> = () => {
      low = new EvtLeaf(99, 1000);
      return low;
    };
    const tree = newReactiveSelector(
      successGuard,
      newTask(boolGuard('g'), highCreator),
      newTask(successGuard, lowCreator),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(1000);
    ctx.set('g', true);
    expect(r.onEvent(ctx, new TestEvent(1))).toBe(50); // high's hint
    expect(low!.canceled).toBe(true);
    expect(high!.started).toBe(true);
    // active is now high; its own event completes it
    expect(r.onEvent(ctx, new TestEvent(7))).toBe(TaskSuccess);
    expect(high!.done && !high!.canceled).toBe(true);
  });

  it('preemption (phase 1) beats active completion (phase 2) on the same event', () => {
    const ctx = newTestCtx();
    ctx.set('g', false);
    let low: EvtLeaf | null = null;
    const lowCreator: TaskCreator<TestCtx, TestEvent> = () => {
      low = new EvtLeaf(5, 1000); // would complete on kind 5
      return low;
    };
    const tree = newReactiveSelector(
      successGuard,
      newTask(boolGuard('g'), newTestTaskCreator('high', TaskSuccess)),
      newTask(successGuard, lowCreator),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(1000);
    ctx.set('g', true);
    expect(r.onEvent(ctx, new TestEvent(5))).toBe(TaskSuccess); // preemption wins
    expect(low!.canceled).toBe(true);
  });

  it('a lower-priority flip does not preempt the active child on an event', () => {
    const ctx = newTestCtx();
    let high: EvtLeaf | null = null;
    const highCreator: TaskCreator<TestCtx, TestEvent> = () => {
      high = new EvtLeaf(99, 1000);
      return high;
    };
    const tree = newReactiveSelector(
      successGuard,
      newTask(successGuard, highCreator), // active = 0
      newTask(boolGuard('low_g'), newTestTaskCreator('x', TaskSuccess)),
    );
    const r = root(tree);
    ctx.set('low_g', false);
    expect(r.execute(ctx)).toBe(1000);
    ctx.set('low_g', true);
    expect(r.onEvent(ctx, new TestEvent(1))).toBe(TaskNew); // unhandled, no preemption
    expect(high!.canceled).toBe(false);
  });

  it('reactive sequence: event aborts on a lost precondition', () => {
    const ctx = newTestCtx();
    ctx.set('ok', true);
    let act: EvtLeaf | null = null;
    const actCreator: TaskCreator<TestCtx, TestEvent> = () => {
      act = new EvtLeaf(99, 500);
      return act;
    };
    const tree = newReactiveSequence(
      successGuard,
      newGuard<TestCtx, TestEvent>(boolGuard('ok')),
      newTask(successGuard, actCreator),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(500);
    ctx.set('ok', false);
    expect(r.onEvent(ctx, new TestEvent(1))).toBe(TaskFail); // kind 1; action handles 99
    expect(act!.canceled).toBe(true);
  });

  it('reactive sequence: event completes the action when preconditions hold', () => {
    const ctx = newTestCtx();
    ctx.set('ok', true);
    let act: EvtLeaf | null = null;
    const actCreator: TaskCreator<TestCtx, TestEvent> = () => {
      act = new EvtLeaf(1, 500);
      return act;
    };
    const tree = newReactiveSequence(
      successGuard,
      newGuard<TestCtx, TestEvent>(boolGuard('ok')),
      newTask(successGuard, actCreator),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(500);
    expect(r.onEvent(ctx, new TestEvent(1))).toBe(TaskSuccess);
    expect(act!.done && !act!.canceled).toBe(true);
  });

  it('reactive sequence: an event completes the active child and advances to the next', () => {
    const ctx = newTestCtx();
    ctx.set('ok', true);
    let b: TestTask | null = null;
    const bCreator: TaskCreator<TestCtx, TestEvent> = () => {
      b = new TestTask('b', 5);
      return b;
    };
    const tree = newReactiveSequence(
      successGuard,
      newGuard<TestCtx, TestEvent>(boolGuard('ok')),
      newTask(successGuard, newInterruptibleWaitTaskCreator(10, 1)),
      newTask(successGuard, bCreator),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(10); // waitA running (active=1), b not started
    expect(b).toBeNull();
    expect(r.onEvent(ctx, new TestEvent(1))).toBe(5); // waitA done -> b runs
    expect(b).not.toBeNull();
    expect(b!.executed).toBe(true);
  });

  it('reactive selector: an event that fails the active child advances scanning', () => {
    const ctx = newTestCtx();
    let low: TestTask | null = null;
    const highCreator: TaskCreator<TestCtx, TestEvent> = () =>
      new TestTask('high', 10, TaskFail); // eventResult = TaskFail
    const lowCreator: TaskCreator<TestCtx, TestEvent> = () => {
      low = new TestTask('low', 5);
      return low;
    };
    const tree = newReactiveSelector(
      successGuard,
      newTask(successGuard, highCreator),
      newTask(successGuard, lowCreator),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(10); // high running (active=0)
    expect(low).toBeNull();
    expect(r.onEvent(ctx, new TestEvent(9))).toBe(5); // high fails -> low runs
    expect(low).not.toBeNull();
    expect(low!.executed).toBe(true);
  });

  it('an unhandled event with no preemption keeps the active child running', () => {
    const ctx = newTestCtx();
    ctx.set('g', false);
    let low: EvtLeaf | null = null;
    const lowCreator: TaskCreator<TestCtx, TestEvent> = () => {
      low = new EvtLeaf(99, 1000);
      return low;
    };
    const tree = newReactiveSelector(
      successGuard,
      newTask(boolGuard('g'), newTestTaskCreator('high', TaskSuccess)),
      newTask(successGuard, lowCreator),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(1000);
    expect(r.onEvent(ctx, new TestEvent(1))).toBe(TaskNew);
    expect(low!.canceled).toBe(false);
    expect(low!.done).toBe(false);
  });
});

describe('reactive design constraints (pinned)', () => {
  it('returns the active child delay hint verbatim (no clamp)', () => {
    const ctx = newTestCtx();
    ctx.set('g', false);
    const actCreator: TaskCreator<TestCtx, TestEvent> = () => new EvtLeaf(99, 5000);
    const tree = newReactiveSelector(
      successGuard,
      newSequence(
        successGuard,
        newGuard<TestCtx, TestEvent>(boolGuard('g')),
        newTask(successGuard, newTestTaskCreator('high', TaskSuccess)),
      ),
      newTask(successGuard, actCreator),
    );
    // The reactive selector returns the action's 5000 hint verbatim — preemption between ticks
    // relies on events, not on the (unclamped) hint.
    expect(root(tree).execute(ctx)).toBe(5000);
  });

  it('an earlier multi-tick child livelocks later children (must be synchronous conditions)', () => {
    let bCancels = 0;
    // A: 2-tick action (Running once, then Success), regenerated each cycle.
    const aCreator: TaskCreator<TestCtx, TestEvent> = () => {
      let ticks = 0;
      return new FuncLeaf(() => {
          if (ticks === 0) {
            ticks++;
            return 1; // running
          }
          return TaskSuccess;
        });
    };
    // B: wants to run to completion but keeps being preempted.
    const bCreator: TaskCreator<TestCtx, TestEvent> = () =>
      new FuncLeaf(
        () => 1,
        (cancel) => {
          if (cancel) bCancels++;
        },
      );
    const tree = newReactiveSequence(
      successGuard,
      newTask(successGuard, aCreator),
      newTask(successGuard, bCreator),
    );
    const r = root(tree);
    for (let i = 0; i < 12; i++) r.execute(newTestCtx());
    expect(bCancels).toBeGreaterThan(1); // repeatedly preempted -> livelock
  });
});

describe('reactive teardown', () => {
  it('cancel propagates to the active child exactly once with cancel=true', () => {
    const ctx = newTestCtx();
    ctx.set('ok', true);
    let completes = 0;
    let cancels = 0;
    const leafCreator: TaskCreator<TestCtx, TestEvent> = () =>
      new FuncLeaf(
        () => 100,
        (cancel) => {
          completes++;
          if (cancel) cancels++;
        },
      );
    const tree = newAlwaysGuard(
      boolGuard('ok'),
      newReactiveSelector(successGuard, newTask(successGuard, leafCreator)),
    );
    const r = root(tree);
    expect(r.execute(ctx)).toBe(100);
    ctx.set('ok', false);
    expect(r.execute(ctx)).toBe(TaskFail);
    expect(completes).toBe(1);
    expect(cancels).toBe(1);
  });
});
