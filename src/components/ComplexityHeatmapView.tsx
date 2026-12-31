import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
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

const SVG_W = 1200;
const SVG_H = 680;
const MIN_ZOOM = 0.6;
const MAX_ZOOM = 3.2;

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(z.toFixed(2))));
}

export function ComplexityHeatmapView({ snapshot, selectedFileId, onSelectFile }: ComplexityHeatmapViewProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [sizeMetric, setSizeMetric] = useState<SizeMetric>('sizeBytes');
  const [colorMetric, setColorMetric] = useState<ColorMetric>('complexity');
  const [activeDir, setActiveDir] = useState<string>('all');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const dragMovedRef = useRef(false);
  const [hovered, setHovered] = useState<{ file: FileNode; x: number; y: number } | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => { panRef.current = pan; }, [pan]);

  // Cursor-centered mouse wheel zoom (non-passive so browser doesn't scroll page)
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const sx = ((e.clientX - rect.left) / rect.width) * SVG_W;
      const sy = ((e.clientY - rect.top) / rect.height) * SVG_H;
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = clampZoom(curZoom * factor);
      const wx = (sx - curPan.x) / curZoom;
      const wy = (sy - curPan.y) / curZoom;
      setZoom(nextZoom);
      setPan({ x: sx - wx * nextZoom, y: sy - wy * nextZoom });
    };
    svg.addEventListener('wheel', handleWheel, { passive: false });
    return () => svg.removeEventListener('wheel', handleWheel);
  }, []);

  const zoomByCenter = (factor: number) => {
    const curZoom = zoom;
    const nextZoom = clampZoom(curZoom * factor);
    const cx = SVG_W / 2;
    const cy = SVG_H / 2;
    const wx = (cx - pan.x) / curZoom;
    const wy = (cy - pan.y) / curZoom;
    setZoom(nextZoom);
    setPan({ x: cx - wx * nextZoom, y: cy - wy * nextZoom });
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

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
        10, 10, SVG_W - 20, SVG_H - 20
      );
      return [{ dir: target.dir, x: 10, y: 10, w: SVG_W - 20, h: SVG_H - 20, files: rects }];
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

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    dragMovedRef.current = false;
    setPanning({
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!panning) return;
    const dxPx = e.clientX - panning.startX;
    const dyPx = e.clientY - panning.startY;
    if (!panning.moved && Math.hypot(dxPx, dyPx) < 4) return;
    if (!panning.moved) {
      dragMovedRef.current = true;
      setHovered(null);
      setPanning((prev) => (prev ? { ...prev, moved: true } : null));
    }
    const rect = svgRef.current?.getBoundingClientRect();
    const scaleX = rect && rect.width ? SVG_W / rect.width : 1;
    const scaleY = rect && rect.height ? SVG_H / rect.height : 1;
    setPan({
      x: panning.origX + dxPx * scaleX,
      y: panning.origY + dyPx * scaleY,
    });
  };

  const handlePointerUp = () => {
    setPanning(null);
  };

  const containerW = containerRef.current?.clientWidth || 1000;
  const containerH = containerRef.current?.clientHeight || 600;

  return (
    <div className="flex h-full min-h-[520px] flex-col gap-3 lg:min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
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

        <div className="flex items-center gap-1.5">
          <button onClick={() => zoomByCenter(1 / 1.2)} title="缩小" aria-label="缩小热力图" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><ZoomOut className="h-3.5 w-3.5" /></button>
          <span className="w-11 text-center font-mono text-[11px] text-slate-600 tabular-nums">{Math.round(zoom * 100)}%</span>
          <button onClick={() => zoomByCenter(1.2)} title="放大" aria-label="放大热力图" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><ZoomIn className="h-3.5 w-3.5" /></button>
          <button onClick={resetView} title="重置缩放与位置" aria-label="重置视图" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><RotateCcw className="h-3.5 w-3.5" /></button>
          <button onClick={handleExportSvg} className="ml-1 inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"><Download className="h-3.5 w-3.5" />{exportNotice || '导出 SVG'}</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <button onClick={() => { setActiveDir('all'); resetView(); }} className={`font-medium transition-colors ${activeDir === 'all' ? 'text-blue-600' : 'hover:text-slate-900'}`}>全部目录 ({snapshot.files.length})</button>
        {activeDir !== 'all' && (<><span className="text-slate-300">/</span><span className="font-mono font-medium text-slate-900">{activeDir}</span></>)}
        <span className="ml-auto text-[11px] text-slate-400">滚轮缩放 · 拖拽平移视图 · 点击目录标题下钻 · 点击文件块查看明细</span>
      </div>

      <div ref={containerRef} className="relative flex min-h-[420px] flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white lg:min-h-0">
        <div className="relative flex-1 overflow-hidden">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            preserveAspectRatio="xMidYMid meet"
            className="h-full w-full cursor-grab select-none active:cursor-grabbing"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => { setPanning(null); setHovered(null); }}
          >
            <rect width={SVG_W} height={SVG_H} fill="#ffffff" />
            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {layoutData.map((group) => (
                <g key={group.dir}>
                  <rect x={group.x} y={group.y} width={group.w} height={group.h} rx={5} fill="#f8fafc" stroke="#cbd5e1" strokeWidth={1} />
                  {group.w > 90 && group.h > 46 && activeDir === 'all' && (
                    <text
                      x={group.x + 8}
                      y={group.y + 15}
                      fontSize="11"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                      fill="#334155"
                      className="cursor-pointer"
                      onClick={(e) => {
                        if (dragMovedRef.current) return;
                        e.stopPropagation();
                        setActiveDir(group.dir);
                        resetView();
                      }}
                    >
                      {group.dir}
                    </text>
                  )}
                  {group.files.map((rect) => {
                    const file = rect.data;
                    const fill = getHeatmapFill(colorMetric, file);
                    const isSelected = selectedFileId === file.id;
                    const metricDisplay = colorMetric === 'complexity' ? `复杂度 ${file.complexity}` : colorMetric === 'coupling' ? `耦合 ${file.fanIn + file.fanOut}` : `变动 ${file.churnCount}`;
                    return (
                      <g
                        key={file.id}
                        className="cursor-pointer"
                        onClick={() => {
                          if (dragMovedRef.current) return;
                          onSelectFile(file.id);
                        }}
                        onMouseMove={(e) => {
                          if (panning?.moved) return;
                          const bounds = containerRef.current?.getBoundingClientRect();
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
            </g>
          </svg>

          {hovered && (
            <div
              className="pointer-events-none absolute z-20 w-56 rounded-md border border-slate-200 bg-white/95 p-3 text-xs shadow-lg backdrop-blur-sm"
              style={{
                left: Math.max(10, Math.min(hovered.x + 14, containerW - 236)),
                top: Math.max(10, Math.min(hovered.y - 10, containerH - 180)),
              }}
            >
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
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-3">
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
