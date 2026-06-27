// 测试夹具（对应 Go scheduler_test.go 的 world/unit/event）。非 *.test.ts，不会被 vitest 收集。
import { Ctx, Scheduler, type Unit as UnitI } from './scheduler';

export enum EvKind {
  Damage = 0,
  Ping,
}

export interface Event {
  kind: EvKind;
  from: number;
  val: number;
}

/** 构造事件，未指定字段取零值（对应 Go struct 字面量）。 */
export function ev(p: Partial<Event> = {}): Event {
  return { kind: EvKind.Damage, from: 0, val: 0, ...p };
}

export type Behave = (u: Unit, ctx: Ctx<World, Event>, events: Event[]) => number;

export class Unit implements UnitI<World, Event> {
  readonly idVal: number;
  period: number; // 自调度延迟；<=0 表示一次性
  hp: number;
  lastNow = 0;
  thinkTicks: number[] = [];
  thinkEvents: Event[][] = [];
  behave?: Behave;

  constructor(idVal: number, opts: { period?: number; hp?: number } = {}) {
    this.idVal = idVal;
    this.period = opts.period ?? 0;
    this.hp = opts.hp ?? 0;
  }

  id(): number {
    return this.idVal;
  }

  think(ctx: Ctx<World, Event>, events: Event[]): number {
    this.thinkTicks.push(ctx.now);
    this.thinkEvents.push(events.slice());
    ctx.world.order.push(this.idVal);
    if (this.behave) {
      return this.behave(this, ctx, events);
    }
    return this.period;
  }
}

export class World {
  units = new Map<number, Unit>();
  order: number[] = []; // 全局处理顺序，供确定性测试

  get = (ref: number): Unit | undefined => this.units.get(ref);

  add(u: Unit): Unit {
    this.units.set(u.idVal, u);
    return u;
  }
}

export function newWorld(): World {
  return new World();
}

export function newSched(w: World, maxSteps: number): Scheduler<World, Event, Unit> {
  return new Scheduler<World, Event, Unit>(w, w.get, maxSteps);
}
