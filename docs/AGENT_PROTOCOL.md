# 本地 Agent 协议与使用手册

`codelens-agent.mjs` 是 CodeLens 提供的**零第三方依赖**独立 Node.js 分析代理脚本（仅依赖 Node.js 18+ 内置模块 `fs`、`path`、`http`、`crypto`、`url`）。它负责在开发者本机扫描代码、计算静态指标、监听文件系统变化，并通过标准 WebSocket 协议向 Web 仪表盘推送数据。

---

## 1. 获取与启动方式

- **方式 A（推荐，直接运行仓库预置脚本）**：在仓库根目录执行以下命令即可，**零依赖、不会触发 `npm install`**：
  ```bash
  bash start.sh agent --dir /path/to/your-project --port 4789
  # 或直接用 Node.js 启动（可拷贝到任意目录独立运行）
  node codelens-agent.mjs --dir /path/to/your-project --port 4789
  ```
- **方式 B（网页下载）**：在 Web 仪表盘进入 **「本地 Agent」** 页面，点击 **「下载 codelens-agent.mjs」**，然后运行 `node codelens-agent.mjs --dir /path/to/your-project --port 4789`。

> **重要提示**：`4789` 端口仅是 Agent 的 WebSocket 与健康检查接口，不是 Web 界面。请同时在另一个终端运行 `bash start.sh`，并在浏览器打开 **`http://localhost:3000`** 连接 `ws://127.0.0.1:4789`。

---

## 2. 命令行参数说明

| 参数 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `--dir <path>` | 当前目录 (`cwd`) | 需要分析与监听的目标项目根目录 |
| `--port <number>` | `4789` | WebSocket 与健康检查 HTTP 服务端口 |
| `--host <addr>` | `127.0.0.1` | 绑定地址（默认仅允许本机回环访问） |
| `--token <secret>` | 空（免密） | 可选访问令牌；配置后 WebSocket 需通过 `?token=<secret>` 连接 |
| `--export <file>` | 空 | 将分析快照写入指定 JSON 文件；未加 `--serve` 时导出后自动退出 |
| `--serve` | `false` | 与 `--export` 联用时，导出 JSON 后继续保持 WebSocket 监听服务 |
| `--no-read` | `false` | 禁用 `file:read` 按需代码片段读取能力，仅允许传输结构化元数据 |

### 常用示例

```bash
# 基本实时监听
node codelens-agent.mjs --dir ./my-app --port 4789

# 开启令牌校验并禁用源码读取
node codelens-agent.mjs --dir ./my-app --port 4789 --token dev-token-123 --no-read

# 仅导出离线快照报告
node codelens-agent.mjs --dir ./my-app --export ./report.json

# 导出快照后继续保持监听
node codelens-agent.mjs --dir ./my-app --export ./report.json --serve
```

---

## 3. 支持语言与默认忽略目录

- **支持扩展名**：`.ts`、`.tsx`、`.js`、`.jsx`、`.mjs`、`.cjs`、`.py`
- **默认忽略目录**：`node_modules`、`.git`、`dist`、`build`、`out`、`.next`、`.vite`、`__pycache__`、`.venv`、`venv`、`.mypy_cache`、`.pytest_cache`、`coverage`、`.turbo`、`.cache`

---

## 4. WebSocket 通信协议

- 连接地址：`ws://<host>:<port>`（启用令牌时：`ws://<host>:<port>?token=<secret>`）
- 鉴权失败返回：`HTTP/1.1 401 Unauthorized`
- 传输格式：UTF-8 JSON 文本帧（RFC 6455 标准实现）

### 4.1 Agent → Web（服务端推送）

| `type` | 触发时机 | 关键字段 |
| :--- | :--- | :--- |
| `snapshot:init` | 连接建立后或收到 `snapshot:refresh` 后 | `payload`: 完整 `ProjectSnapshot` 对象 |
| `file:added` | 监听到新增支持文件（防抖 280ms） | `event`: `FileChangeEvent`；`snapshot`: 最新全量快照 |
| `file:changed` | 监听到文件保存修改（防抖 280ms） | `event`: `FileChangeEvent`；`snapshot`: 最新全量快照 |
| `file:removed` | 监听到文件被删除（防抖 280ms） | `event`: `FileChangeEvent`；`snapshot`: 最新全量快照 |
| `file:content` | 响应 `file:read` 请求（未启用 `--no-read`） | `fileId`: 相对路径；`snippet`: 文件前 16,000 字符 |

