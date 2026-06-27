# game-ts

selected Go game libraries（`github.com/legamerdc/game`）的 TypeScript 移植，供 Cocos 游戏客户端使用。

## 已移植模块

| 模块 | 来源（Go） | 内容 |
|------|-----------|------|
| `src/lib` | `lib/` | 通用数据结构：`Field`、`IndexMap`、`IndexSet`、`ArrayMap`、`HeapArrayMap`、`HeapIndexMap`、`TypeMap`、`Proxy` |
| `src/tag` | `tag/` | 层级标签系统：`DB`、`Query`/`Expr`、`Tag` |
| `src/sched/ser` | `sched/ser/` | 单线程 tick 调度器：`Scheduler`、`Ctx`、`Unit` |
| `src/bt` | `bt/` | 行为树：`Node`、`Root`、装饰器/分支节点、`Blackboard` |
| `src/pathfinding/hex` | `pathfinding/groute/hex` | hex grid JPS 寻路：`WorkSpace`、`LocalHexMap`、坐标/距离工具 |

## 开发

```bash
npm install
npm test          # 运行 vitest 测试
npm run typecheck # tsc --noEmit 类型检查
npm run build     # 输出 dist/
```

## 与 Go 版本的语义差异

TS/JS 与 Go 在整数类型、指针、多返回值等方面存在语言级差异，移植时做的取舍记录在
[`docs/decision.md`](docs/decision.md)。review 时请优先核对该文档。
