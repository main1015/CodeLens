# CodeLens — 代码结构与依赖分析平台

**CodeLens** 是一个采用**独立本地 Agent 与 Web 分析仪表盘解耦**架构的代码可视化分析工具。它专注于分析 **JavaScript / TypeScript / React** 与 **Python** 项目，统计文件体积、有效代码行、函数数量、圈复杂度与模块依赖关系，并支持实时文件变动监控、交互式依赖关系图、目录热力图、SVG/PDF 报告导出以及基于 Gemini 的 AI 智能代码解读。

---

## 核心特性

- **本地 Agent 解耦架构**：零第三方依赖的独立 Node.js 脚本 `codelens-agent.mjs`，在本机完成目录扫描、静态解析与文件监听，默认仅向 Web 页面推送结构化分析元数据，源码隐私安全。
- **多语言静态分析**：原生支持 `.ts` / `.tsx` / `.js` / `.jsx` / `.mjs` / `.cjs` 与 `.py` 文件，统计体积、代码行、注释行、函数/组件清单、导出符号、外部依赖与扇入/扇出耦合度。
- **循环依赖自动检测**：基于 Tarjan 强连通分量算法识别相互依赖环路，并在概览、图谱与导出报告中明确标注。
- **交互式依赖关系图**：支持分层视图 / 目录分列切换、节点拖拽、画布平移与缩放、搜索高亮、上下游依赖链路聚焦、循环依赖过滤与矢量 SVG 导出。
- **复杂度热力图（Treemap）**：按目录层级嵌套的二分平衡矩形树图，支持按体积 / 代码行 / 函数数映射面积，按圈复杂度 / 耦合度 / 变动热度着色，支持目录钻取与 SVG 导出。
- **高密度文件与函数明细**：支持关键词搜索、语言与风险等级筛选及多列排序，点击任意文件可展开右侧检查器抽屉查看函数、上下游依赖与代码片段。
- **实时文件变动监控**：本地 Agent 基于 `fs.watch` 防抖 280ms 增量重算，通过 WebSocket 实时推送新增、修改、删除事件及波及的下游文件数量。
- **报告导出（SVG / PDF / JSON）**：直接导出高保真矢量 SVG 图表、打印级中文矢量 PDF 分析报告及离线 JSON 快照。
- **AI 智能代码与依赖解释**：通过服务端流式代理（`POST /api/explain`）按需解读单文件职责、高复杂度函数拆分建议、循环依赖解耦方案及整体架构风险。
- **内置演示快照**：首次打开即加载 `shopflow-platform`（JS/TS/React + Python）演示项目，无需等待配置即可完整体验所有视图与交互。

---

## 架构概览

```text
开发者本机 (与 Web 分离)                   Web 仪表盘 (React + Vite)             应用服务端 (Express)
┌────────────────────────┐                ┌──────────────────────────┐         ┌──────────────────────┐
│ 目标项目 (JS/TS/Py)     │                │ 统一项目状态与分析视图     │         │ GET  /api/health     │
│   │  fs.watch (280ms)  │  WebSocket     │ · 概览 / 热点 / 循环依赖  │  SSE    │ POST /api/explain    │
│   ▼                    ├───────────────►│ · 交互式依赖图 & 热力图   ├────────►│   └─► Gemini API     │
│ codelens-agent.mjs     │  ws://127.0.0.1│ · 文件与函数明细表格      │  按需   │      (gemini-helium, │
│ (静态分析 + 离线 JSON)  │     :4789      │ · 实时变动 & Agent 向导   │  流式   │       store: false)  │
└────────────────────────┘                └──────────────────────────┘         └──────────────────────┘
```

---

## 快速开始（必读：两个服务与端口）

CodeLens 由 **Web 分析界面** 和 **本地分析 Agent** 两部分组成，各自使用不同端口：

| 组件 | 默认地址 | 用途 | 能否用浏览器直接打开？ | 依赖安装 |
| :--- | :--- | :--- | :--- | :--- |
| **Web 分析界面** | `http://localhost:3000` | 可视化仪表盘、依赖图、热力图、AI 解读、导出报告 | **可以（主界面入口）** | 首次需 `npm install`（`start.sh` 自动执行） |
| **本地分析 Agent** | `ws://127.0.0.1:4789` | 扫描本地目录、监听文件变动并推送数据 | 不行（访问 `http://127.0.0.1:4789` 仅返回状态 JSON） | **零依赖**，仓库已自带 `codelens-agent.mjs`，无需 `npm install` |

