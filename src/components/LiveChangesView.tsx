import { useMemo, useState } from 'react';
import { Radio, Trash2 } from 'lucide-react';
import type { AgentConnectionState, FileChangeEvent, FileChangeType, ViewRoute } from '../types/analysis';
import { formatBytes, formatRelativeTime } from '../utils/metrics';

interface LiveChangesViewProps {
  changes: FileChangeEvent[];
  connectionState: AgentConnectionState;
  onClear: () => void;
  onSelectFile: (fileId: string) => void;
  onNavigate: (view: ViewRoute) => void;
}

export function LiveChangesView({ changes, connectionState, onClear, onSelectFile, onNavigate }: LiveChangesViewProps) {
  const [filter, setFilter] = useState<'all' | FileChangeType>('all');
  const filtered = useMemo(() => changes.filter((c) => filter === 'all' || c.type === filter), [changes, filter]);
  const labelMap: Record<FileChangeType, { text: string; color: string }> = {
    added: { text: '新增', color: 'text-emerald-700' },
    modified: { text: '修改', color: 'text-amber-700' },
    removed: { text: '删除', color: 'text-red-700' },
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center rounded-md bg-slate-100 p-0.5 text-xs">
            {([{ key: 'all', label: `全部 (${changes.length})` }, { key: 'added', label: '新增' }, { key: 'modified', label: '修改' }, { key: 'removed', label: '删除' }] as const).map((item) => (
              <button key={item.key} onClick={() => setFilter(item.key)} className={`rounded px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap ${filter === item.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{item.label}</button>
            ))}
          </div>
          <span className="text-xs text-slate-500">{connectionState === 'connected' ? '已连接本地 Agent，实时监听文件系统变动' : '未连接本地 Agent，暂无实时文件流'}</span>
        </div>
        <div className="flex items-center gap-2">
          {connectionState !== 'connected' && <button onClick={() => onNavigate('agent')} className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap">接入本地 Agent</button>}
          {changes.length > 0 && <button onClick={onClear} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"><Trash2 className="h-3.5 w-3.5" />清空记录</button>}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <Radio className="h-7 w-7 text-slate-300" />
            <h3 className="mt-3 text-sm font-semibold text-slate-800">{connectionState === 'connected' ? '正在监听项目目录变动' : '等待接入实时文件监控'}</h3>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
              {connectionState === 'connected'
                ? '在编辑器中新增、修改或删除任意 JS/TS/React/Python 文件后，本地 Agent 将在 280ms 内完成增量分析并推送至此。'
                : '本工具采用本地 Agent 与 Web 解耦架构。下载并启动独立脚本后，即可在不上传源码的前提下实时追踪每次改动对复杂度与依赖图的影响。'}
            </p>
            {connectionState !== 'connected' && <button onClick={() => onNavigate('agent')} className="mt-4 rounded-md border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50">前往本地 Agent 接入向导</button>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-4 py-3 font-medium">类型</th>
                  <th className="px-4 py-3 font-medium">文件路径</th>
                  <th className="px-3 py-3 text-right font-medium whitespace-nowrap">体积变化</th>
                  <th className="px-3 py-3 text-right font-medium whitespace-nowrap">行数变化</th>
                  <th className="px-3 py-3 text-right font-medium whitespace-nowrap">复杂度变化</th>
                  <th className="px-3 py-3 text-right font-medium whitespace-nowrap">波及下游</th>
                  <th className="px-4 py-3 text-right font-medium whitespace-nowrap">时间</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((evt) => (
                  <tr key={evt.id} onClick={() => evt.type !== 'removed' && onSelectFile(evt.fileId)} className={`transition-colors ${evt.type !== 'removed' ? 'cursor-pointer hover:bg-slate-50' : 'opacity-75'}`}>
                    <td className={`px-4 py-2.5 font-medium whitespace-nowrap ${labelMap[evt.type].color}`}>{labelMap[evt.type].text}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-900">{evt.fileId}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">{evt.bytesDelta >= 0 ? `+${formatBytes(evt.bytesDelta)}` : `-${formatBytes(Math.abs(evt.bytesDelta))}`}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums">{evt.linesDelta >= 0 ? `+${evt.linesDelta}` : evt.linesDelta}</td>
                    <td className={`px-3 py-2.5 text-right font-mono font-medium tabular-nums ${evt.complexityDelta > 0 ? 'text-amber-700' : evt.complexityDelta < 0 ? 'text-emerald-700' : 'text-slate-500'}`}>{evt.complexityDelta >= 0 ? `+${evt.complexityDelta}` : evt.complexityDelta}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums">{evt.impactedFiles.length} 个文件</td>
                    <td className="px-4 py-2.5 text-right text-slate-500 whitespace-nowrap tabular-nums">{formatRelativeTime(evt.timestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
