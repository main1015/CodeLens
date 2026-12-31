import { useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { FileNode, ProjectSnapshot } from '../types/analysis';
import { exportSvgElement } from '../utils/exportUtils';
import { formatBytes, getComplexityLabel, getComplexityLevel, getHeatmapFill } from '../utils/metrics';
import { computeTreemap } from '../utils/treemap';

interface ComplexityHeatmapViewProps {
  snapshot: ProjectSnapshot;
  selectedFileId: string | null;
  onSelectFile: (fileId: string) => void;
}

type SizeMetric = 'sizeBytes' | 'codeLines' | 'functions';
type ColorMetric = 'complexity' | 'coupling' | 'churn';

const SVG_W = 1080;
const SVG_H = 540;

export function ComplexityHeatmapView({ snapshot, selectedFileId, onSelectFile }: ComplexityHeatmapViewProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [sizeMetric, setSizeMetric] = useState<SizeMetric>('sizeBytes');
  const [colorMetric, setColorMetric] = useState<ColorMetric>('complexity');
  const [activeDir, setActiveDir] = useState<string>('all');
  const [hovered, setHovered] = useState<{ file: FileNode; x: number; y: number } | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const directories = useMemo(() => {
    const map = new Map<string, FileNode[]>();
    for (const f of snapshot.files) {
      if (!map.has(f.dir)) map.set(f.dir, []);
      map.get(f.dir)!.push(f);
    }
    return Array.from(map.entries()).map(([dir, files]) => ({
      dir,
      files,
      total: files.reduce((s, f) => s + (sizeMetric === 'functions' ? Math.max(1, f.functions.length) : f[sizeMetric]), 0),
    }));
  }, [snapshot.files, sizeMetric]);

  const layoutData = useMemo(() => {
    if (activeDir !== 'all') {
      const target = directories.find((d) => d.dir === activeDir);
      if (!target) return [];
      const rects = computeTreemap(
        target.files.map((file) => ({ id: file.id, label: file.name, value: sizeMetric === 'functions' ? Math.max(1, file.functions.length) : Math.max(1, file[sizeMetric]), data: file })),
        12, 12, SVG_W - 24, SVG_H - 24
      );
      return [{ dir: target.dir, x: 12, y: 12, w: SVG_W - 24, h: SVG_H - 24, files: rects }];
    }
    const dirRects = computeTreemap(directories.map((d) => ({ id: d.dir, label: d.dir, value: d.total, data: d.files })), 8, 8, SVG_W - 16, SVG_H - 16);
    return dirRects.map((dr) => {
      const pad = 4, headerH = dr.h > 46 && dr.w > 90 ? 22 : 0;
      const innerRects = computeTreemap(
        dr.data.map((file) => ({ id: file.id, label: file.name, value: sizeMetric === 'functions' ? Math.max(1, file.functions.length) : Math.max(1, file[sizeMetric]), data: file })),
        dr.x + pad, dr.y + headerH + pad, Math.max(0, dr.w - pad * 2), Math.max(0, dr.h - headerH - pad * 2)
      );
      return { dir: dr.id, x: dr.x + 2, y: dr.y + 2, w: Math.max(0, dr.w - 4), h: Math.max(0, dr.h - 4), files: innerRects };
    });
  }, [directories, activeDir, sizeMetric]);

  const handleExportSvg = () => {
    if (exportSvgElement(svgRef.current, `${snapshot.projectName}-heatmap.svg`)) {
      setExportNotice('已导出热力图 SVG');
      window.setTimeout(() => setExportNotice(null), 2200);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 whitespace-nowrap">面积映射</span>
            <div className="flex items-center rounded-md bg-slate-100 p-0.5">
              {([{ key: 'sizeBytes', label: '体积' }, { key: 'codeLines', label: '代码行' }, { key: 'functions', label: '函数数' }] as const).map((m) => (
                <button key={m.key} onClick={() => setSizeMetric(m.key)} className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${sizeMetric === m.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{m.label}</button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 whitespace-nowrap">颜色热力</span>
            <div className="flex items-center rounded-md bg-slate-100 p-0.5">
              {([{ key: 'complexity', label: '圈复杂度' }, { key: 'coupling', label: '耦合度' }, { key: 'churn', label: '变动热度' }] as const).map((m) => (
                <button key={m.key} onClick={() => setColorMetric(m.key)} className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${colorMetric === m.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{m.label}</button>
              ))}
            </div>
          </div>
        </div>
        <button onClick={handleExportSvg} className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"><Download className="h-3.5 w-3.5" />{exportNotice || '导出 SVG'}</button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <button onClick={() => setActiveDir('all')} className={`font-medium transition-colors ${activeDir === 'all' ? 'text-blue-600' : 'hover:text-slate-900'}`}>全部目录 ({snapshot.files.length})</button>
        {activeDir !== 'all' && (<><span className="text-slate-300">/</span><span className="font-mono font-medium text-slate-900">{activeDir}</span></>)}
        <span className="ml-auto text-[11px] text-slate-400">点击目录标题可下钻聚焦 · 点击文件块查看明细</span>
      </div>

      <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-white p-2">
        <svg ref={svgRef} viewBox={`0 0 ${SVG_W} ${SVG_H}`} className="h-[520px] w-full select-none">
          <rect width={SVG_W} height={SVG_H} fill="#ffffff" />
          {layoutData.map((group) => (
            <g key={group.dir}>
              <rect x={group.x} y={group.y} width={group.w} height={group.h} rx={5} fill="#f8fafc" stroke="#cbd5e1" strokeWidth={1} />
              {group.w > 90 && group.h > 46 && activeDir === 'all' && (
                <text x={group.x + 8} y={group.y + 15} fontSize="11" fontWeight="600" fontFamily="JetBrains Mono, monospace" fill="#334155" style={{ cursor: 'pointer' }} onClick={() => setActiveDir(group.dir)}>{group.dir}</text>
              )}
              {group.files.map((rect) => {
                const file = rect.data;
                const fill = getHeatmapFill(colorMetric, file);
                const isSelected = selectedFileId === file.id;
                const metricDisplay = colorMetric === 'complexity' ? `复杂度 ${file.complexity}` : colorMetric === 'coupling' ? `耦合 ${file.fanIn + file.fanOut}` : `变动 ${file.churnCount}`;
                return (
                  <g
                    key={file.id}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onSelectFile(file.id)}
                    onMouseMove={(e) => {
                      const bounds = svgRef.current?.getBoundingClientRect();
                      if (bounds) setHovered({ file, x: e.clientX - bounds.left, y: e.clientY - bounds.top });
                    }}
                    onMouseLeave={() => setHovered(null)}
                  >
                    <rect x={rect.x + 1.5} y={rect.y + 1.5} width={Math.max(0, rect.w - 3)} height={Math.max(0, rect.h - 3)} rx={4} fill={fill.bg} stroke={isSelected ? '#2563eb' : fill.border} strokeWidth={isSelected ? 2.5 : 1} />
                    {rect.w > 54 && rect.h > 28 && (
                      <text x={rect.x + 8} y={rect.y + 19} fontSize="11" fontWeight="600" fontFamily="JetBrains Mono, monospace" fill={fill.text}>
                        {file.name.length > Math.floor((rect.w - 14) / 6.8) ? `${file.name.slice(0, Math.max(4, Math.floor((rect.w - 18) / 6.8)))}…` : file.name}
                      </text>
                    )}
                    {rect.w > 88 && rect.h > 48 && (
                      <text x={rect.x + 8} y={rect.y + 35} fontSize="10" fontFamily="DM Sans, sans-serif" fill={fill.text} opacity={0.85}>{metricDisplay} · {formatBytes(file.sizeBytes)}</text>
                    )}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
        {hovered && (
          <div className="pointer-events-none absolute z-20 w-56 rounded-md border border-slate-200 bg-white/95 p-3 text-xs shadow-lg backdrop-blur-sm" style={{ left: Math.min(hovered.x + 14, 780), top: Math.max(12, hovered.y - 10) }}>
            <div className="truncate font-mono font-semibold text-slate-900">{hovered.file.name}</div>
            <div className="truncate text-[11px] text-slate-500">{hovered.file.dir}</div>
            <div className="mt-2 grid grid-cols-2 gap-y-1 text-[11px] text-slate-600 tabular-nums">
              <span>体积：{formatBytes(hovered.file.sizeBytes)}</span>
              <span>代码行：{hovered.file.codeLines}</span>
              <span>函数数：{hovered.file.functions.length}</span>
              <span>耦合：{hovered.file.fanIn}/{hovered.file.fanOut}</span>
              <span>复杂度：{hovered.file.complexity} ({getComplexityLabel(getComplexityLevel(hovered.file.complexity)).slice(0, 2)})</span>
              <span>改动：{hovered.file.churnCount} 次</span>
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-[11px] text-slate-600">
          <div className="flex items-center gap-3">
            <span className="text-slate-500">热力图例：</span>
            {[{ color: '#dcfce7', label: '低 / 清爽' }, { color: '#bbf7d0', label: '良好' }, { color: '#fef08a', label: '中等' }, { color: '#fed7aa', label: '偏高' }, { color: '#fecaca', label: '高风险' }].map((s) => (
              <span key={s.label} className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm border border-slate-200" style={{ backgroundColor: s.color }} />{s.label}</span>
            ))}
          </div>
          <span className="text-slate-400">面积 = {sizeMetric === 'sizeBytes' ? '字节体积' : sizeMetric === 'codeLines' ? '有效代码行' : '函数数'}</span>
        </div>
      </div>
    </div>
  );
}
