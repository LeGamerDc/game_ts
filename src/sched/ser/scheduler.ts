// 移植自 sched/ser/scheduler.go。
//
// ser 是一个单线程、易于理解的 tick 调度器：
//   - 一个 unit 的唯一入口是 think。think 内可直接读世界与其它 unit（同步、无竞争），改自己的状态，
//     并决定自己的下次唤醒。
//   - 跨 unit 交互是投递给目标的一个事件（event）。目标在它自己的 think 里处理，所以每个 unit 都是
//     自身状态与下次唤醒时间的唯一权威。没有 Apply 阶段，没有 Effect/Signal 拆分。
//
// 时序模型：每个 unit 至多有一个定时唤醒，存在按 deadline 排序的最小堆里（一 unit 一条目）。
// think 返回 unit 权威的下次延迟，调度器用它覆盖（或取消）那条唯一的堆条目，故重排是 O(log n) 且
// 无陈旧条目。一个 tick 内以有上限的 "superstep"（wave）处理：superstep S 投递的事件在同一 tick 的
// S+1 处理，故跨 unit 反应当 tick 落地；超过 maxSteps 仍未处理完的工作溢出到下个 tick（见 overflow）。
//
// 确定性：一个 wave 内 unit 按 ref 升序处理；unit 的状态只在它自己 think 时变化。每个 wave 前都排序，
// 故执行顺序不依赖堆内部、map 迭代或 post 顺序。

import { HeapIndexMap, IndexSet } from '../../lib';

const defaultMaxSteps = 3;

/**
 * Unit 是被某个 scheduler 独占的串行逻辑单元。
 *
 * think 在以下情形被调用：(a) 自身定时器到期，(b) 有事件投递给它，(c) 外部输入。events 是自上次
 * think 以来投递的全部事件（纯定时唤醒时为空）。think 必须返回距下次自调度唤醒的延迟（相对当前 tick
 * 的 tick 数）；delay <= 0 表示 "睡眠"——不注册定时器并取消既有定时器，只能由未来的事件/poke 唤醒。
 *
 * think 每次都必须返回 unit 真实的下次 deadline（无论被何种原因唤醒），因为返回值是权威的：它会覆盖
 * （或清除）unit 唯一的堆条目。想要固定节拍且不受事件唤醒影响的 unit，应记录绝对的 next-tick 并返回
 * next-tick 减 now。
 *
 * unit 绝不能直接改另一个 unit 的状态；跨 unit 状态变化要通过 ctx.post 表达为事件。
 */
export interface Unit<W, E> {
  id(): number;
  think(ctx: Ctx<W, E>, events: E[]): number;
}

/**
 * Ctx 传给 Unit.think。每个 scheduler 创建一个并跨调用复用，故热路径不分配。
 */
export class Ctx<W, E> {
  /** 注入的世界句柄，用于只读查询和查找其它 unit。 */
  world: W;
  /** 当前 tick。 */
  now = 0;

  private readonly postFn: (ref: number, ev: E) => void;
  private readonly pokeFn: (ref: number) => void;

  constructor(
    world: W,
    postFn: (ref: number, ev: E) => void,
    pokeFn: (ref: number) => void,
  ) {
    this.world = world;
    this.postFn = postFn;
    this.pokeFn = pokeFn;
  }

  /**
   * 把事件投递给 ref。目标在当前 tick 的下个 superstep 的自身 think 中处理（若 superstep 预算耗尽则
   * 在下个 tick）。投递给未知 ref 在调度器解析失败时是 no-op。
   */
  post(ref: number, ev: E): void {
    this.postFn(ref, ev);
  }

  /** 无负载地唤醒 ref；它会以空事件 think，调度方式同 post（下个 superstep、同 tick）。 */
  poke(ref: number): void {
    this.pokeFn(ref);
  }
}

/**
 * Scheduler 串行驱动 unit。它拥有定时调度（按 ref 索引的最小堆，一 unit 一条目）与每 unit 的事件
 * 收件箱。它不拥有 unit 存储：unit 通过注入的 lookup 解析，故 spawn/despawn 与权威注册表都在调用方的
 * 世界里。
 */
