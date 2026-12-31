import { Download, Printer, X } from 'lucide-react';
import type { LanguageType, ProjectSnapshot } from '../types/analysis';
import { exportSnapshotJson } from '../utils/exportUtils';
import {
  formatBytes, formatNumber, getComplexityColor, getComplexityLabel, getComplexityLevel, getHeatmapFill, LANGUAGE_LABELS,
} from '../utils/metrics';
import { computeTreemap } from '../utils/treemap';
import { computeGraphLayout } from './DependencyGraphView';

interface ExportReportModalProps {
  open: boolean;
  snapshot: ProjectSnapshot;
  onClose: () => void;
}

export function ExportReportModal({ open, snapshot, onClose }: ExportReportModalProps) {
  if (!open) return null;
  const { summary, files, edges, circularGroups } = snapshot;
  const topHotspots = [...files].sort((a, b) => b.complexity - a.complexity).slice(0, 12);
  const langEntries = (Object.keys(summary.languageCounts) as LanguageType[]).filter((l) => summary.languageCounts[l] > 0).map((lang) => ({ lang, count: summary.languageCounts[lang] }));
  const graphNodes = computeGraphLayout(files, edges, 'layered');
  const graphMaxX = Math.max(1120, ...graphNodes.map((n) => n.x + n.w + 28));
  const graphMaxY = Math.max(660, ...graphNodes.map((n) => n.y + n.h + 28));
  const nodePosMap = new Map(graphNodes.map((p) => [p.file.id, p]));
  const treemapRects = computeTreemap(files.map((f) => ({ id: f.id, label: f.name, value: Math.max(1, f.sizeBytes), data: f })), 4, 4, 792, 252);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs print-report-container">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl print-report-container">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-6 py-3.5 no-print">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">导出架构分析报告</h2>
            <p className="text-xs text-slate-500">使用矢量打印引擎生成高清晰度 PDF（中文零乱码，图表可无限缩放）</p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => exportSnapshotJson(snapshot)} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"><Download className="h-3.5 w-3.5" />导出 JSON</button>
            <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"><Printer className="h-3.5 w-3.5" />打印 / 保存为 PDF</button>
            <button onClick={onClose} aria-label="关闭导出窗口" className="rounded-md p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"><X className="h-4 w-4" /></button>
          </div>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-8 print-report-container">
          <div className="flex items-end justify-between border-b border-slate-200 pb-4 print-break-inside-avoid">
            <div>
              <div className="text-xs font-medium text-blue-600">CodeLens 静态分析报告</div>
              <h1 className="mt-1 font-display text-2xl font-semibold text-slate-900">{snapshot.projectName}</h1>
              <p className="mt-1 font-mono text-xs text-slate-500">{snapshot.rootPath}</p>
            </div>
            <div className="text-right text-xs text-slate-500 tabular-nums">
              <div>生成时间：{new Date().toLocaleString('zh-CN')}</div>
              <div className="mt-0.5">{langEntries.map((l) => `${LANGUAGE_LABELS[l.lang]} ${l.count}`).join(' · ')}</div>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3 print-break-inside-avoid">
            {[
              { label: '文件总数', value: formatNumber(summary.fileCount), sub: formatBytes(summary.totalBytes) },
              { label: '有效代码行', value: formatNumber(summary.totalCodeLines), sub: `总行数 ${formatNumber(summary.totalLines)}` },
              { label: '函数总数', value: formatNumber(summary.totalFunctions), sub: `${edges.length} 条内部依赖` },
              { label: '平均圈复杂度', value: String(summary.avgComplexity), sub: `峰值 ${summary.maxComplexity} · 循环依赖 ${summary.circularCount} 组` },
            ].map((kpi) => (
              <div key={kpi.label} className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="text-[11px] text-slate-500">{kpi.label}</div>
                <div className="mt-1 font-display text-xl font-semibold text-slate-900 tabular-nums">{kpi.value}</div>
                <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">{kpi.sub}</div>
              </div>
            ))}
          </div>

          <div className="space-y-2 print-break-inside-avoid">
            <h3 className="text-sm font-semibold text-slate-900">1. 模块依赖关系拓扑图（矢量）</h3>
            <div className="overflow-hidden rounded-md border border-slate-200 bg-white p-2">
              <svg viewBox={`0 0 ${graphMaxX} ${graphMaxY}`} className="w-full" style={{ maxHeight: 310 }}>
                {edges.map((e) => {
                  const s = nodePosMap.get(e.source), t = nodePosMap.get(e.target);
                  if (!s || !t) return null;
                  return <line key={e.id} x1={s.x + s.w / 2} y1={s.y + s.h / 2} x2={t.x + t.w / 2} y2={t.y + t.h / 2} stroke={e.isCircular ? '#dc2626' : '#cbd5e1'} strokeWidth={e.isCircular ? 2 : 1.2} strokeDasharray={e.isCircular ? '5 3' : undefined} />;
                })}
                {graphNodes.map((pos) => (
                  <g key={pos.file.id} transform={`translate(${pos.x}, ${pos.y})`}>
                    <rect width={pos.w} height={pos.h} rx={6} fill="#ffffff" stroke={getComplexityColor(pos.file.complexity)} strokeWidth={1.6} />
                    <text x={10} y={24} fontSize="11" fontWeight="600" fontFamily="JetBrains Mono, monospace" fill="#0f172a">{pos.file.name.length > 18 ? `${pos.file.name.slice(0, 17)}…` : pos.file.name}</text>
                    <text x={10} y={41} fontSize="9.5" fill="#64748b">{formatBytes(pos.file.sizeBytes)} · 复杂度 {pos.file.complexity}</text>
                  </g>
                ))}
              </svg>
            </div>
          </div>

          <div className="space-y-2 print-break-inside-avoid">
            <h3 className="text-sm font-semibold text-slate-900">2. 文件体积与圈复杂度热力图</h3>
            <div className="overflow-hidden rounded-md border border-slate-200 bg-white p-2">
              <svg viewBox="0 0 800 260" className="w-full">
                {treemapRects.map((rect) => {
                  const fill = getHeatmapFill('complexity', rect.data);
                  return (
                    <g key={rect.id}>
                      <rect x={rect.x + 1} y={rect.y + 1} width={Math.max(0, rect.w - 2)} height={Math.max(0, rect.h - 2)} rx={3} fill={fill.bg} stroke={fill.border} strokeWidth={1} />
                      {rect.w > 64 && rect.h > 28 && <text x={rect.x + 6} y={rect.y + 17} fontSize="10" fontWeight="600" fontFamily="JetBrains Mono, monospace" fill={fill.text}>{rect.label.length > 14 ? `${rect.label.slice(0, 13)}…` : rect.label}</text>}
                      {rect.w > 78 && rect.h > 44 && <text x={rect.x + 6} y={rect.y + 31} fontSize="9" fill={fill.text} opacity={0.85}>C:{rect.data.complexity} · {formatBytes(rect.data.sizeBytes)}</text>}
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          <div className="space-y-2 print-break-inside-avoid">
            <h3 className="text-sm font-semibold text-slate-900">3. 循环依赖问题（共 {circularGroups.length} 组）</h3>
            {circularGroups.length === 0 ? <p className="text-xs text-slate-600">未检测到循环依赖环路。</p> : (
              <div className="space-y-2">
                {circularGroups.map((g, i) => (
                  <div key={g.id} className="rounded-md border border-red-200 bg-red-50/60 px-3.5 py-2.5 text-xs">
                    <span className="font-semibold text-red-800">环路 {i + 1}：</span>
                    <span className="font-mono text-red-700">{g.cycle.join(' → ')} → {g.cycle[0]}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2 print-break-inside-avoid">
            <h3 className="text-sm font-semibold text-slate-900">4. Top 复杂度热点文件明细</h3>
            <table className="w-full border-collapse border border-slate-200 text-left text-[11px]">
              <thead>
                <tr className="bg-slate-50 text-slate-600">
                  <th className="border border-slate-200 px-3 py-2 font-medium">文件路径</th>
                  <th className="border border-slate-200 px-2.5 py-2 text-right font-medium">体积</th>
                  <th className="border border-slate-200 px-2.5 py-2 text-right font-medium">代码行</th>
                  <th className="border border-slate-200 px-2.5 py-2 text-right font-medium">函数</th>
                  <th className="border border-slate-200 px-2.5 py-2 text-right font-medium">扇入/扇出</th>
                  <th className="border border-slate-200 px-2.5 py-2 text-right font-medium">圈复杂度</th>
                </tr>
              </thead>
              <tbody>
                {topHotspots.map((f) => (
                  <tr key={f.id}>
                    <td className="border border-slate-200 px-3 py-1.5 font-mono text-slate-900">{f.id}</td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono tabular-nums">{formatBytes(f.sizeBytes)}</td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono tabular-nums">{f.codeLines}</td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono tabular-nums">{f.functions.length}</td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono tabular-nums">{f.fanIn}/{f.fanOut}</td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono font-semibold tabular-nums" style={{ color: getComplexityColor(f.complexity) }}>{f.complexity} ({getComplexityLabel(getComplexityLevel(f.complexity)).slice(0, 2)})</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