### 0. 环境准备

- **Node.js**：>= 18.0.0（推荐 20 LTS 以上），执行 `node -v` 确认版本。
- **npm**：随 Node.js 自带（仅启动 Web 界面或重新打包 Agent 时需要）。
- **GEMINI_API_KEY**（可选）：仅在使用「AI 智能解读」时需要；静态分析、图谱、热力图、SVG/PDF 导出均无需配置。
- **脚本权限**（首次使用可选）：
  ```bash
  chmod +x start.sh codelens-agent.mjs
  ```
  > 也可直接用 `bash start.sh ...`，无需手动 `chmod`。

---

### 场景 A：最推荐 — 实时分析本地项目（双终端启动）

分析你自己的 JS/TS/React 或 Python 项目并实时监听文件保存变动，请打开 **两个终端**：

**步骤 1：在终端 1 启动 Web 分析界面**

```bash
# 在 CodeLens 仓库根目录执行（首次会自动检查并安装依赖）
bash start.sh
```

看到服务监听在 `http://localhost:3000` 后，保持此终端运行。

**步骤 2：在终端 2 启动本地分析 Agent**

```bash
# 将 /path/to/your-project 替换为你的项目路径
bash start.sh agent --dir /path/to/your-project --port 4789
```

> - 因为仓库根目录已预置零依赖脚本 `codelens-agent.mjs`，**此命令会直接用 Node.js 启动，不会触发 `npm install`**。
> - 也可直接运行：`node codelens-agent.mjs --dir /path/to/your-project --port 4789`。

启动成功后，终端 2 会输出完整汇总日志（示例）：

```text
[20:32:06] [INFO] 正在扫描目录: /path/to/your-project ...

============================================================
  CodeLens Local Analysis Agent 已启动
============================================================
[20:32:06] [INFO] 项目名称: my-project
[20:32:06] [INFO] 扫描目录: /path/to/your-project
[20:32:06] [INFO] 文件监控: 监听中 (fs.watch recursive)
[20:32:06] [INFO] 安全设置: Token 未启用 | 代码读取(file:read) 允许
[20:32:06] [SCAN] 初始扫描完成 (耗时 81ms):
[20:32:06] [SCAN]   文件总数: 42 (ts: 12, tsx: 18, py: 12)
[20:32:06] [SCAN]   代码规模: 193.8 KB | 总行数 3940 | 代码行 3659
[20:32:06] [SCAN]   结构指标: 66 个函数 | 40 条依赖边 | 平均复杂度 12.4 (最高 48)
[20:32:06] [SCAN]   风险分布: 高 3 / 中 8 / 低 31 | 循环依赖 0 组
------------------------------------------------------------
[20:32:06] [READY] WebSocket 地址: ws://127.0.0.1:4789
[20:32:06] [READY] 健康检查接口:   http://127.0.0.1:4789
[20:32:06] [HINT] 此端口为 Agent 数据服务（非 Web 界面）。
[20:32:06] [HINT] 请在另一个终端运行: bash start.sh
[20:32:06] [HINT] 然后打开 http://localhost:3000 ->「本地 Agent」-> 连接 ws://127.0.0.1:4789
============================================================
```

**步骤 3：在浏览器中连接 Agent**

1. 打开 **`http://localhost:3000`**（注意是 **3000**，不是 4789）。
2. 点击左侧导航栏 **「本地 Agent」**。
3. 确认连接地址为 `ws://127.0.0.1:4789`（如果启动时加了 `--token`，请填入对应令牌或使用带 `?token=...` 的地址）。
4. 点击 **「连接」**。此时终端 2 会打印 `[WS] 客户端已连接 ... | 已推送初始快照`，页面立即切换为你的真实项目数据。

---

### 场景 B：仅体验内置演示项目（无需启动 Agent）

```bash
bash start.sh
```

打开 `http://localhost:3000` 即可直接体验内置的 `shopflow-platform`（JS/TS/React + Python）演示项目和所有可视化视图。

---

### 场景 C：离线导出 JSON 快照（无需启动任何服务）

适用于内网隔离、CI 流水线、或你正在使用 **HTTPS 托管的 Web 页面**（浏览器会阻止 HTTPS 页面连接明文 `ws://`）：

