import { describe, it, expect } from 'vitest';
import { EvKind, ev, Unit, newWorld, newSched } from './fixtures';

// 确定性 LCG 供 soak 测试。
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

describe('timer scheduling', () => {
  it('periodic timer', () => {
    const w = newWorld();
    const a = w.add(new Unit(1, { period: 3 }));
    const sc = newSched(w, 0);
    sc.schedule(a.idVal, 0);
    for (let i = 0; i < 10; i++) sc.tick();
    expect(a.thinkTicks).toEqual([0, 3, 6, 9]);
    expect(sc.now()).toBe(10);
  });

  it('one-shot sleeps after first think', () => {
    const w = newWorld();
    const a = w.add(new Unit(1, { period: 0 }));
    const sc = newSched(w, 0);
    sc.schedule(a.idVal, 0);
    for (let i = 0; i < 5; i++) sc.tick();
    expect(a.thinkTicks).toEqual([0]);
  });

  it('schedule delay', () => {
    const w = newWorld();
    const a = w.add(new Unit(1, { period: 0 }));
    const sc = newSched(w, 0);
    sc.schedule(a.idVal, 4);
    for (let i = 0; i < 6; i++) sc.tick();
    expect(a.thinkTicks).toEqual([4]);
  });

  it('schedule is min-merge (one heap entry, earliest wins)', () => {
    const w = newWorld();
    const a = w.add(new Unit(1, { period: 0 }));
    const sc = newSched(w, 0);
    sc.schedule(a.idVal, 5);
    sc.schedule(a.idVal, 2); // 更早 -> 生效
    sc.schedule(a.idVal, 8); // 更晚 -> 忽略
    expect(sc.heapSize()).toBe(1);
    for (let i = 0; i < 6; i++) sc.tick();
    expect(a.thinkTicks).toEqual([2]);
  });

  it('event wake does not corrupt absolute cadence', () => {
    const w = newWorld();
    let nextCadence = 4;
    const a = w.add(new Unit(1));
    a.behave = (_u, ctx) => {
      if (ctx.now >= nextCadence) nextCadence += 4;
      return nextCadence - ctx.now;
    };
    const b = w.add(new Unit(2));
    b.behave = (_u, ctx) => {
      if (ctx.now === 2) ctx.post(1, ev({ kind: EvKind.Ping }));
      return 0;
    };
    const sc = newSched(w, 0);
    sc.schedule(a.idVal, 4);
    sc.schedule(b.idVal, 2);
    for (let i = 0; i < 12; i++) sc.tick();
    expect(a.thinkTicks).toEqual([2, 4, 8]);
  });

  it('event wake can cancel a future timer', () => {
    const w = newWorld();
    const a = w.add(new Unit(1));
    a.behave = (_u, _ctx, events) => (events.length > 0 ? 0 : 10);
    const b = w.add(new Unit(2));
    b.behave = (_u, ctx) => {
      if (ctx.now === 2) ctx.post(1, ev({ kind: EvKind.Ping }));
      return 0;
    };
    const sc = newSched(w, 0);
    sc.schedule(1, 0);
    sc.schedule(2, 2);
    for (let i = 0; i < 15; i++) sc.tick();
    expect(a.thinkTicks).toEqual([0, 2]);
    expect(sc.heapSize()).toBe(0);
  });

  it('self-post re-think can cancel timer within the same tick', () => {
    const w = newWorld();
    const a = w.add(new Unit(1));
    a.behave = (u, ctx) => {
      if (u.thinkTicks.length === 1) {
        ctx.post(1, ev({ kind: EvKind.Ping }));
        return 10;
      }
      return 0;
    };
    const sc = newSched(w, 0);
    sc.schedule(1, 0);
    sc.tick();
    expect(a.thinkTicks).toEqual([0, 0]);
    expect(sc.heapSize()).toBe(0);
    for (let i = 0; i < 15; i++) sc.tick();
    expect(a.thinkTicks).toEqual([0, 0]);
  });
});

