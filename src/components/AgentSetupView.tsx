import { useRef, useState } from 'react';
import { Check, Copy, Download, Plug, RefreshCw, RotateCcw, Unplug, Upload } from 'lucide-react';
import type { AgentConnectionState, ProjectSnapshot } from '../types/analysis';
import { AGENT_FILENAME, downloadAgentScript } from '../utils/agentScript';
import { exportSnapshotJson } from '../utils/exportUtils';

interface AgentSetupViewProps {
  wsUrl: string;
  token: string;
  connectionState: AgentConnectionState;
  connectionError: string | null;
  snapshot: ProjectSnapshot;
  onWsUrlChange: (url: string) => void;
  onTokenChange: (token: string) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onRefreshSnapshot: () => void;
  onImportJson: (jsonText: string) => void;
  onRestoreDemo: () => void;
}

export function AgentSetupView({
  wsUrl, token, connectionState, connectionError, snapshot, onWsUrlChange, onTokenChange, onConnect, onDisconnect, onRefreshSnapshot, onImportJson, onRestoreDemo,
}: AgentSetupViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const cmdLive = token.trim()
    ? `node ${AGENT_FILENAME} --dir ./your-project --port 4789 --token ${token.trim()}`
    : `node ${AGENT_FILENAME} --dir ./your-project --port 4789`;
  const cmdExport = `node ${AGENT_FILENAME} --dir ./your-project --export report.json`;

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    const reader = new FileReader();
    reader.onload = () => {
      try { onImportJson(String(reader.result || '')); }
      catch (err) { setImportError(err instanceof Error ? err.message : 'JSON 快照格式无效。'); }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const stateLabel: Record<AgentConnectionState, { text: string; color: string }> = {
    disconnected: { text: '未连接', color: 'text-slate-600' },
    connecting: { text: '正在连接...', color: 'text-blue-600' },
    connected: { text: '已连接 · 实时同步中', color: 'text-emerald-700' },
    reconnecting: { text: '连接断开，正在重连...', color: 'text-amber-700' },
    error: { text: '连接失败', color: 'text-red-700' },
  };
  const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="space-y-6 lg:col-span-7">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">连接本地分析 Agent</h2>
              <p className="mt-0.5 text-xs text-slate-500">本地 Agent 与 Web 页面完全分离，源码仅保留在你本机。</p>
            </div>
            <span className={`text-xs font-medium whitespace-nowrap ${stateLabel[connectionState].color}`}>{stateLabel[connectionState].text}</span>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Agent WebSocket 地址</label>
              <input type="text" value={wsUrl} onChange={(e) => onWsUrlChange(e.target.value)} placeholder="ws://127.0.0.1:4789" className="w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">访问令牌（可选）</label>
              <input type="text" value={token} onChange={(e) => onTokenChange(e.target.value)} placeholder="留空则免密" className="w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none" />
            </div>
          </div>
          {connectionError && <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{connectionError}</div>}
          {isHttpsPage && wsUrl.startsWith('ws://') && (
            <p className="mt-3 text-[11px] leading-relaxed text-amber-700">提示：当前页面运行在 HTTPS 环境下，部分浏览器会阻止直接连接明文 ws:// 地址。如连接受阻，可使用下方「导出 report.json → 离线导入」。</p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            {connectionState === 'connected' ? (
              <>
                <button onClick={onDisconnect} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"><Unplug className="h-3.5 w-3.5" />断开连接</button>
                <button onClick={onRefreshSnapshot} className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"><RefreshCw className="h-3.5 w-3.5" />重新全量扫描</button>
              </>
            ) : (
              <button onClick={onConnect} className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"><Plug className="h-3.5 w-3.5" />{connectionState === 'connecting' ? '连接中...' : '连接 Agent'}</button>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">三步启动独立本地 Agent</h2>
          <p className="mt-0.5 text-xs text-slate-500">零第三方 npm 依赖，只需本机安装 Node.js 18+ 即可直接运行，支持 JS/TS/React 与 Python 项目。</p>
          <div className="mt-5 space-y-5">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-800">1. 下载独立分析脚本</div>
              <button onClick={downloadAgentScript} className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"><Download className="h-3.5 w-3.5" />下载 {AGENT_FILENAME}</button>
            </div>
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-800">2. 启动实时监听服务（推荐）</div>
              <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                <code className="overflow-x-auto font-mono text-[11px] text-slate-800">{cmdLive}</code>
                <button onClick={() => copyText('live', cmdLive)} className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800" title="复制命令">{copiedKey === 'live' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}</button>
              </div>
            </div>
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-800">3. 或生成离线 JSON 分析快照</div>
              <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                <code className="overflow-x-auto font-mono text-[11px] text-slate-800">{cmdExport}</code>
                <button onClick={() => copyText('export', cmdExport)} className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800" title="复制命令">{copiedKey === 'export' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-6 lg:col-span-5">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">离线快照与数据源管理</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            当前正在查看：<span className="font-mono text-slate-800">{snapshot.projectName}</span>（{snapshot.source === 'agent' ? '本地 Agent 实时流' : snapshot.source === 'json' ? '离线导入快照' : '内置演示快照'}）
          </p>
          <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleFileChange} className="hidden" />
          <div className="mt-4 space-y-2.5">
            <button onClick={() => fileInputRef.current?.click()} className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-xs font-medium text-slate-700 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700"><Upload className="h-4 w-4" />导入 Agent 生成的 JSON 快照</button>
            {importError && <p className="text-xs text-red-600">{importError}</p>}
            <div className="flex items-center gap-2">
              <button onClick={() => exportSnapshotJson(snapshot)} className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"><Download className="h-3.5 w-3.5" />导出当前 JSON</button>
              {snapshot.source !== 'demo' && <button onClick={onRestoreDemo} className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"><RotateCcw className="h-3.5 w-3.5" />恢复演示数据</button>}
            </div>
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">Agent 通信协议速查</h2>
          <p className="mt-0.5 text-xs text-slate-500">基于标准 WebSocket JSON 帧通信</p>
          <div className="mt-3 divide-y divide-slate-100 text-xs">
            {[
              { event: 'snapshot:init', desc: '建立连接后推送全量文件、依赖边与汇总指标' },
              { event: 'file:added', desc: '监听到新文件时推送增量事件与更新快照' },
              { event: 'file:changed', desc: '文件保存后防抖 280ms 推送复杂度/行数差值' },
              { event: 'file:removed', desc: '文件删除后推送移除事件并重算循环依赖' },
              { event: 'file:read', desc: '前端按需请求单文件代码片段（支持 --no-read 禁用）' },
            ].map((row) => (
              <div key={row.event} className="flex items-start justify-between gap-3 py-2.5">
                <code className="font-mono text-[11px] font-medium text-slate-900 shrink-0">{row.event}</code>
                <span className="text-right text-[11px] text-slate-500">{row.desc}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