```bash
# 生成快照 JSON 后自动退出（零依赖，无需 npm install）
bash start.sh agent --dir /path/to/your-project --export report.json
```

然后在 Web 界面的 **「本地 Agent」** 页面点击 **「导入 JSON 快照」** 选择 `report.json` 即可。

---

### 场景 D：生产模式构建与启动

```bash
# 方式 1：一键执行类型/构建并启动生产服务
bash start.sh prod

# 方式 2：自定义端口运行生产服务
PORT=3080 bash start.sh prod
```

---

### 常用启动命令速查

| 命令 | 说明 |
| :--- | :--- |
| `bash start.sh` / `bash start.sh dev` | 启动全栈开发服务（默认端口 `3000`） |
| `PORT=3080 bash start.sh` | 指定自定义端口启动 Web 服务 |
| `bash start.sh prod` | 执行前端生产构建并以生产模式启动 |
| `bash start.sh build` | 仅执行 `tsc --noEmit` 类型检查与 `vite build` |
| `bash start.sh check` | 检查 Node.js 版本、依赖、环境变量与 TS 类型 |
| `bash start.sh agent --dir <目录> --port 4789` | 启动零依赖本地分析 Agent |
| `bash start.sh agent --dir <目录> --token <密钥>` | 带令牌校验启动 Agent |
| `bash start.sh agent --dir <目录> --no-read` | 禁用 `file:read` 源码片段读取，仅推送元数据 |
| `bash start.sh agent --dir <目录> --export <文件>` | 仅导出离线 JSON 快照并退出 |
| `bash start.sh --help` | 查看完整帮助信息 |

**手动 npm 命令（不使用 `start.sh` 时）：**

```bash
npm install      # 安装依赖
npm run dev      # 启动 Express + Vite 全栈开发服务
npm run lint     # 执行 tsc --noEmit 类型检查
npm run build    # 构建前端静态资源至 dist/
```

---

### 启动自检与停止方式

- **检查 Web 服务端是否正常**：访问 `http://localhost:3000/api/health`，返回 `{"status":"ok","hasGeminiKey":...}`。
- **检查 Agent 是否正常**：访问 `http://127.0.0.1:4789`，返回包含 `status`、`project`、`files`、`functions`、`edges`、`circularGroups`、`websocket` 和使用提示的 JSON。
- **停止服务**：在对应终端按 `Ctrl + C` 即可优雅退出。

---

## 环境变量配置

复制 `.env.example` 为 `.env` 并按需修改（仅 Web 服务端需要，Agent 无需 `.env`）：

```env
# 服务端 Gemini API 密钥（仅用于「AI 智能代码与依赖解释」，可选）
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"

# 应用访问地址（部署环境自动注入）
APP_URL="http://localhost:3000"

# 可选：自定义 Web 服务监听端口（默认 3000）
PORT=3000
```

> 安全提示：`GEMINI_API_KEY` 仅在服务端 `server.ts` 中读取，切勿将真实密钥提交到代码仓库或暴露给前端。

---

## 本地分析 Agent 常用用法

```bash
# 基本实时监听（推荐通过 start.sh 或直接 node 运行）
node codelens-agent.mjs --dir /path/to/your-project --port 4789

# 开启令牌保护并禁止源码片段读取（严格隐私模式）
node codelens-agent.mjs --dir /path/to/your-project --port 4789 --token my-secret --no-read

# 同时导出离线 JSON 快照并继续保持实时监听
node codelens-agent.mjs --dir /path/to/your-project --export report.json --serve
```

完整参数表、WebSocket 协议事件字段与日志说明请参阅 [docs/AGENT_PROTOCOL.md](docs/AGENT_PROTOCOL.md)。

---

## 项目目录结构