describe('events & supersteps', () => {
  it('post is handled in the same tick', () => {
    const w = newWorld();
    const a = w.add(new Unit(1));
    a.behave = (_u, ctx) => {
      ctx.post(2, ev({ kind: EvKind.Ping, from: 1 }));
      return 0;
    };
    const b = w.add(new Unit(2, { period: 0 }));
    const sc = newSched(w, 0);
    sc.schedule(a.idVal, 0);
    sc.tick();
    expect(b.thinkTicks).toEqual([0]);
    expect(b.thinkEvents).toHaveLength(1);
    expect(b.thinkEvents[0]).toHaveLength(1);
    expect(b.thinkEvents[0][0].kind).toBe(EvKind.Ping);
  });

  it('cascade resolves within the superstep budget', () => {
    const w = newWorld();
    const mk = (id: number, target: number): Unit => {
      const u = new Unit(id);
      u.behave = (_u, ctx) => {
        if (target !== 0) ctx.post(target, ev({ from: id }));
        return 0;
      };
      return w.add(u);
    };
    mk(1, 2);
    mk(2, 3);
    const c = mk(3, 0);
    const sc = newSched(w, 3);
    sc.schedule(1, 0);
    sc.tick();
    expect(c.thinkTicks).toEqual([0]);
    expect(sc.overflow()).toBe(0);
  });

  it('cascade past the budget spills to the next tick (events preserved)', () => {
    const w = newWorld();
    const mk = (id: number, target: number): Unit => {
      const u = new Unit(id);
      u.behave = (_u, ctx) => {
        if (target !== 0) ctx.post(target, ev({ from: id }));
        return 0;
      };
      return w.add(u);
    };
    mk(1, 2);
    mk(2, 3);
    mk(3, 4);
    const d = mk(4, 0);
    const sc = newSched(w, 3);
    sc.schedule(1, 0);

    sc.tick();
    expect(d.thinkTicks).toEqual([]);
    expect(sc.overflow()).toBe(1);

    sc.tick();
    expect(d.thinkTicks).toEqual([1]);
    expect(d.thinkEvents[0]).toHaveLength(1);
    expect(d.thinkEvents[0][0].from).toBe(3);
  });

  it('overflow fan-out: spilled events not dropped nor duplicated', () => {
    const w = newWorld();
    const chain = (a: number, b: number, target: number): void => {
      const ua = new Unit(a);
      ua.behave = (_u, ctx) => {
        ctx.post(b, ev({ from: a }));
        return 0;
      };
      const ub = new Unit(b);
      ub.behave = (_u, ctx) => {
        ctx.post(target, ev({ from: b }));
        return 0;
      };
      w.add(ua);
      w.add(ub);
    };
    chain(1, 2, 100);
    chain(3, 4, 100);
    chain(5, 6, 100);
    const target = w.add(new Unit(100, { period: 0 }));
    const sc = newSched(w, 2);
    for (const id of [1, 3, 5]) sc.schedule(id, 0);

    sc.tick();
    expect(target.thinkTicks).toEqual([]);
    expect(sc.overflow()).toBe(1); // 恰好一个 ref（T）被推迟，尽管有 3 个事件

    sc.tick();
    expect(target.thinkTicks).toEqual([1]);
    expect(target.thinkEvents[0]).toHaveLength(3); // 三个事件，无重复、无丢失
  });

  it('event batching: multiple posts to one target arrive in one think', () => {
    const w = newWorld();
    const post = (id: number, target: number): Unit => {
      const u = new Unit(id);
      u.behave = (_u, ctx) => {
        ctx.post(target, ev({ from: id }));
        return 0;
      };
      return w.add(u);
    };
    post(1, 3);
    post(2, 3);
    const c = w.add(new Unit(3, { period: 0 }));
    const sc = newSched(w, 0);
    sc.schedule(1, 0);
    sc.schedule(2, 0);
    sc.tick();
    expect(c.thinkTicks).toEqual([0]);
    expect(c.thinkEvents).toHaveLength(1);
    expect(c.thinkEvents[0]).toHaveLength(2);
  });

  it('poke wakes with no payload', () => {
    const w = newWorld();
    const a = w.add(new Unit(1));
    a.behave = (_u, ctx) => {
      ctx.poke(2);
      return 0;
    };
    const b = w.add(new Unit(2, { period: 0 }));
    const sc = newSched(w, 0);
    sc.schedule(1, 0);
    sc.tick();
    expect(b.thinkTicks).toEqual([0]);
    expect(b.thinkEvents).toHaveLength(1);
    expect(b.thinkEvents[0]).toHaveLength(0);
  });

  it('self-post is seen in the next wave', () => {
    const w = newWorld();
    const a = w.add(new Unit(1));
    a.behave = (u, ctx) => {
      if (u.thinkTicks.length === 1) ctx.post(1, ev({ kind: EvKind.Ping }));
      return 0;
    };
    const sc = newSched(w, 0);
    sc.schedule(1, 0);
    sc.tick();
    expect(a.thinkTicks).toEqual([0, 0]);
    expect(a.thinkEvents).toHaveLength(2);
    expect(a.thinkEvents[0]).toHaveLength(0);
    expect(a.thinkEvents[1]).toHaveLength(1);
  });

  it('an event wake returning a LATER delay authoritatively overwrites an earlier timer', () => {
    const w = newWorld();
    const a = w.add(new Unit(1));
    // timer think arms a tick-5 timer; the event wake returns 10 (later) and must OVERWRITE it
    // (think return is authoritative — not a min-merge like external Schedule).
    a.behave = (_u, _ctx, events) => (events.length > 0 ? 10 : 5);
    const b = w.add(new Unit(2));
    b.behave = (_u, ctx) => {
      if (ctx.now === 2) ctx.post(1, ev({ kind: EvKind.Ping }));
      return 0;
    };
    const sc = newSched(w, 0);
    sc.schedule(1, 0); // A thinks at 0, arms timer at 5
    sc.schedule(2, 2); // B posts to A at tick 2
    for (let i = 0; i < 14; i++) sc.tick();
    // A: tick 0 (timer -> arm 5), tick 2 (event -> 10 overwrites the tick-5 timer), tick 12 (2+10).
    // Crucially NOT tick 5.
    expect(a.thinkTicks).toEqual([0, 2, 12]);
  });

  it('a post to another not-yet-run frontier unit is invisible to it this wave (batch snapshot)', () => {
    const w = newWorld();
    // A (id 1) sorts before B (id 2). A posts to B during wave 0; because events are snapshot
    // BEFORE any think runs, B must not see it until wave 1 (same tick).
    const a = w.add(new Unit(1));
    a.behave = (u, ctx) => {
      if (u.thinkTicks.length === 1) ctx.post(2, ev({ from: 1 }));
      return 0;
    };
    const b = w.add(new Unit(2, { period: 0 }));
    const sc = newSched(w, 0);
    sc.schedule(1, 0);
    sc.schedule(2, 0);
    sc.tick();
    expect(b.thinkTicks).toEqual([0, 0]); // wave 0 (timer) + wave 1 (A's event)
    expect(b.thinkEvents[0]).toHaveLength(0); // wave 0: A's post not yet visible
    expect(b.thinkEvents[1]).toHaveLength(1); // wave 1: sees it
    expect(b.thinkEvents[1][0].from).toBe(1);
  });
});

