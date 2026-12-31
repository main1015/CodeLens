import { AlertTriangle, ArrowRight, Sparkles } from 'lucide-react';
import type { CircularGroup, FileChangeEvent, LanguageType, ProjectSnapshot, ViewRoute } from '../types/analysis';
import {
  formatBytes, formatNumber, formatRelativeTime, getComplexityColor, getComplexityLabel,
  getComplexityLevel, LANGUAGE_COLORS, LANGUAGE_LABELS,
} from '../utils/metrics';

interface OverviewViewProps {
  snapshot: ProjectSnapshot;
  changes: FileChangeEvent[];
  onSelectFile: (fileId: string) => void;
  onNavigate: (view: ViewRoute) => void;
  onFocusCycle: (cycle: CircularGroup) => void;
  onExplainCycle: (cycle: CircularGroup) => void;
  onExplainArchitecture: () => void;
}

export function OverviewView({
  snapshot, changes, onSelectFile, onNavigate, onFocusCycle, onExplainCycle, onExplainArchitecture,
}: OverviewViewProps) {
  const { summary, files, circularGroups } = snapshot;
  const hotspots = [...files].sort((a, b) => b.complexity - a.complexity).slice(0, 6);
  const langEntries = (Object.keys(summary.languageCounts) as LanguageType[])
    .filter((lang) => summary.languageCounts[lang] > 0)
    .map((lang) => ({
      lang,
      count: summary.languageCounts[lang],
      bytes: summary.languageBytes[lang],
      share: summary.totalBytes > 0 ? (summary.languageBytes[lang] / summary.totalBytes) * 100 : 0,
    }))
    .sort((a, b) => b.bytes - a.bytes);

  const riskTotal = Math.max(1, summary.fileCount);
  const distribution = [
    { label: '低复杂度 (1–9)', count: summary.lowRiskCount, pct: (summary.lowRiskCount / riskTotal) * 100, color: '#16a34a' },
    { label: '中等复杂度 (10–19)', count: summary.mediumRiskCount, pct: (summary.mediumRiskCount / riskTotal) * 100, color: '#d97706' },
    { label: '高复杂度 (20+)', count: summary.highRiskCount, pct: (summary.highRiskCount / riskTotal) * 100, color: '#dc2626' },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">文件总数</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums">{formatNumber(summary.fileCount)}</p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">{formatBytes(summary.totalBytes)} · {snapshot.edges.length} 条内部引用</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">有效代码行数</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums">{formatNumber(summary.totalCodeLines)}</p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">总行数 {formatNumber(summary.totalLines)} · 含 {langEntries.length} 种语言</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">函数与组件数</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums">{formatNumber(summary.totalFunctions)}</p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">平均每文件 {(summary.fileCount ? summary.totalFunctions / summary.fileCount : 0).toFixed(1)} 个</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">圈复杂度与循环依赖</p>
          <div className="mt-2 flex items-baseline gap-2.5">
            <span className="font-display text-2xl font-semibold text-slate-900 tabular-nums">{summary.avgComplexity}</span>
            <span className="text-xs text-slate-500 tabular-nums">峰值 {summary.maxComplexity}</span>
          </div>
          <p className={`mt-1.5 text-xs font-medium tabular-nums ${summary.circularCount > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
            {summary.circularCount > 0 ? `检测到 ${summary.circularCount} 组循环依赖` : '未检测到循环依赖'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">复杂度风险分布</h2>
              <p className="mt-0.5 text-xs text-slate-500">按文件累计圈复杂度划分维护风险区间</p>
            </div>
            <button onClick={onExplainArchitecture} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 whitespace-nowrap shrink-0">
              <Sparkles className="h-3.5 w-3.5" />AI 架构解读
            </button>
          </div>
          <div className="mt-5 space-y-4">
            {distribution.map((item) => (
              <div key={item.label} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">{item.label}</span>
                  <span className="font-mono text-slate-500 tabular-nums">{item.count} 文件 · {item.pct.toFixed(0)}%</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded bg-slate-100">
                  <div className="h-full rounded transition-all duration-300" style={{ width: `${Math.max(item.count > 0 ? 3 : 0, item.pct)}%`, backgroundColor: item.color }} />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3.5 text-xs text-slate-500">
            <span>提示：圈复杂度达到 20 以上的文件建议拆分为独立纯函数或子模块。</span>
            <button onClick={() => onNavigate('heatmap')} className="inline-flex items-center gap-1 font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0">
              查看热力图<ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
          <h2 className="text-sm font-semibold text-slate-900">语言占比</h2>
          <p className="mt-0.5 text-xs text-slate-500">按源文件体积（Bytes）统计</p>
          <div className="mt-4 flex h-3 w-full overflow-hidden rounded bg-slate-100">
            {langEntries.map((item) => (
              <div key={item.lang} style={{ width: `${item.share}%`, backgroundColor: LANGUAGE_COLORS[item.lang] }} title={`${LANGUAGE_LABELS[item.lang]} ${item.share.toFixed(1)}%`} />
            ))}
          </div>
          <div className="mt-4 divide-y divide-slate-100">
            {langEntries.map((item) => (
              <div key={item.lang} className="flex items-center justify-between py-2.5 text-xs">
                <div className="flex items-center gap-2 text-slate-700">
                  <span className="h-2.5 w-2.5 rounded-sm shrink-0" style={{ backgroundColor: LANGUAGE_COLORS[item.lang] }} />
                  <span className="font-medium">{LANGUAGE_LABELS[item.lang]}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500 tabular-nums">{item.count} 个文件</span>
                </div>
                <div className="font-mono text-slate-600 tabular-nums">{formatBytes(item.bytes)} ({item.share.toFixed(1)}%)</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">复杂度热点文件</h2>
              <p className="mt-0.5 text-xs text-slate-500">点击任意行可展开函数明细与 AI 解读</p>
            </div>
            <button onClick={() => onNavigate('files')} className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0">全部文件</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-slate-500">
                  <th className="px-5 py-2.5 font-medium">文件路径</th>
                  <th className="px-3 py-2.5 text-right font-medium">体积</th>
                  <th className="px-3 py-2.5 text-right font-medium">函数</th>
                  <th className="px-3 py-2.5 text-right font-medium">耦合</th>
                  <th className="px-5 py-2.5 text-right font-medium">复杂度</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {hotspots.map((file) => {
                  const lvl = getComplexityLevel(file.complexity);
                  return (
                    <tr key={file.id} onClick={() => onSelectFile(file.id)} className="cursor-pointer transition-colors hover:bg-slate-50">
                      <td className="px-5 py-2.5">
                        <div className="font-mono text-slate-900">{file.name}</div>
                        <div className="text-[11px] text-slate-500">{file.dir}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">{formatBytes(file.sizeBytes)}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums">{file.functions.length}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums">{file.fanIn}/{file.fanOut}</td>
                      <td className="px-5 py-2.5 text-right whitespace-nowrap">
                        <span className="font-mono font-semibold tabular-nums" style={{ color: getComplexityColor(file.complexity) }}>{file.complexity}</span>
                        <span className="ml-1.5 text-[11px] text-slate-500">{getComplexityLabel(lvl)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-6 lg:col-span-5">
          <div className="rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <AlertTriangle className={`h-4 w-4 ${circularGroups.length > 0 ? 'text-red-600' : 'text-emerald-600'}`} />
                <h2 className="text-sm font-semibold text-slate-900">循环依赖检测</h2>
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums">{circularGroups.length} 组</span>
            </div>
            <div className="divide-y divide-slate-100">
              {circularGroups.length === 0 ? (
                <div className="px-5 py-6 text-center text-xs text-slate-500">当前项目依赖结构为无环图，状态良好。</div>
              ) : (
                circularGroups.map((group, idx) => (
                  <div key={group.id} className="space-y-2 px-5 py-3.5">
                    <div className="text-xs font-medium text-slate-900">环路 {idx + 1} · {group.cycle.length} 个文件相互引用</div>
                    <div className="font-mono text-[11px] leading-relaxed text-red-700">
                      {group.cycle.map((id) => id.split('/').pop()).join(' → ')} → {group.cycle[0].split('/').pop()}
                    </div>
                    <div className="flex items-center gap-3 pt-1 text-xs">
                      <button onClick={() => onFocusCycle(group)} className="font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap">在图谱中定位</button>
                      <span className="text-slate-300">·</span>
                      <button onClick={() => onExplainCycle(group)} className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-blue-700 whitespace-nowrap">
                        <Sparkles className="h-3 w-3" />AI 解耦建议
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">最近文件变动</h2>
              <button onClick={() => onNavigate('changes')} className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap">全部记录</button>
            </div>
            {changes.length === 0 ? (
              <div className="px-5 py-5 text-xs text-slate-500">当前未监听到实时变动。接入本地 Agent 后，保存代码将自动推送至此。</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {changes.slice(0, 4).map((evt) => (
                  <button key={evt.id} onClick={() => evt.type !== 'removed' && onSelectFile(evt.fileId)} className="flex w-full items-center justify-between gap-3 px-5 py-2.5 text-left text-xs transition-colors hover:bg-slate-50">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-slate-800">{evt.fileId}</div>
                      <div className="text-[11px] text-slate-500">{evt.type === 'added' ? '新增' : evt.type === 'modified' ? '修改' : '删除'} · {formatRelativeTime(evt.timestamp)}</div>
                    </div>
                    <span className={`font-mono text-[11px] tabular-nums whitespace-nowrap shrink-0 ${evt.complexityDelta > 0 ? 'text-amber-700' : evt.complexityDelta < 0 ? 'text-emerald-700' : 'text-slate-500'}`}>
                      复杂度 {evt.complexityDelta >= 0 ? `+${evt.complexityDelta}` : evt.complexityDelta}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
