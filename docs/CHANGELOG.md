# 变更记录 (Changelog)

## v1.0.1 — 2026-12-30

### 新增
- 新增一键启动与运维脚本 `start.sh`（支持 `dev`、`prod`、`build`、`check`、`agent` 命令及端口/环境检查）。
- 新增项目说明文档 `README.md`、本地 Agent 协议文档 `docs/AGENT_PROTOCOL.md` 与架构/算法说明文档 `docs/ARCHITECTURE.md`。

### 修复
- 修复在 Vite 8 `middlewareMode` 禁用 HMR 的预览环境中，`/@vite/client` 仍发起 `vite-hmr` WebSocket 连接导致控制台报错的问题。

---

## v1.0.0 — 2026-12-30

### 新增
- 完成 CodeLens 浅色工程分析仪表盘，包含概览总览、交互式依赖关系图、目录嵌套矩形树图热力图、文件与函数明细表、实时文件变动监控、本地 Agent 接入向导。
- 实现零依赖独立可下载脚本 `codelens-agent.mjs`（JS/TS/React 与 Python 静态分析、Tarjan 循环依赖检测、`fs.watch` 实时监听、WebSocket 推送及离线 JSON 快照导出）。
- 实现右侧文件检查器抽屉（函数明细、上下游依赖跳转、按需代码片段预览）。
- 实现矢量 SVG 导出、打印级 PDF 报告导出弹窗及 JSON 快照导入导出。
- 接入服务端 Express 流式 AI 代码与依赖解释接口（`POST /api/explain`，基于 `@google/genai` Interactions API `gemini-helium`，`store: false`）。
