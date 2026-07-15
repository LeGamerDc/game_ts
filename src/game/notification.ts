import type { HexTile, SkillId, UnitId, UnitSnapshot } from './types';

/** 单位或地图 tile 目标。 */
export type CastTarget =
  | { readonly kind: 'unit'; readonly unitId: UnitId }
  | { readonly kind: 'tile'; readonly tile: HexTile };

export interface CreateNtf {
  readonly now: number;
  readonly unit: UnitSnapshot;
}

export interface MoveNtf {
  readonly now: number;
  readonly unitId: UnitId;
  readonly from: HexTile;
  readonly to: HexTile;
  readonly durationMs: number;
}

export interface AttackNtf {
  readonly now: number;
  readonly attackerId: UnitId;
  readonly targetId: UnitId;
}

export interface CastNtf {
  readonly now: number;
  readonly casterId: UnitId;
  readonly skillId: SkillId;
  readonly target: CastTarget;
}

/**
 * 游戏模拟向表现层发出的同步通知。实现方通常把这些值事件转换为 Cocos 动画或场景对象操作。
 */
export interface GameNtf {
  onCreate(ntf: CreateNtf): void;
  onMove(ntf: MoveNtf): void;
  onAttack(ntf: AttackNtf): void;
  onCast(ntf: CastNtf): void;
}
