# Todo

## Current Task

（无）

## Recently Completed

- [x] 明确六边形 tile 战斗场景与 `src/game` 的模拟职责。
- [x] 定义 `Game` 构造、首次 `tick(0)` 和单调绝对毫秒时间契约。
- [x] 定义 `GameNtf` 及 Create/Move/Attack/Cast 基础通知载荷。
- [x] 建立初始单位校验、快照、公共导出和生命周期测试。
- [x] 梳理项目目标、目录和现有文档职责。
- [x] 确定 `AGENTS.md` 的协作与维护规则。
- [x] 建立三文件 memory schema。
- [x] 复核新增文档的边界和一致性。

## Notes

- 游戏模拟的稳定设计记录在 `docs/game-design.md`，memory 只保留当前状态和下一步入口。
- 后续任务开始时整体改写 Current Task，不在此处累积详细实现日志。