describe('external input, ordering, removal', () => {
  it('emit external input', () => {
    const w = newWorld();
    const a = w.add(new Unit(1, { period: 0 }));
    const sc = newSched(w, 0);
    sc.emit(a.idVal, ev({ kind: EvKind.Ping, val: 42 }));
    expect(a.thinkTicks).toEqual([]);
    sc.tick();
    expect(a.thinkTicks).toEqual([0]);
    expect(a.thinkEvents[0]).toHaveLength(1);
    expect(a.thinkEvents[0][0].val).toBe(42);
  });

  it('emit dedupes the ref but batches events', () => {
    const w = newWorld();
    const a = w.add(new Unit(1, { period: 0 }));
    const sc = newSched(w, 0);
    sc.emit(a.idVal, ev({ val: 1 }));
    sc.emit(a.idVal, ev({ val: 2 }));
    sc.tick();
    expect(a.thinkTicks).toHaveLength(1);
    expect(a.thinkEvents[0]).toHaveLength(2);
  });

  it('deterministic ascending ref order within a wave', () => {
    const w = newWorld();
    w.add(new Unit(3, { period: 0 }));
    w.add(new Unit(1, { period: 0 }));
    w.add(new Unit(2, { period: 0 }));
    const sc = newSched(w, 0);
    sc.schedule(3, 0);
    sc.schedule(1, 0);
    sc.schedule(2, 0);
    sc.tick();
    expect(w.order).toEqual([1, 2, 3]);
  });

  it('removed (despawned) unit is skipped safely', () => {
    const w = newWorld();
    const a = w.add(new Unit(1));
    a.behave = (_u, ctx) => {
      ctx.world.units.delete(2);
      ctx.post(2, ev({ from: 1 }));
      return 0;
    };
    const b = w.add(new Unit(2, { period: 0 }));
    const sc = newSched(w, 0);
    sc.schedule(1, 0);
    expect(() => sc.tick()).not.toThrow();
    expect(b.thinkTicks).toEqual([]);
  });

  it('remove cancels the timer', () => {
    const w = newWorld();
    const a = w.add(new Unit(1, { period: 2 }));
    const sc = newSched(w, 0);
    sc.schedule(1, 0);
    sc.tick();
    sc.remove(1);
    w.units.delete(1);
    for (let i = 0; i < 5; i++) sc.tick();
    expect(a.thinkTicks).toEqual([0]);
    expect(sc.heapSize()).toBe(0);
  });

  it('remove drops a pending activation even if the unit stays alive', () => {
    const w = newWorld();
    const a = w.add(new Unit(1, { period: 0 }));
    const sc = newSched(w, 0);
    sc.emit(1, ev({ kind: EvKind.Ping }));
    sc.remove(1);
    for (let i = 0; i < 3; i++) sc.tick();
    expect(a.thinkTicks).toEqual([]);
  });

  it('scheduler-only remove does not retract a ref already in the current wave', () => {
    const w = newWorld();
    let sc!: ReturnType<typeof newSched>;
    const a = w.add(new Unit(1));
    a.behave = (_u, _ctx) => {
      sc.remove(2); // B 在同一已排序 wave 中靠后
      return 0;
    };
    const b = w.add(new Unit(2, { period: 0 }));
    sc = newSched(w, 0);
    sc.schedule(1, 0);
    sc.schedule(2, 0);
    sc.tick();
    expect(b.thinkTicks).toEqual([0]); // 调度器 remove 拉不走当前 wave 的 B

    // 而从注册表删除则会跳过当前 wave。
    const w2 = newWorld();
    let sc2!: ReturnType<typeof newSched>;
    const a2 = w2.add(new Unit(1));
    a2.behave = (_u, ctx) => {
      ctx.world.units.delete(2);
      return 0;
    };
    void a2;
    const b2 = w2.add(new Unit(2, { period: 0 }));
    sc2 = newSched(w2, 0);
    sc2.schedule(1, 0);
    sc2.schedule(2, 0);
    sc2.tick();
    expect(b2.thinkTicks).toEqual([]);
  });

  it('repeatable order across identical runs', () => {
    const run = (): number[] => {
      const w = newWorld();
      for (const id of [7, 3, 9, 1, 5]) {
        const u = new Unit(id);
        u.behave = (uu, ctx) => {
          if (uu.thinkTicks.length === 1) {
            ctx.post(uu.idVal ^ 1, ev({ from: uu.idVal }));
            ctx.poke(uu.idVal + 2);
          }
          return 0;
        };
        w.add(u);
      }
      const sc = newSched(w, 0);
      for (const id of [7, 3, 9, 1, 5]) sc.schedule(id, 0);
      for (let i = 0; i < 3; i++) sc.tick();
      return w.order;
    };
    expect(run()).toEqual(run());
  });
});

