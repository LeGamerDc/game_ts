import type { HexWalkableMap } from '../pathfinding/hex';
import type { GameNtf } from './notification';

/** 模拟内的单位、配置与阵营 id 均使用安全整数。 */
export type UnitId = number;
export type UnitConfigId = number;
export type CampId = number;
export type SkillId = number;

/** 与 pathfinding/hex 一致的 even-r offset 六边形 tile 坐标。 */
export interface HexTile {
  readonly x: number;
  readonly y: number;
}

/**
 * 游戏地图当前只依赖可通行查询；具体地图存储可以由 Cocos 或游戏配置层适配。
 * 动态单位占位由 Game 维护，不应混入地形的 available 结果。
 */
export interface GameMap extends HexWalkableMap {}

/** 创建 Game 时声明的初始单位。 */
export interface UnitInit {
  readonly id: UnitId;
  readonly configId: UnitConfigId;
  readonly campId: CampId;
  readonly tile: HexTile;
}

/** 可安全传给表现层的只读单位快照；后续会按实际表现需求增补字段。 */
export interface UnitSnapshot extends UnitInit {}

/** Game 的构造参数。配置 C 的具体结构由上层游戏定义。 */
export interface GameOptions<C> {
  readonly map: GameMap;
  readonly config: C;
  readonly units: readonly UnitInit[];
  readonly ntf: GameNtf;
}