export class Scheduler<W, E, U extends Unit<W, E>> {
  private readonly lookup: (ref: number) => U | undefined;

  private nowTick = 0;
  private readonly maxSteps: number;

  private readonly heap = new HeapIndexMap<number, number, number>(); // ref -> deadline；一 unit 一条目
  private readonly inbox = new Map<number, E[]>(); // ref -> 待其下次 think 的事件

  // superstep frontier（跨 tick 复用）
  private readonly frontier: number[] = []; // 当前 wave 要 think 的 ref（用前排序）
  private readonly batch: E[][] = []; // frontier[i] 的事件快照，在任何 think 运行前取得
  private readonly next = new IndexSet<number>(); // 下个 wave 排队的 ref（去重）

  // 下个 tick 开始时要 seed 的 ref：外部输入 + 溢出
  private readonly pending = new IndexSet<number>();

  private overflowCount = 0; // 被 superstep 上限推迟到后续 tick 的 ref 累计数

  private readonly ctx: Ctx<W, E>;

  /**
   * 构建 scheduler。world 透传给每个 think 的 ctx.world；lookup 把 ref 解析为它的 unit（通常 U 是引用
   * 类型以便状态变更持久）。maxSteps <= 0 时取默认值 3。对应 Go 的 NewScheduler。
   */
  constructor(world: W, lookup: (ref: number) => U | undefined, maxSteps = 0) {
    this.lookup = lookup;
    this.maxSteps = maxSteps <= 0 ? defaultMaxSteps : maxSteps;
    this.heap.reserve(64);
    this.next.init(64);
    this.pending.init(64);
    this.ctx = new Ctx<W, E>(
      world,
      (ref, ev) => this.postEvent(ref, ev),
      (ref) => this.pokeRef(ref),
    );
  }

  /** 当前 tick。每次 tick 后加一。 */
  now(): number {
    return this.nowTick;
  }

  /** 当前已注册的定时器条目数（每个 unit 至多一条）。供测试/监控。 */
  heapSize(): number {
    return this.heap.size();
  }

  /**
   * 不变量自检（供测试）：任何 inbox 中仍有排队事件的 ref，都必须在 pending 中（下个 tick 会被 drain），
   * 即没有事件被静默丢失。对应 Go soak 测试里对 inbox/pending 的断言。
   */
  checkNoOrphanInbox(): boolean {
    for (const [ref, evs] of this.inbox) {
      if (evs.length > 0 && !this.pending.has(ref)) {
        return false;
      }
    }
    return true;
  }

  /**
   * 因单个 tick 的事件级联超过 maxSteps 而被推迟到后续 tick 的 ref 累计数。持续增长说明存在失控反馈环。
   */
  overflow(): number {
    return this.overflowCount;
  }

  /**
   * 请求 ref 在 delay 个 tick 后 think（相对 now）；delay <= 0 安排到下个 tick。最小合并：只会把既有
   * 唤醒提前，不会推后。用于 bootstrap 一个 unit；之后 unit 通过 think 的返回值自调度。
   */
  schedule(ref: number, delay: number): void {
    if (delay < 0) {
      delay = 0;
    }
    this.wakeAt(ref, this.nowTick + delay);
  }

  /**
   * 从一个 tick 之外（如网络输入）向 ref 注入外部事件。ref 会在下个 tick think。请在 tick 之间调用；
   * 在 think 内部请改用 ctx.post。
   */
  emit(ref: number, ev: E): void {
    this.appendInbox(ref, ev);
    this.pending.put(ref);
  }

  /**
   * 注销 ref：丢弃其定时器、排队事件、以及任何 pending 或 next-wave 激活，故在重新 schedule/emit/post
   * 之前不会再被唤醒。它不触碰调用方的注册表。意在 tick 之间使用，不会撤回已在当前 wave frontier 中的 ref。
   */
  remove(ref: number): void {
    const timer = this.heap.get(ref);
    if (timer !== undefined) {
      this.heap.remove(timer[0]);
    }
    this.inbox.delete(ref);
    const pi = this.pending.get(ref);
    if (pi !== undefined) {
      this.pending.remove(pi);
    }
    const ni = this.next.get(ref);
    if (ni !== undefined) {
      this.next.remove(ni);
    }
  }

