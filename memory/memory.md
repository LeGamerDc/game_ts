# Project Memory

## Current Focus

`src/game` 的模拟入口和 Cocos 通知边界已建立；下一阶段可从单位状态机、玩家命令或首批移动/战斗规则中
选择一条主线继续。

## Latest State

- 项目处于首个可用版本阶段，当前已覆盖通用数据结构、标签、串行调度、行为树和六边形寻路等模块域。
- 已新增 `src/game` 基础骨架：`Game` 接收地图、泛型配置、初始单位和 `GameNtf`，由 Cocos 以绝对毫秒
  `tick(now)` 驱动。
- `docs/game-design.md` 记录游戏模拟职责、初始化生命周期、通知边界和待设计问题。
- 已有正式移植决策文档；memory 只维护当前上下文，不重复其中的详细语义。
- 项目协作规范与三文件 memory schema 已完成初始化。

## Confirmed Decisions

- TypeScript API 可以采用生态惯例，但行为差异必须显式记录并测试。
- 源码与测试描述当前行为，Go 源仓库和移植决策文档描述对齐目标与允许的差异。
- 项目记忆采用 `memory.md`、`tasks.md`、`todo.md` 三文件结构，暂不增加更多分类。
- 设计想法先作为开放问题记录；确认后进入正式决策或设计文档。
- 游戏模拟与 Cocos 表现分离；`GameNtf` 是模拟主动通知表现的边界，通知载荷不持有 Cocos 对象。
- `Game` 构造无通知副作用，首次 `tick(0)` 启动并按初始列表顺序发出创建通知，后续时间单调不减。
- 玩家和 NPC 单位优先使用简单显式状态机驱动，`bt` 不作为默认依赖。

## Open Questions

- 各已移植模块对应的 Go upstream 基线尚未形成统一记录。
- 玩家命令输入、单位状态机、移动冲突和首批战斗规则尚未设计。
- `Game.tick` 内部的固定步长、事件驱动、长帧追赶策略尚未确定。
- 伤害、死亡、胜负、回放等事件及通知载荷尚未定义。
- 包发布入口、版本策略和兼容性承诺仍需在正式发布前确认。
- 是否引入统一格式化和静态检查工具尚未决定。

## Relevant Files

- `README.md`
- `docs/decision.md`
- `docs/game-design.md`
- `package.json`
- `src/index.ts`
- `src/game/`
- `memory/tasks.md`
- `memory/todo.md`

## Should

- 优先保持跨语言语义清晰、可验证。
- 让 memory 反映当前事实，并保持短小可信。
- 在扩大范围或改变公共语义前先明确设计意图。

## Don'ts

- 不把 memory 当作代码、日志或讨论记录的存档。
- 不在缺少记录和测试的情况下引入隐式语义差异。
- 不手工维护生成产物。
