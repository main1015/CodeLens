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

## 快速开始

### 1. 环境要求

- **Node.js**：>= 18.0.0（推荐 20+）
- **npm**：随 Node.js 自带
- **GEMINI_API_KEY**（可选）：仅在使用「AI 智能解读」功能时需要；静态分析、图谱、热力图、导出功能不依赖 API Key。

### 2. 使用启动脚本（推荐）

赋予执行权限（首次执行）：

```bash
chmod +x start.sh
```

常用命令：

```bash
# 1. 启动开发服务（自动检查 Node 与依赖，默认端口 3000）
./start.sh

# 2. 指定自定义端口启动
PORT=3080 ./start.sh

# 3. 生产构建并以生产模式启动
./start.sh prod

# 4. 仅执行 TypeScript 检查与前端构建
./start.sh build

# 5. 检查本地环境、依赖与类型
./start.sh check

# 6. 提取并启动独立本地分析 Agent
./start.sh agent --dir ./your-project --port 4789

# 查看完整帮助
./start.sh --help
```

### 3. 手动 npm 命令

```bash
npm install
npm run dev      # 启动 Express + Vite 全栈开发服务
npm run lint     # 执行 tsc --noEmit 类型检查
npm run build    # 构建前端静态资源至 dist/
```

启动后访问：`http://localhost:3000`

---

## 环境变量配置

复制 `.env.example` 为 `.env` 并按需修改：

```env
# 服务端 Gemini API 密钥（仅用于 AI 智能代码与依赖解释）
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"

# 应用访问地址（部署环境自动注入）
APP_URL="http://localhost:3000"

# 可选：自定义服务监听端口（默认 3000）
PORT=3000
```

> 安全提示：`GEMINI_API_KEY` 仅在服务端 `server.ts` 中读取，切勿将真实密钥提交到代码仓库或暴露给前端。

---

## 接入本地分析 Agent

1. 打开 Web 界面左侧 **「本地 Agent」** 页面，点击下载 `codelens-agent.mjs`（也可直接运行 `./start.sh agent` 自动生成）。
2. 在你的目标项目上启动实时监听：
   ```bash
   node codelens-agent.mjs --dir /path/to/your-project --port 4789
   ```
   如需访问令牌保护：
   ```bash
   node codelens-agent.mjs --dir /path/to/your-project --port 4789 --token my-secret
   ```
3. 或生成离线 JSON 快照并在页面中导入（适用于内网隔离或 HTTPS 环境浏览器限制 `ws://` 连接的场景）：
   ```bash
   node codelens-agent.mjs --dir /path/to/your-project --export report.json
   ```

更多协议字段、事件格式与排查说明请参阅 [docs/AGENT_PROTOCOL.md](docs/AGENT_PROTOCOL.md)。

---

## 项目目录结构

```text
.
├── start.sh                       # 一键启动与运维脚本（dev/prod/build/check/agent）
├── server.ts                      # Express 全栈入口、AI 流式代理与 Vite 中间件
├── package.json                   # 依赖与 npm 脚本
├── tsconfig.json                  # TypeScript 配置
├── vite.config.ts                 # Vite 与 Tailwind CSS v4 配置
├── .env.example                   # 环境变量模板
├── docs/
│   ├── AGENT_PROTOCOL.md          # 本地 Agent 参数与 WebSocket 通信协议文档
│   ├── ARCHITECTURE.md            # 系统架构、静态指标算法与接口设计说明
│   └── CHANGELOG.md               # 版本变更记录
└── src/
    ├── App.tsx                    # 主布局、路由视图切换与 WebSocket/AI 状态编排
    ├── index.css                  # Tailwind 主题变量与 PDF 打印样式
    ├── main.tsx                   # 前端入口
    ├── types/analysis.ts          # 快照、节点、依赖边与事件类型定义
    ├── data/demoSnapshot.ts       # 内置演示项目快照（shopflow-platform）
    ├── utils/
    │   ├── agentScript.ts         # 独立零依赖 codelens-agent.mjs 生成器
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

## 常见问题

1. **HTTPS 预览页无法连接 `ws://127.0.0.1:4789`？**
   现代浏览器会阻止 HTTPS 页面发起明文 `ws://` 连接。请在本地运行 `./start.sh` 打开 `http://localhost:3000` 连接实时 Agent，或使用 `--export report.json` 导出后通过页面「导入 JSON 快照」查看。
2. **点击「AI 解释」提示未配置 `GEMINI_API_KEY`？**
   请在项目根目录创建 `.env`（或在宿主环境的 Secrets 面板）配置 `GEMINI_API_KEY`，然后重启服务。静态分析、图谱与导出功能无需该密钥。
3. **端口 3000 已被占用？**
   使用 `PORT=3080 ./start.sh` 即可切换服务监听端口。
