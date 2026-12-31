# 系统架构与指标算法说明

本文档说明 CodeLens 的整体分层设计、静态分析指标的计算口径、可视化布局策略、报告导出管线以及服务端 AI 解释接口规范。

---

## 1. 系统分层

1. **本地分析层（`codelens-agent.mjs`）**
   - 独立运行在开发者本机，遍历项目文件并忽略构建产物与依赖缓存。
   - 针对 JS/TS/React 与 Python 解析函数定义、参数数、导出符号、相对/模块导入语句。
   - 基于 `fs.watch` 递归监听变动并做 280ms 防抖，重新计算指标与循环依赖后广播增量事件。
2. **前端可视化层（React 19 + TypeScript + Tailwind CSS v4）**
   - 统一数据源模型 `ProjectSnapshot`，无缝支持「内置演示快照」「离线 JSON 导入」「本地 Agent WebSocket 实时流」。
   - 前端在接收快照时统一调用 `recomputeSnapshot()`，校验依赖边有效性并重算扇入/扇出、风险分级统计与循环依赖分组，保证跨来源数据口径一致。
   - 全部核心图表（依赖关系图谱、嵌套矩形树图热力图）均采用原生矢量 SVG 渲染，保证交互流畅且导出无损。
3. **服务端代理层（`server.ts`，Express + Vite 中间件）**
   - 开发模式挂载 Vite 中间件（在预览环境下禁用 HMR 与无效 `@vite/client` WebSocket 尝试）。
   - 生产模式静态托管 `dist/` 目录并处理 SPA 回退。
   - 对外提供 `GET /api/health` 与 `POST /api/explain`（SSE 流式调用服务端 `@google/genai` Interactions API，默认模型 `gemini-helium`，`store: false` 不留存代码内容）。

---

## 2. 静态分析指标口径

### 2.1 文件与函数基础统计

- **体积（Bytes）**：文件实际字节数，格式化为 `B / KB / MB`。
- **有效代码行（codeLines）**：剔除空行与单行/块注释后的行数（Python 识别 `#` 注释；JS/TS 识别 `//` 与 `/* ... */`）。
- **函数识别**：
  - JS/TS/React：识别 `function` 声明、箭头函数变量赋值、类方法；在 `.tsx` / `.jsx` 中首字母大写且含 JSX 标签的函数识别为 `React 组件`。
  - Python：识别 `def` 与 `async def`，自动排除 `self` 与 `cls` 计入参数数量，按缩进层级推断函数结束行号。

### 2.2 圈复杂度（Cyclomatic Complexity）

- 初始基础值为 `1`。
- **JS/TS**：先剥离注释与字符串字面量，再累计分支决策关键字/运算符：`if`、`else if`、`for`、`while`、`case`、`catch`、`&&`、`||`、`??`、三元 `?`。
- **Python**：累计 `if`、`elif`、`for`、`while`、`except`、`with`、`and`、`or`。
- **文件级复杂度**：若文件存在已识别函数，取其函数复杂度之和；否则对全文直接估算。
- **风险分级**：
  - 低复杂度：`1–9`（绿色 `#16A34A`）
  - 中等复杂度：`10–19`（琥珀 `#D97706`）
  - 高复杂度：`>= 20`（绯红 `#DC2626`）

### 2.3 嵌套深度与维护性指数估算

- **嵌套深度（nestingDepth）**：JS/TS 按花括号 `{}` 平衡深度统计，Python 按 4 空格缩进级别估算，上限截断为 `12`。
- **维护性指数估算（maintainability，区间 `10–100`）**：
  ```text
  maintainability = clamp(10, 100, round(100 - complexity * 1.15 - ln(max(1, codeLines)) * 3.8 - nestingDepth * 2.2))
  ```

### 2.4 耦合度与影响面

- **扇入（fanIn）**：有多少内部文件依赖了当前文件（衡量修改波及面）。
- **扇出（fanOut）**：当前文件依赖了多少内部文件（衡量职责分散度）。
- **变动波及下游（impactedFiles）**：当文件发生修改时，在反向依赖图上执行 BFS，得到所有直接或传递依赖该文件的文件列表。

### 2.5 循环依赖检测（Tarjan SCC）

采用 Tarjan 强连通分量算法遍历全部内部依赖边：
- 当某个强连通分量节点数 `> 1` 时，判定为一组循环依赖环路。
- 按有向邻接关系对环路内节点排序，并将环路内部所有边标记为 `isCircular: true`，在图谱中以红色虚线高亮。

---

## 3. 可视化布局与导出策略

- **依赖关系图谱**：
  - **分层视图**：从入度为 0 的入口节点出发做有向层级分配（最大 7 层），同一层级内按目录与复杂度排序，首帧即保持清晰稳定布局。
  - **目录分列**：按目录分组纵向排列，适合检查跨目录依赖。
  - **SVG 导出**：克隆当前矢量 SVG DOM 节点并补全 `xmlns` 后序列化为 `.svg` 下载。
- **复杂度热力图**：
  - 采用二分平衡矩形树图（Binary Balanced Treemap）算法，先划分目录容器，再在目录内部按面积权重划分文件块。
- **PDF 报告导出**：
  - 在 `ExportReportModal` 中组合汇总 KPI、内联矢量拓扑图、内联矢量热力图、循环依赖列表与热点明细表，通过专用 `@media print` 样式调用浏览器原生 PDF 打印引擎，确保中文排版清晰且矢量图表无损缩放。

---

## 4. 服务端接口文档

### `GET /api/health`

返回服务存活状态及是否已配置 `GEMINI_API_KEY`（不泄露密钥本身）：

```json
{
  "status": "ok",
  "hasGeminiKey": true
}
```

### `POST /api/explain`

- **请求体**：JSON，类型为 `ExplainRequestPayload`，支持四种 `mode`：
  - `file`：文件职责、依赖影响面、风险点与重构建议
  - `function`：函数逻辑、复杂度成因与拆分建议
  - `cycle`：循环依赖成因、风险与 2 种解耦策略
  - `architecture`：整体架构分层、关键热点与优先重构路线图
- **响应格式**：`text/event-stream`（Server-Sent Events）
  - 文本增量：`data: {"type":"delta","text":"..."}`
  - 完成事件：`data: {"type":"done"}`
  - 错误事件：`data: {"type":"error","message":"..."}`
- **隐私策略**：每次调用均设置 `store: false`，服务端不持久化任何代码或分析对话。
