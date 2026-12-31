#!/usr/bin/env bash
# ==============================================================================
# CodeLens 启动与运维脚本
# 用法:
#   ./start.sh                 启动开发服务（默认，监听 PORT=3000）
#   ./start.sh dev             启动开发服务
#   ./start.sh prod            构建并以生产模式启动服务
#   ./start.sh build           执行类型检查与生产构建
#   ./start.sh check           检查运行环境、依赖与 TypeScript 类型
#   ./start.sh agent [参数...] 导出并启动本地分析 Agent（可透传 --dir/--port/--token/--export）
#   ./start.sh --help          查看帮助信息
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# 终端颜色（非 TTY 时自动关闭）
if [[ -t 1 ]]; then
  RED=$'\033[0;31m'
  GREEN=$'\033[0;32m'
  YELLOW=$'\033[1;33m'
  BLUE=$'\033[0;34m'
  BOLD=$'\033[1m'
  NC=$'\033[0m'
else
  RED='' GREEN='' YELLOW='' BLUE='' BOLD='' NC=''
fi

info()  { printf "${BLUE}[信息]${NC} %s\n" "$*"; }
ok()    { printf "${GREEN}[完成]${NC} %s\n" "$*"; }
warn()  { printf "${YELLOW}[提示]${NC} %s\n" "$*"; }
error() { printf "${RED}[错误]${NC} %s\n" "$*" >&2; }

show_help() {
  cat <<'EOF'
CodeLens — 代码结构与依赖分析平台 启动脚本

用法:
  ./start.sh [命令] [参数...]

命令:
  dev          启动全栈开发服务（Express + Vite 中间件，默认命令）
  prod         执行前端构建并以生产模式启动服务
  build        执行 TypeScript 检查与 Vite 生产构建
  check        检查 Node.js 版本、依赖、环境变量与代码类型
  agent        提取并启动独立本地分析 Agent（零依赖脚本 codelens-agent.mjs）
  -h, --help   显示此帮助信息

环境变量:
  PORT         服务监听端口（默认: 3000）
  GEMINI_API_KEY  用于服务端 AI 代码与依赖解释功能（可选，不配置不影响静态分析）
  NODE_ENV     运行模式（development / production）

示例:
  ./start.sh
  PORT=3080 ./start.sh prod
  ./start.sh agent --dir ./my-project --port 4789
  ./start.sh agent --dir ./my-project --port 4789 --token my-secret
  ./start.sh agent --dir ./my-project --export report.json
EOF
}

check_node() {
  if ! command -v node >/dev/null 2>&1; then
    error "未检测到 Node.js，请先安装 Node.js 18 或更高版本。"
    exit 1
  fi
  local major
  major="$(node -p "process.versions.node.split('.')[0]")"
  if (( major < 18 )); then
    error "当前 Node.js 版本为 $(node -v)，CodeLens 需要 Node.js >= 18。"
    exit 1
  fi
  if ! command -v npm >/dev/null 2>&1; then
    error "未检测到 npm，请确认 Node.js 安装完整。"
    exit 1
  fi
}

ensure_deps() {
  if [[ ! -d "$SCRIPT_DIR/node_modules" ]]; then
    info "未检测到 node_modules，正在安装依赖..."
    npm install
    ok "依赖安装完成。"
  fi
}

check_env() {
  local port="${PORT:-3000}"
  if [[ -f "$SCRIPT_DIR/.env" ]]; then
    info "检测到 .env 文件，服务启动时将自动加载环境变量。"
  elif [[ -f "$SCRIPT_DIR/.env.example" ]]; then
    warn "未检测到 .env 文件。如需启用 AI 代码解释，可参考 .env.example 创建 .env 并配置 GEMINI_API_KEY。"
  fi

  if [[ -z "${GEMINI_API_KEY:-}" ]] && { [[ ! -f "$SCRIPT_DIR/.env" ]] || ! grep -q '^GEMINI_API_KEY=' "$SCRIPT_DIR/.env" 2>/dev/null; }; then
    warn "当前未在环境或 .env 中检测到 GEMINI_API_KEY（静态分析、图谱与导出功能不受影响）。"
  fi
  info "目标监听端口: ${BOLD}${port}${NC}"
}

check_port() {
  local port="${PORT:-3000}"
  if command -v lsof >/dev/null 2>&1; then
    if lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
      warn "端口 ${port} 似乎已被占用，可通过 PORT=<其他端口> ./start.sh 指定其他端口。"
    fi
  elif command -v ss >/dev/null 2>&1; then
    if ss -ltn "sport = :$port" 2>/dev/null | grep -q LISTEN; then
      warn "端口 ${port} 似乎已被占用，可通过 PORT=<其他端口> ./start.sh 指定其他端口。"
    fi
  fi
}

run_dev() {
  check_node
  ensure_deps
  check_env
  check_port
  info "正在启动 CodeLens 开发服务 (http://localhost:${PORT:-3000})..."
  exec env PORT="${PORT:-3000}" npm run dev
}

run_prod() {
  check_node
  ensure_deps
  check_env
  info "正在执行生产构建..."
  npm run build
  ok "构建完成。"
  check_port
  info "正在以生产模式启动 CodeLens (http://localhost:${PORT:-3000})..."
  exec env NODE_ENV=production PORT="${PORT:-3000}" npx tsx server.ts
}

run_build() {
  check_node
  ensure_deps
  info "正在执行 TypeScript 类型检查..."
  npm run lint
  info "正在执行 Vite 生产构建..."
  npm run build
  ok "类型检查与构建全部通过。"
}

run_check() {
  check_node
  info "Node.js: $(node -v) | npm: $(npm -v)"
  ensure_deps
  check_env
  info "正在执行 TypeScript 类型检查..."
  npm run lint
  ok "环境与类型检查通过。"
}

extract_agent_script() {
  local out_file="$SCRIPT_DIR/codelens-agent.mjs"
  info "正在生成独立本地分析脚本 ${out_file} ..."
  npx tsx -e "
    import fs from 'node:fs';
    import { buildAgentScript } from './src/utils/agentScript.ts';
    fs.writeFileSync('./codelens-agent.mjs', buildAgentScript(), 'utf8');
  "
  chmod +x "$out_file" || true
  ok "已生成 ${out_file}"
}

run_agent() {
  if ! command -v node >/dev/null 2>&1; then
    error "未检测到 Node.js，请先安装 Node.js 18 或更高版本。"
    exit 1
  fi
  local major
  major="$(node -p "process.versions.node.split('.')[0]")"
  if (( major < 18 )); then
    error "当前 Node.js 版本为 $(node -v)，CodeLens Agent 需要 Node.js >= 18。"
    exit 1
  fi
  if [[ ! -f "$SCRIPT_DIR/codelens-agent.mjs" ]]; then
    check_node
    ensure_deps
    extract_agent_script
  fi
  info "正在启动本地分析 Agent（零依赖模式）..."
  exec node "$SCRIPT_DIR/codelens-agent.mjs" "$@"
}

# 主入口
COMMAND="${1:-dev}"
shift || true

case "$COMMAND" in
  dev)
    run_dev
    ;;
  prod)
    run_prod
    ;;
  build)
    run_build
    ;;
  check)
    run_check
    ;;
  agent)
    run_agent "$@"
    ;;
  -h|--help|help)
    show_help
    ;;
  *)
    error "未知命令: $COMMAND"
    echo ""
    show_help
    exit 1
    ;;
esac
