// 移植自 lib 包的公共原语。见 docs/decision.md §9。

/** JS Map / `===` 能按值比较的 key 类型（不支持对象 key）。见 decision.md §9。 */
export type MapKey = string | number;

/**
 * 可排序类型（堆序），用 `<` / `<=` 比较。见 decision.md §9。
 *
 * 收窄为 `number`（Go 是 `cmp.Ordered`，含 string）：实际用途（优先级/deadline）都是数值；
 * 且 JS 字符串比较是 UTF-16 code unit、Go 是字节序，非 ASCII 下堆顶会不同——收窄以规避该跨语言陷阱。
 */
export type Ordered = number;
