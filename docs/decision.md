# Go → TypeScript 移植决策记录

本文件记录把 `github.com/legamerdc/game` 中的 `lib`、`tag`、`sched/ser`、`bt` 移植到
TypeScript 时，因 Go 与 TS/JS 语言设计不同而做出的语义取舍。每条决策包含：**Go 行为** /
**TS 选择** / **理由与风险**。review 时请优先核对本文件。

> 约定：✅ 表示语义等价；⚠️ 表示语义有差异（需关注）；🔶 表示 API 形状变化但行为等价。

---

## 0. 工具链与项目结构

- **语言/构建**：TypeScript（`strict: true`），ESM 模块，无运行时依赖（纯算法/数据结构）。
- **测试**：[vitest](https://vitest.dev/)。测试与源码同目录、`*.test.ts` 命名（对应 Go 的 `_test.go` 同包惯例）。
- **目录**：`src/lib`、`src/tag`、`src/sched/ser`、`src/bt`，与 Go 的包结构一一对应。
- **导入**：相对路径、无扩展名（Cocos / bundler 惯例）。
- **`noUncheckedIndexedAccess`**：保持关闭（默认）。这些数据结构大量按下标访问内部数组，
  Go 的 `slice[i]` 不会返回"可能 undefined"，开启该选项会让移植代码充斥非必要的断言且偏离原义。
  代价：下标越界在 TS 里返回 `undefined` 而非 panic（与 Go 不同，见 §7）。

---

## 1. 命名约定 🔶

| Go | TS |
|----|----|
| 类型 / 结构体 `IndexMap` | 类 `IndexMap`（PascalCase 保留）|
| 导出方法 `Get` / `Put` / `Iter` | 方法 `get` / `put` / `iter`（camelCase）|
| 构造函数 `NewSelector` / `NewQuery` | 工厂函数 `newSelector` / `newQuery`（camelCase）|
| 包级常量 `TaskRunning` | `const TaskRunning`（保留，近似 enum 成员）|
| 文件 `heapindexmap.go` | `heap-index-map.ts`（kebab-case）|

**理由**：使用者将在 Cocos/TS 项目里调用，camelCase 方法是 TS 生态惯例。类型名保留 PascalCase
以便与 Go 对照。**风险**：与 Go 源码做 1:1 文本对照时需注意大小写。

---

## 2. 整数类型 ⚠️（最重要）

Go 有 `int/int32/int64/uint8/uint16/uint64` 等多种定宽整数；JS 只有 `number`（IEEE-754
double，可精确表示 ±2^53-1 范围内的整数）和 `bigint`。

**决策：所有整数类型统一映射为 `number`，不引入 `bigint`。**

逐类型说明：

| Go 类型 | 用途 | TS | 风险 |
|---------|------|----|------|
| `int` / `int32` | 下标、计数、枚举、`MaxLoop`/`Require`、`NodeType`/`TaskStatus`/`CountMode`/`Kind` | `number` | ✅ 远小于 2^53 |
| `int16` / `uint8` | tag 引用计数、`exprOp` | `number` | ✅ |
| `uint16` | tag `Key`（0..65535）| `number` | ✅ |
| `int64` | `Field.vi`、`TypeMap` id、scheduler `now/delay/deadline`、`Ctx.Now` | `number` | ⚠️ 见下 |
| `uint64` | scheduler `ref` / `Unit.ID` | `number` | ⚠️ 见下 |

**⚠️ 精度风险**：`int64`/`uint64` 超过 `Number.MAX_SAFE_INTEGER`（2^53-1 ≈ 9.0e15）后会丢精度。
对本库的实际用途（tick 计数、entity id、ref）：
- tick：即便每秒 60 tick，2^53 也够用约 470 万年，无风险。
- entity id / ref：只要 id 分配维持在 < 2^53（约 9×10^15），无风险。**建议使用方用自增 id 或
  控制在该范围内**；若确需完整 64 位 id，应改用 `bigint` 或字符串 id（本库未采用，以保持算术与
  Map key 的人体工学）。

**不采用 `bigint` 的理由**：bigint 不能与 number 混算、不能直接做 `Math.min`、作为 Map key 也更
笨重，会显著降低这些热点数据结构的易用性与性能，而游戏客户端几乎不会触及 2^53 边界。

**未模拟定宽回绕**：Go 里 `int32(x)` 溢出会回绕，TS 的 `number` 不会。构造器（如 `Field.int32`）
**不**做 `x | 0` 截断，调用方需自行保证传入范围。理由：游戏逻辑里这些值天然在范围内，截断反而
会掩盖 bug。

---

## 3. 浮点类型 ⚠️

| Go | TS | 说明 |
|----|----|------|
| `float64` | `number` | ✅ 完全等价 |
| `float32` | `number` + `Math.fround()` | ⚠️ 见下 |

Go `float32` 只有 32 位精度。`Field`（v.go）在存 `Float32(v)` 时用 `math.Float32bits` 截断到
32 位。TS 没有 float32，在**存入 Float32 字段时调用 `Math.fround(v)`** 模拟该精度损失，使
`Field.float32()` 的结果与 Go 一致。其它场景（无显式 float32 语义）直接用 `number`。

---

## 4. `Field`（v.go）的内部表示 ⚠️

**Go**：用 `vi int64` 一个字段承载所有数值——整数直接存，浮点用 `Float32bits/Float64bits` 把位
模式塞进 `vi`；取出时再 `Float32frombits` 还原。`va any` 存任意对象。

**TS**：不做位重解释，直接用一个 `number` 字段 `vi` 存"语义值"（浮点就存浮点本身），另一个
`va: unknown` 存对象，`kind` 标签决定解释方式。

- 外部 API（`int32()/int64()/float32()/float64()/bool()` 各自对哪些 `kind` 返回值、以及
  跨类型转换规则）与 Go **逐分支对齐**，但返回形状改为 TS 惯用的 `T | undefined`。例如
  `Field.float64()` 对 `Float32` 字段返回 `float32value`，对 `Int32/Int64` 返回 `number`，其余
  返回 `undefined`。
- `Float32(v)` 存 `Math.fround(v)`（§3）。
- ✅ 净效果：对使用者完全等价，仅内部不再做 bit-cast（TS 无此必要）。

**⚠️ `TakeAny<T>`**：Go 的 `f.va.(T)` 会在运行时校验动态类型是否为 `T`。TS 擦除泛型，**无法在
运行时校验 `T`**。移植版 `takeAny<T>(f)`：当 `kind === Any` 时直接把 `va` 当作 `T` 返回
（返回类型 `T | undefined`），不做类型校验，由调用方负责类型正确。需要校验时请在外部用类型守卫。
`Field` 保留为 `lib/v.go` 的兼容层；BT 不再以它作为默认状态存储格式。

---

## 5. 多返回值 / 缺失值 🔶

Go 的多返回值按 TS/JS 惯例重新设计：正常的"缺失/不匹配"返回 `undefined`，需要携带多个命中值时
返回元组。`strict: true` 已开启，`undefined` 会被类型系统显式追踪。

| Go | TS |
|----|----|
| `Get(k) (int, V)`（容器需暴露数据下标） | `get(k): [number, V] \| undefined` |
| `Get(id) (V, bool)`（TypeMap）| `get(id): V \| undefined` + `has(id): boolean` |
| `Lookup(s) (Key, bool)` | `lookup(s): Key \| undefined` |
| `Field.Int32() (number, bool)` | `int32(): number \| undefined` |
| `Top() (i, k, v, s)` | `top(): [number, K, V, S]` |

若 `undefined` 本身是合法存储值，调用方用 `has()` 区分"存在但值为 undefined"与"不存在"。对于
`ArrayMap`/`IndexMap`/`Heap*Map`，`get` 命中时返回的是元组对象，因此即使 `V` 是 `undefined`，
也能通过 `found !== undefined` 区分命中。**"error 模式"仍改为抛异常**（见 §8）。

---

## 6. 指针 `*V` 返回（`GetP` / `Place`）⚠️🔶

**Go**：`GetP`/`Place` 返回指向底层 slice 元素的 `*V`，调用方可原地改写（如 tag.go 里 `*pv++`）。
JS 无法对数组元素或基本类型取指针；对象值本身已经按引用传递。

**TS 选择**：不提供 `Ptr<V>` / `getP()`。

- 对象值：`const found = map.get(k); if (found) found[1].field = x;`，直接修改对象字段。
- primitive 值：通过命中下标整体替换，例如 `const found = map.get(k); if (found) map.setAt(found[0], found[1] + 1);`。
- `TypeMap.Place` 改为 `ensure(id, make)`：缺失时由调用方提供工厂创建初值，返回保存后的值。

这样 API 不再引入 Go 指针失效规则，也避免了每次 `getP` 分配访问器对象。

---

## 7. 越界 / panic / assert ⚠️

- Go `panic(...)` → `throw new Error(...)`。✅
- `_assert(x)` → `assert(x)`（条件不成立时 throw）。✅
- **下标越界**：Go slice 越界 panic；TS 数组越界返回 `undefined`，写越界会扩展数组。移植代码
  保持与 Go 相同的访问模式，正常路径不会越界。对于公开的 index-taking API（如 `setAt`/`remove`/
  `update`，以及堆的空 `top`/`pop`），TS 版显式抛 `RangeError`，避免非法调用悄悄写出稀疏数组或破坏
  索引结构。内部辅助函数仍依赖数据结构自身不变量。

---

## 8. 错误处理：`(T, error)` → 抛异常 🔶

Go 用 `(T, error)` 返回构造期错误（`Build`、`NewQueryExpr`、`NewQuery`、`normalize`）。

**TS 选择**：这些**构造期/编程期错误改为 `throw new Error(...)`**，而非元组返回。
- `Build(tags): DB`（标签非法或超过 65535 时 throw）。
- `newQueryExpr(db, root): Query` / `newQuery(...)`（`db` 为 null/undefined 时 throw）。

**理由**：构造失败是异常情况，抛异常更符合 TS 惯例，调用点也更干净。与 §5 的"缺失值"区分：
**正常的"不存在/不匹配"用 `undefined`，异常的"非法输入"用 throw**。

---

## 9. 泛型约束 ⚠️

| Go 约束 | TS 约束 | 说明 |
|---------|---------|------|
| `K comparable`（map key）| `K extends MapKey`（`= string \| number`）| ⚠️ 见下 |
| `S cmp.Ordered`（堆序）| `S extends number` | ⚠️ 收窄，见下 |
| `V any` | `V`（无约束）| ✅ |

**⚠️ `comparable` 收窄为 `string | number`**：Go 的 `comparable` 含结构体（按值比较）。JS 的 `Map`
对对象按引用比较、对基本类型按值比较；`ArrayMap` 用 `===` 比较 key。本库所有实例化处 key 都是
基本类型（`string`/`number`/各种 int），故约束为 `string | number` 以保证"按值比较"语义正确。
若使用方传入对象作 key，引用相等语义将与 Go 的值相等不同——**不支持对象 key**。

**⚠️ `cmp.Ordered` 收窄为 `number`**：Go 的 `cmp.Ordered` 含 string。但 (1) 堆排序键的实际用途
（优先级、deadline）都是数值；(2) JS 字符串比较是 UTF-16 code unit 序，Go 是字节序，非 ASCII / 代理
对场景下两者堆顶不同——这是一个隐蔽的跨语言不一致。故把排序键 `S` 收窄为 `number` 以彻底规避。
（key `K` 仍可为 string，因为 string key 只比相等、不比大小，无此问题。）

**⚠️ 不支持 `NaN` 作为 number key**：JS `Map` 按 SameValueZero 认为 `NaN === NaN`（可查回），而 Go 的
float `NaN` key 无法按相等查回——语义相反。本库 key 语义都是整数 id，不会出现 `NaN`；请勿用 `NaN` 作 key。

---

## 10. slice 容量 / `clear` / `Reserve` 🔶

- **`clear(slice)` + reslice 到 `[:0]`**：Go 这样做是为释放元素引用（助 GC）同时保留底层容量。
  JS 数组 `arr.length = 0` 既清空又释放引用，故统一用 `arr.length = 0`。✅ 行为等价。
- **`clear(map)`** → `map.clear()`。✅
- **`Reserve(n)` / `slices.Grow`**：JS 数组无"容量"概念，`reserve` 默认实现为 **no-op**（保留方法以
  维持 API 形状）。⚠️ 无预分配优化，但语义无影响。**例外**：`HeapIndexMap.reserve` 对应 Go 的
  `make([]T, 0, n)`，Go 那里会**重置容器为空**，故 TS 版同样重置（非 no-op）——与 Go 一致。
- **swap-remove**：`a[i]=a[n]; a=a[:n]` → `a[i]=a[n]; a.length=n`（或 `a.pop()`）。✅
- Go 删除前把腾空槽位赋零值（助 GC）的写法，在 TS 中等价为缩短数组长度时自动释放，无需显式赋零。

---

## 11. 值语义 vs 引用语义 ⚠️

Go 结构体是值类型（赋值/传参拷贝）；TS 对象是引用。

- 数据结构（`IndexMap` 等，Go 用指针接收者）→ TS **类**，引用语义，行为一致。✅
- `Field`、`Query`/`Expr` 在 Go 里按值传递但**构造后不可变**，TS 用引用传递不影响结果。✅
  - 注意：`Tag.match(q)` Go 按值收 `Query` 再 `eval(&q.root)`，eval 不改 `q`，TS 引用传递安全。
- scheduler `Ctx` 复用单实例 → TS 单个类实例复用。✅

---

## 12. 接口与类型断言（bt）⚠️

- Go interface → TS interface。✅
- **类型断言** `v.(EventTask[C,E])`（判断 `v` 是否实现 `OnEvent`）→ TS 用**鸭子类型守卫**：
  `isEventTask(v)` 检查 `typeof (v as any).onEvent === 'function'`。⚠️ 与 Go 的静态接口满足不同，
  靠方法存在性判断，但对本库的封闭实现集是等价的。
- bt 的执行栈在 Go 里是 interface 值组成的侵入式链表（`Parent()/SetParent()`）。TS 用相同的侵入式
  链表（节点对象持有 `parent` 引用），`Root.stk` 持栈顶。✅
- `TaskCreator` / `Guard` / `Revise` 等函数类型 → TS 函数类型。✅
- **`bt/blackboard` 不移植为公共 API**：Go 版默认 Blackboard 依赖 `Field` 的动态数值/any 包装；TS 里
  业务上下文本来可以直接持有字段、`Map<string, unknown>`、ECS 查询句柄等。BT 的 `Ctx` 只要求 `now()`，
  guard/task 通过用户自定义上下文读取状态。若只需要数值黑板，使用方可直接用 `Map<string, number>`；
  若需要混合值，使用 `Map<string, unknown>` 并在业务边界做类型守卫即可。

---

## 13. 其它逐模块决策

- **`tag.Build(iter.Seq[string])`** → `build(tags: Iterable<string>)`。Go 的 pull 迭代器映射为 TS
  `Iterable`（数组、Set、generator 均可）。✅ 惯用且等价。
  - 🔶 运行时拦截裸 `string`：`string` 自身可迭代（按字符），`build('a.b')` 是误用，故 `build` 显式抛错。
  - ⚠️ **tag 字符串须为 ASCII（重要）**：Go 按 UTF-8 字节做 `ToLower`/切片/排序，TS 按 UTF-16 code unit。
    对 ASCII 标识符二者一致；对非 ASCII，规范化字符串与**排序后的 id 分配可能与 Go 不同**。若客户端(TS)
    与服务端(Go) 需要**共享同一套 tag id**（DB 的确定性 id 依赖排序），务必只用 ASCII 标签，否则会出现
    静默的 id 错位。本库不强制 ASCII（保留 Unicode 自由），但跨端场景请遵守此约束。
- **`tag.NewQuery`** 🔶：Go 用 nil slice 表示"无此子句"；TS 版 `newQuery(d, all?, none?, some?)` 把
  `undefined`/`null`/空数组都当作"省略该子句"，更贴近 Go 的 nil 容忍。`newQueryExpr` 的 `null` DB 仍抛错。
- **`Rand` 接口**：Go 仅要求 `Shuffle(n, swap)`。TS：`interface Rand { shuffle(n, swap): void }`。
  使用方注入可复现的 RNG（lockstep/replay 需要）。✅ 不依赖全局随机源。
- **`TypeMap.Place` → `ensure(id, make)`** ⚠️🔶：Go 的 `Place` 新建槽位时填 V 的**类型化零值**；
  TS 无此能力，因此缺失时必须由调用方提供 `make` 工厂。对象值返回后可直接改字段；primitive 值若要
  替换，使用 `insert(id, v)`。
- **`jsonproxy.go`（Proxy）不移植** ⚠️：Go 版依赖 `reflect.TypeFor[T]` 与 `UnmarshalJSON` 钩子，把 JSON
  里的 id 自动解析为已注册指针。TS/Cocos 侧通常直接 `JSON.parse` 后在业务反序列化流程里显式 resolve
  引用；强行保留全局 proxy registry 反而会引入生命周期、热重载和 token 碰撞问题。此仓库不提供 Proxy
  抽象。
- **`IndexSet.raw()`** 🔶：Go `Raw()` 返回可变底层 slice；TS 返回 `readonly K[]`（运行时仍是同一数组，
  只是类型更窄、防止误改）。调用方只读使用，等价。
- **`sched/ser` 调度器** ⚠️🔶：
  - `ref`(uint64)/`delay`/`now`(int64) 全部映射为 `number`，入口**不做运行时校验**（NaN/小数/超过 2^53）。
    沿用 §2 的整数约定：调用方须保证 ref 为安全整数 id、delay 为整数 tick。跨 Go/TS lockstep 时尤其注意。
  - Go `inbox` map miss 得到 `nil []E`，TS 统一传**空数组 `[]`**给 `think` 的 events。对 `events.length`
    语义等价；若你的 unit 曾区分 `nil` 与空 slice，这是有意差异（TS 永远是空数组）。
  - think 返回值是**权威**的：覆盖该 unit 唯一的堆条目（可提前也可推后）；而外部 `schedule` 是**最小合并**
    （只提前不推后）。二者区别有测试钉住。
- **`pathfinding/hex`** 🔶⚠️：
  - Go 的 `Solve(sx, sy, ex, ey) ([]PathGrid, bool)` → TS 的 `solve(sx, sy, ex, ey): PathGrid[] | undefined`，
    沿用 §5：找不到路径返回 `undefined`。
  - Go 的 `grid.Local` 是 16x16 block 存储并作为 `*grid.Local` 直接绑定；TS 版把求解器依赖收窄为
    `HexWalkableMap.available(x, y): boolean`，并提供 `LocalHexMap` 作为默认/测试地图实现。游戏侧可以直接
    用自己的地图适配这个接口，无需复制 block 存储。
  - Go 版没有显式检查起点可通行；TS 版在 `solve` 开始时检查起点和终点，任一不可通行即返回
    `undefined`。终点不可通行与 Go 实际效果一致；起点不可通行是有意收紧，避免从 blocked cell 出发的
    路径语义不清。

---

## 14. 测试策略

- 用 vitest 覆盖每个数据结构/算法的核心行为与边界，**对照 Go `_test.go` 的断言**移植关键用例，
  并补充 TS 特有差异点（如 `undefined` 缺失语义、对象引用修改、`fround` 精度、抛异常路径）的测试。
- 不追求 1:1 行号对照，追求**行为对齐**。

---

## 变更记录

- 初版：建立上述全部决策。
- TS API 人体工学调整：删除 `Ptr/getP/place`，正常缺失统一返回 `undefined`；容器 `get` 命中时返回
  `[index, value]`，primitive 槽位替换使用 `setAt`/`insert`，`TypeMap.place` 改为 `ensure`。
- TS API 二次收敛：公开 index-taking API 对非法下标抛 `RangeError`；移除 TS 侧作用不大的 `Proxy` 与
  `bt/blackboard` 公共抽象，BT 使用方通过自定义 `Ctx` 管理状态。
- 经 codex 逐模块 review 后的细化：
  - lib：`Ordered` 由 `number | string` 收窄为 `number`（§9，规避 UTF-16/字节序差异）；补 NaN key、
    `HeapIndexMap.reserve` 重置例外、`TypeMap.get` 零值等说明；
    所有 `iter` 进入循环时固定长度以贴近 Go range 语义。
  - tag：`DB.valid` 增加整数/范围校验（§13，因 `Key=number` 失去 uint16 保证）；`build` 拦截裸 string；
    `Expr`/`Query` 改 readonly 不可变 + `new Query()` 默认 False root；`newQuery` 接受 null/空子句；
    强化 ASCII / 客户端-服务端 id 一致性警告。
  - sched/ser：补"think 返回权威覆盖 vs schedule 最小合并""batch 在 wave 内 think 前统一快照"等测试；
    记录 ref/delay 安全整数约定与 nil-slice→空数组差异。
  - bt：见对应 review 结论（最复杂模块，逐项核对栈语义/reactive/parallel）。
