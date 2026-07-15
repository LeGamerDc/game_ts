import type { GameOptions, HexTile, UnitInit, UnitSnapshot } from './types';

/**
 * Cocos 驱动的游戏模拟入口。
 *
 * 当前骨架负责输入校验、初始单位快照和绝对时间生命周期；移动、战斗与单位状态机将在此边界内增量实现。
 */
export class Game<C = unknown> {
  readonly map: GameOptions<C>['map'];
  readonly config: C;

  private readonly ntf: GameOptions<C>['ntf'];
  private readonly unitList: readonly UnitSnapshot[];
  private readonly unitById = new Map<number, UnitSnapshot>();

  private startedValue = false;
  private nowValue = 0;

  constructor(options: GameOptions<C>) {
    this.map = options.map;
    this.config = options.config;
    this.ntf = options.ntf;
    this.unitList = Object.freeze(this.prepareUnits(options.units));
  }

  /** 游戏是否已经由首次 tick(0) 启动。 */
  started(): boolean {
    return this.startedValue;
  }

  /** 最近一次被接受的绝对游戏时间；启动前为 0。 */
  now(): number {
    return this.nowValue;
  }

  /** 按 id 查询只读单位快照。 */
  unit(id: number): UnitSnapshot | undefined {
    return this.unitById.get(id);
  }

  /** 按初始确定性顺序返回单位快照。 */
  units(): readonly UnitSnapshot[] {
    return this.unitList;
  }

  /**
   * 把模拟推进到相对游戏开始的绝对毫秒时间。首次调用必须是 0，之后时间只能单调不减。
   */
  tick(now: number): void {
    assertNow(now);

    if (!this.startedValue) {
      if (now !== 0) {
        throw new RangeError(`Game.tick: first tick must be 0, got ${now}`);
      }
      this.startedValue = true;
      for (const unit of this.unitList) {
        this.ntf.onCreate({ now: 0, unit });
      }
      return;
    }

    if (now < this.nowValue) {
      throw new RangeError(`Game.tick: time cannot move backwards (${this.nowValue} -> ${now})`);
    }
    this.nowValue = now;
  }

  private prepareUnits(units: readonly UnitInit[]): UnitSnapshot[] {
    const out: UnitSnapshot[] = [];
    const occupied = new Set<string>();

    for (const init of units) {
      assertId(init.id, 'unit id');
      assertId(init.configId, `unit ${init.id} configId`);
      assertId(init.campId, `unit ${init.id} campId`);
      assertTile(init.tile, `unit ${init.id} tile`);

      if (this.unitById.has(init.id)) {
        throw new Error(`Game: duplicate unit id ${init.id}`);
      }
      const tileKey = key(init.tile);
      if (occupied.has(tileKey)) {
        throw new Error(`Game: duplicate initial tile (${init.tile.x}, ${init.tile.y})`);
      }
      if (!this.map.available(init.tile.x, init.tile.y)) {
        throw new RangeError(`Game: unit ${init.id} starts on unavailable tile (${init.tile.x}, ${init.tile.y})`);
      }

      const tile = Object.freeze({ x: init.tile.x, y: init.tile.y });
      const snapshot = Object.freeze({
        id: init.id,
        configId: init.configId,
        campId: init.campId,
        tile,
      });
      this.unitById.set(snapshot.id, snapshot);
      occupied.add(tileKey);
      out.push(snapshot);
    }

    return out;
  }
}

function assertNow(now: number): void {
  if (!Number.isFinite(now) || now < 0) {
    throw new RangeError(`Game.tick: expected a finite non-negative time, got ${now}`);
  }
}

function assertId(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Game: ${name} must be a non-negative safe integer, got ${value}`);
  }
}

function assertTile(tile: HexTile, name: string): void {
  if (!Number.isInteger(tile.x) || !Number.isInteger(tile.y)) {
    throw new RangeError(`Game: ${name} must use integer coordinates, got (${tile.x}, ${tile.y})`);
  }
}

function key(tile: HexTile): string {
  return `${tile.x},${tile.y}`;
}