  private wakeAt(ref: number, at: number): void {
    const timer = this.heap.get(ref);
    if (timer !== undefined && timer[1] <= at) {
      return; // 已安排在 at 或更早
    }
    this.heap.push(ref, at, at);
  }

  private postEvent(ref: number, ev: E): void {
    this.appendInbox(ref, ev);
    this.next.put(ref);
  }

  private pokeRef(ref: number): void {
    this.next.put(ref);
  }

  private appendInbox(ref: number, ev: E): void {
    const cur = this.inbox.get(ref);
    if (cur === undefined) {
      this.inbox.set(ref, [ev]);
    } else {
      cur.push(ev);
    }
  }

  /**
   * 推进时钟一格并运行所有到期工作。到期定时器 unit 与 pending 外部输入组成初始 frontier；事件随后在
   * 同一 tick 内级联通过至多 maxSteps 个 superstep。比 maxSteps 更深的级联溢出到下个 tick。
   */
  tick(): void {
    const now = this.nowTick;
    this.ctx.now = now;

    // 1) 用到期定时器 + pending 外部输入 seed 初始 frontier。
    this.next.clear();
    while (this.heap.size() > 0) {
      const [, ref, , deadline] = this.heap.top();
      if (deadline > now) {
        break;
      }
      this.heap.pop();
      this.next.put(ref);
    }
    for (const ref of this.pending.raw()) {
      this.next.put(ref);
    }
    this.pending.clear();
    this.setFrontier(this.next.raw());

    // 2) superstep 级联。
    for (let step = 0; step < this.maxSteps && this.frontier.length > 0; step++) {
      // wave 内确定性顺序，与堆/post 顺序无关。
      this.frontier.sort((a, b) => a - b);

      // 在任何 think 运行前，快照每个 frontier unit 的事件，使本 wave 内投递的事件只在下个 wave 可见。
      this.batch.length = 0;
      for (const ref of this.frontier) {
        const ev = this.inbox.get(ref) ?? [];
        this.inbox.delete(ref);
        this.batch.push(ev);
      }

      this.next.clear();
      for (let i = 0; i < this.frontier.length; i++) {
        const ref = this.frontier[i];
        const u = this.lookup(ref);
        if (u === undefined) {
          continue; // unit 已 despawn；其快照事件被丢弃
        }
        // think 的返回值是 unit 权威的下次 deadline，故覆盖那条唯一的堆条目（不同于外部 schedule 的最小
        // 合并）。delay > 0 安排严格未来的 tick；delay <= 0 取消既有定时器使其真正睡眠；同 tick 重新
        // think 只能通过 post/poke。
        const delay = u.think(this.ctx, this.batch[i]);
        if (delay > 0) {
          const at = now + delay;
          this.heap.push(ref, at, at);
        } else {
          const timer = this.heap.get(ref);
          if (timer !== undefined) {
            this.heap.remove(timer[0]);
          }
        }
      }
      this.batch.length = 0; // 释放事件切片引用，助 GC（对应 Go clear(sc.batch)）
      this.setFrontier(this.next.raw());
    }

    // 3) 溢出：超过上限后仍排队的工作溢出到下个 tick。它们的事件仍在 inbox，从 pending 重新 seed。
    if (this.frontier.length > 0) {
      this.overflowCount += this.frontier.length;
      for (const ref of this.frontier) {
        this.pending.put(ref);
      }
    }
    this.frontier.length = 0;

    this.nowTick++;
  }

  /** 把 frontier 重置为 refs 的副本（对应 Go 的 `append(sc.frontier[:0], refs...)`）。 */
  private setFrontier(refs: readonly number[]): void {
    this.frontier.length = 0;
    for (const r of refs) {
      this.frontier.push(r);
    }
  }
}

/** 对应 Go 包函数 `NewScheduler`，便于类型推断的工厂。 */
export function newScheduler<W, E, U extends Unit<W, E>>(
  world: W,
  lookup: (ref: number) => U | undefined,
  maxSteps = 0,
): Scheduler<W, E, U> {
  return new Scheduler<W, E, U>(world, lookup, maxSteps);
}