```text
.
├── start.sh                       # 一键启动与运维脚本（dev/prod/build/check/agent）
├── codelens-agent.mjs             # 预置零依赖本地分析 Agent 脚本（可独立拷贝运行）
├── server.ts                      # Express 全栈入口、AI 流式代理与 Vite 中间件
├── package.json                   # 依赖与 npm 脚本
├── tsconfig.json                  # TypeScript 配置
├── vite.config.ts                 # Vite 与 Tailwind CSS v4 配置
├── .env.example                   # 环境变量模板
├── docs/
│   ├── AGENT_PROTOCOL.md          # 本地 Agent 参数、日志与 WebSocket 通信协议文档
│   ├── ARCHITECTURE.md            # 系统架构、静态指标算法与接口设计说明
│   └── CHANGELOG.md               # 版本变更记录
└── src/
    ├── App.tsx                    # 主布局、路由视图切换与 WebSocket/AI 状态编排
    ├── index.css                  # Tailwind 主题变量与 PDF 打印样式
    ├── main.tsx                   # 前端入口
    ├── types/analysis.ts          # 快照、节点、依赖边与事件类型定义
    ├── data/demoSnapshot.ts       # 内置演示项目快照（shopflow-platform）
    ├── utils/
    │   ├── agentScript.ts         # codelens-agent.mjs 单一真源生成器
    │   ├── metrics.ts             # 复杂度分级、热力配色与 Tarjan 循环依赖检测
    │   ├── treemap.ts             # 二分平衡矩形树图布局算法
    │   └── exportUtils.ts         # SVG 与 JSON 文件导出工具
    └── components/
        ├── OverviewView.tsx       # 概览总览视图
        ├── DependencyGraphView.tsx# 交互式依赖关系图谱
        ├── ComplexityHeatmapView.tsx # 目录嵌套矩形树图热力图
        ├── FilesTableView.tsx     # 文件与函数高密度明细表格
        ├── LiveChangesView.tsx    # 实时文件变动监控流
        ├── AgentSetupView.tsx     # 本地 Agent 接入与快照导入向导
        ├── FileInspectorDrawer.tsx# 右侧文件详情检查器抽屉
        ├── AiExplainDrawer.tsx    # AI 流式代码解读抽屉
        └── ExportReportModal.tsx  # PDF 矢量打印报告与 JSON 导出弹窗
```

---

## 相关文档

- [本地 Agent 协议与使用手册](docs/AGENT_PROTOCOL.md)
- [系统架构与指标算法说明](docs/ARCHITECTURE.md)
- [变更记录 (Changelog)](docs/CHANGELOG.md)

---

## 常见问题与排查

1. **浏览器打开 `http://127.0.0.1:4789` 只看到一段 JSON，看不到界面？**
   这是正常现象。`4789` 端口是 **本地 Agent 的 WebSocket/健康检查接口**，不是 Web 页面。请另外开一个终端运行 `bash start.sh`，再在浏览器打开 **`http://localhost:3000`**，在「本地 Agent」页面填入 `ws://127.0.0.1:4789` 点击连接。
2. **HTTPS 预览页无法连接 `ws://127.0.0.1:4789`？**
   现代浏览器会阻止 HTTPS 页面发起明文 `ws://` 连接。请在本地运行 `bash start.sh` 打开 `http://localhost:3000` 连接实时 Agent，或使用 `--export report.json` 导出后通过页面「导入 JSON 快照」查看。
3. **运行 `bash start.sh agent` 时需要安装依赖吗？**
   不需要。根目录已内置零依赖脚本 `codelens-agent.mjs`，只要本机有 Node.js >= 18 即可直接启动；仅在删除了该文件时才会尝试安装依赖并重新生成。
4. **运行 `npm install` 出现依赖版本冲突（ERESOLVE）？**
   请确保已拉取最新的 `package.json`（`esbuild` 已升级至 `^0.28.0` 以兼容 `vite@8`），然后删除 `node_modules` 或重新执行 `npm install`。
5. **点击「AI 解释」提示未配置 `GEMINI_API_KEY`？**
   请在项目根目录创建 `.env`（或在宿主环境的 Secrets 面板）配置 `GEMINI_API_KEY`，然后重启 Web 服务。静态分析、图谱与导出功能无需该密钥。
6. **端口 `3000` 或 `4789` 已被占用？**
   Web 服务使用 `PORT=3080 bash start.sh` 切换端口；Agent 使用 `bash start.sh agent --dir <目录> --port 4790` 切换端口。
7. **修改了 `src/utils/agentScript.ts` 后如何同步根目录脚本？**
   执行以下命令重新生成 `codelens-agent.mjs`：
   ```bash
   npx tsx -e "import fs from 'node:fs'; import { buildAgentScript } from './src/utils/agentScript.ts'; fs.writeFileSync('./codelens-agent.mjs', buildAgentScript(), 'utf8');"
   ```