describe('soak & integration', () => {
  it('invariants hold over many ticks (soak)', () => {
    const n = 200;
    const rng = lcg(20260622);
    const w = newWorld();
    const live = new Set<number>();
    for (let id = 1; id <= n; id++) {
      const u = new Unit(id);
      u.behave = (uu, ctx, _events) => {
        expect(ctx.now).toBeGreaterThanOrEqual(uu.lastNow); // 时间不倒流
        uu.lastNow = ctx.now;
        const k = rng() % 3;
        for (let j = 0; j < k; j++) {
          const tgt = (rng() % n) + 1;
          if (rng() % 2 === 0) ctx.post(tgt, ev({ from: id }));
          else ctx.poke(tgt);
        }
        if (rng() % 4 === 0) return 0;
        return (rng() % 5) + 1;
      };
      w.add(u);
      live.add(id);
    }
    const sc = newSched(w, 3);
    for (let id = 1; id <= n; id++) sc.schedule(id, rng() % 4);

    let prevOverflow = 0;
    for (let tick = 0; tick < 500; tick++) {
      expect(sc.now()).toBe(tick);
      expect(() => sc.tick()).not.toThrow();
      expect(sc.overflow()).toBeGreaterThanOrEqual(prevOverflow); // overflow 只增不减
      prevOverflow = sc.overflow();
      expect(sc.heapSize()).toBeLessThanOrEqual(live.size); // 每 unit 至多一条堆条目
      expect(sc.checkNoOrphanInbox()).toBe(true); // 没有 inbox 被遗弃 -> 无事件丢失
    }
    expect(sc.now()).toBe(500);
  });

  it('mini combat terminates', () => {
    const w = newWorld();
    const mkFighter = (id: number, target: number, hp: number): Unit => {
      const u = new Unit(id, { hp });
      u.behave = (uu, ctx, events): number => {
        for (const e of events) {
          if (e.kind === EvKind.Damage) uu.hp -= e.val;
        }
        if (uu.hp <= 0) return 0; // 死亡：停止 think
        if (ctx.world.get(target) !== undefined) {
          ctx.post(target, ev({ kind: EvKind.Damage, from: id, val: 7 }));
        }
        return 1;
      };
      return w.add(u);
    };
    const a = mkFighter(1, 2, 30);
    const b = mkFighter(2, 1, 30);
    const sc = newSched(w, 0);
    sc.schedule(1, 0);
    sc.schedule(2, 0);
    for (let i = 0; i < 100; i++) {
      sc.tick();
      if (a.hp <= 0 || b.hp <= 0) break;
    }
    expect(a.hp <= 0 || b.hp <= 0).toBe(true);
    expect(sc.now()).toBeLessThan(100);
  });
});