#### `FileChangeEvent` 示例

```json
{
  "type": "file:changed",
  "event": {
    "id": "evt-1735612800000-ab12c",
    "type": "modified",
    "fileId": "src/services/orderService.ts",
    "timestamp": 1735612800000,
    "bytesDelta": 124,
    "linesDelta": 5,
    "complexityDelta": 2,
    "functionsDelta": 0,
    "impactedFiles": []
  },
  "snapshot": { "...": "ProjectSnapshot" }
}
```

> 说明：Web 端收到事件后会结合最新依赖边集合重新执行下游影响传播（BFS 反向遍历），并按 `event.id` 做幂等去重。

### 4.2 Web → Agent（客户端指令）

| `type` | 参数 | 说明 |
| :--- | :--- | :--- |
| `snapshot:refresh` | 无 | 请求 Agent 立即执行一次全量重扫并返回 `snapshot:init` |
| `file:read` | `fileId: string` | 按需读取目标文件代码片段（内部执行 `path.resolve` 路径穿越防护，限制在 `TARGET_DIR` 内） |

---

## 5. HTTP 健康检查

访问 `http://127.0.0.1:4789/` 返回：

```json
{
  "status": "ok",
  "service": "codelens-agent",
  "project": "my-app",
  "files": 42,
  "functions": 128,
  "edges": 64,
  "circularGroups": 0,
  "websocket": "ws://127.0.0.1:4789",
  "hint": "这是本地分析 Agent 的 WebSocket/健康检查端口，不是 Web 界面。请在另一个终端运行 bash start.sh，然后打开 http://localhost:3000 连接此地址。"
}
```

---

## 6. 运行日志标签说明

Agent 输出采用 `[HH:MM:SS] [标签] 内容` 格式：

| 标签 | 含义 |
| :--- | :--- |
| `INFO` | 启动参数、项目名称、扫描目录、`fs.watch` 监控状态与安全配置 |
| `SCAN` | 初始扫描统计（文件数与语言分布、总体积/行数、函数/依赖边、复杂度与循环依赖、耗时） |
| `EXPORT` | `--export` 离线 JSON 导出路径确认 |
| `READY` / `HINT` | 监听的 WebSocket/HTTP 地址以及连接 Web 界面的操作提示 |
| `HTTP` | 收到健康检查 HTTP 请求（自动过滤 `/favicon.ico`） |
| `WS` / `AUTH` | WebSocket 客户端连接、断开、非法升级及 `401` Token 拒绝记录 |
| `REFRESH` | Web 端手动触发全量重扫及耗时 |
| `READ` | `file:read` 代码片段读取成功、拒绝（`--no-read`）或路径失效记录 |
| `WATCH` | 文件 `ADDED` / `MODIFIED` / `REMOVED` 增量变化（体积/行数/函数/复杂度差值、重扫耗时与通知客户端数） |
| `WARN` / `ERROR` | 监控降级、消息解析失败或端口占用等异常信息 |

---

## 7. 安全与隐私说明

- 默认仅绑定 `127.0.0.1`，不对外网暴露端口。
- `file:read` 仅在用户点击检查器的「从本地 Agent 读取代码片段」时按需触发，且强制校验目标路径位于 `--dir` 目录内。
- 若团队规范严禁任何源码片段离开本机终端，启动时加上 `--no-read` 即可从 Agent 端彻底禁用文件读取指令。
- 在 HTTPS 托管的网页中连接本地 `ws://127.0.0.1` 时，若被浏览器的混合内容策略拦截，推荐使用 `--export report.json` 离线导入，或在本地运行 `bash start.sh` 通过 `http://localhost:3000` 访问。
