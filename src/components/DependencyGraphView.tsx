import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Maximize2, RotateCcw, Search, ZoomIn, ZoomOut } from 'lucide-react';
import type { DependencyEdge, FileNode, LanguageType, ProjectSnapshot } from '../types/analysis';
import { exportSvgElement } from '../utils/exportUtils';
import { formatBytes, getComplexityColor, LANGUAGE_LABELS } from '../utils/metrics';

interface DependencyGraphViewProps {
  snapshot: ProjectSnapshot;
  selectedFileId: string | null;
  recentChangedIds: Set<string>;
  onlyCircularDefault?: boolean;
  onSelectFile: (fileId: string) => void;
}

interface PositionedNode {
  file: FileNode;
  x: number;
  y: number;
  w: number;
  h: number;
  layer: number;
}

const CANVAS_W = 1120;
const CANVAS_H = 660;
const NODE_W = 158;
const NODE_H = 54;

export function computeGraphLayout(
  files: FileNode[],
  edges: DependencyEdge[],
  mode: 'layered' | 'directory'
): PositionedNode[] {
  if (files.length === 0) return [];

  if (mode === 'directory') {
    const groups = new Map<string, FileNode[]>();
    for (const f of files) {
      if (!groups.has(f.dir)) groups.set(f.dir, []);
      groups.get(f.dir)!.push(f);
    }
    const dirNames = Array.from(groups.keys()).sort();
    const colGap = (CANVAS_W - 100) / Math.max(1, dirNames.length);
    const placed: PositionedNode[] = [];
    dirNames.forEach((dir, cIdx) => {
      const list = groups.get(dir)!.sort((a, b) => b.complexity - a.complexity);
      const rowStep = Math.max(76, Math.min(112, (CANVAS_H - 120) / Math.max(1, list.length)));
      const startY = (CANVAS_H - (list.length - 1) * rowStep) / 2;
      const cx = 50 + colGap * cIdx + colGap / 2;
      list.forEach((file, rIdx) => {
        placed.push({ file, x: cx - NODE_W / 2, y: startY + rIdx * rowStep - NODE_H / 2, w: NODE_W, h: NODE_H, layer: cIdx });
      });
    });
    return placed;
  }

  const validIds = new Set(files.map((f) => f.id));
  const outMap = new Map<string, string[]>();
  const inCount = new Map<string, number>();
  for (const f of files) { outMap.set(f.id, []); inCount.set(f.id, 0); }
  for (const e of edges) {
    if (validIds.has(e.source) && validIds.has(e.target) && e.source !== e.target) {
      outMap.get(e.source)!.push(e.target);
      inCount.set(e.target, (inCount.get(e.target) || 0) + 1);
    }
  }

  const layerMap = new Map<string, number>();
  const queue: string[] = [];
  for (const f of files) {
    if ((inCount.get(f.id) || 0) === 0) { layerMap.set(f.id, 0); queue.push(f.id); }
  }
  if (queue.length === 0 && files.length > 0) { layerMap.set(files[0].id, 0); queue.push(files[0].id); }

  let head = 0;
  while (head < queue.length && head < files.length * 4) {
    const cur = queue[head++];
    const curLayer = layerMap.get(cur) || 0;
    if (curLayer >= 6) continue;
    for (const next of outMap.get(cur) || []) {
      if (layerMap.get(next) === undefined) { layerMap.set(next, curLayer + 1); queue.push(next); }
    }
  }
  for (const f of files) if (!layerMap.has(f.id)) layerMap.set(f.id, 2);

  const buckets = new Map<number, FileNode[]>();
  for (const f of files) {
    const l = layerMap.get(f.id) || 0;
    if (!buckets.has(l)) buckets.set(l, []);
    buckets.get(l)!.push(f);
  }
  const layers = Array.from(buckets.keys()).sort((a, b) => a - b);
  const colStep = (CANVAS_W - 100) / Math.max(1, layers.length);
  const placed: PositionedNode[] = [];
  layers.forEach((layerKey, colIdx) => {
    const list = buckets.get(layerKey)!.sort((a, b) => a.dir.localeCompare(b.dir) || b.complexity - a.complexity);
    const rowStep = Math.max(76, Math.min(116, (CANVAS_H - 110) / Math.max(1, list.length)));
    const startY = (CANVAS_H - (list.length - 1) * rowStep) / 2;
    const cx = 50 + colStep * colIdx + colStep / 2;
    list.forEach((file, rowIdx) => {
      placed.push({ file, x: cx - NODE_W / 2, y: startY + rowIdx * rowStep - NODE_H / 2, w: NODE_W, h: NODE_H, layer: colIdx });
    });
  });
  return placed;
}

export function DependencyGraphView({ snapshot, selectedFileId, recentChangedIds, onlyCircularDefault = false, onSelectFile }: DependencyGraphViewProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [layoutMode, setLayoutMode] = useState<'layered' | 'directory'>('layered');
  const [query, setQuery] = useState('');
  const [langFilter, setLangFilter] = useState<'all' | LanguageType>('all');
  const [onlyCircular, setOnlyCircular] = useState(onlyCircularDefault);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragOverrides, setDragOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [draggingNode, setDraggingNode] = useState<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [panning, setPanning] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  useEffect(() => { setOnlyCircular(onlyCircularDefault); }, [onlyCircularDefault]);

  const filteredFiles = useMemo(() => {
    const circ = new Set<string>();
    for (const g of snapshot.circularGroups) g.cycle.forEach((id) => circ.add(id));
    return snapshot.files.filter((f) => {
      if (langFilter !== 'all' && f.language !== langFilter) return false;
      if (onlyCircular && !circ.has(f.id)) return false;
      return true;
    });
  }, [snapshot.files, snapshot.circularGroups, langFilter, onlyCircular]);

  const visibleIds = useMemo(() => new Set(filteredFiles.map((f) => f.id)), [filteredFiles]);
  const filteredEdges = useMemo(
    () => snapshot.edges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target) && (!onlyCircular || e.isCircular)),
    [snapshot.edges, visibleIds, onlyCircular]
  );

  const basePositions = useMemo(() => computeGraphLayout(filteredFiles, filteredEdges, layoutMode), [filteredFiles, filteredEdges, layoutMode]);
  const nodeMap = useMemo(() => {
    const map = new Map<string, PositionedNode>();
    for (const p of basePositions) {
      const ov = dragOverrides[p.file.id];
      map.set(p.file.id, ov ? { ...p, x: ov.x, y: ov.y } : p);
    }
    return map;
  }, [basePositions, dragOverrides]);

  const activeFocusId = hoveredId || selectedFileId;
  const searchLower = query.trim().toLowerCase();
  const relatedSet = useMemo(() => {
    const set = new Set<string>();
    if (!activeFocusId) return set;
    set.add(activeFocusId);
    for (const e of filteredEdges) {
      if (e.source === activeFocusId) set.add(e.target);
      if (e.target === activeFocusId) set.add(e.source);
    }
    return set;
  }, [activeFocusId, filteredEdges]);

  const handleExportSvg = () => {
    if (exportSvgElement(svgRef.current, `${snapshot.projectName}-dependencies.svg`)) {
      setExportNotice('已导出 SVG 矢量图');
      window.setTimeout(() => setExportNotice(null), 2200);
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingNode) {
      setDragOverrides((prev) => ({
        ...prev,
        [draggingNode.id]: { x: draggingNode.origX + (e.clientX - draggingNode.startX) / zoom, y: draggingNode.origY + (e.clientY - draggingNode.startY) / zoom },
      }));
      return;
    }
    if (panning) setPan({ x: panning.origX + (e.clientX - panning.startX), y: panning.origY + (e.clientY - panning.startY) });
  };

  const availableLangs = (Object.keys(snapshot.summary.languageCounts) as LanguageType[]).filter((l) => snapshot.summary.languageCounts[l] > 0);

  return (
    <div className="flex flex-col space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center rounded-md bg-slate-100 p-0.5">
            <button onClick={() => { setLayoutMode('layered'); setDragOverrides({}); }} className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${layoutMode === 'layered' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>分层视图</button>
            <button onClick={() => { setLayoutMode('directory'); setDragOverrides({}); }} className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${layoutMode === 'directory' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>目录分列</button>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索高亮节点..." className="w-44 rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none" />
          </div>
          <select value={langFilter} onChange={(e) => setLangFilter(e.target.value as 'all' | LanguageType)} className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none">
            <option value="all">全部语言</option>
            {availableLangs.map((lang) => <option key={lang} value={lang}>{LANGUAGE_LABELS[lang]}</option>)}
          </select>
          <button onClick={() => setOnlyCircular((v) => !v)} className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${onlyCircular ? 'border-red-300 bg-red-50 text-red-700' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>仅循环依赖 ({snapshot.circularGroups.length})</button>
        </div>

        <div className="flex items-center gap-1.5">
          <button onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))} title="缩小" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><ZoomOut className="h-3.5 w-3.5" /></button>
          <span className="w-11 text-center font-mono text-[11px] text-slate-600 tabular-nums">{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))} title="放大" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><ZoomIn className="h-3.5 w-3.5" /></button>
          <button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); setDragOverrides({}); }} title="重置布局与缩放" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><RotateCcw className="h-3.5 w-3.5" /></button>
          <button onClick={handleExportSvg} className="ml-1 inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"><Download className="h-3.5 w-3.5" />{exportNotice || '导出 SVG'}</button>
        </div>
      </div>

      <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-white">
        {filteredFiles.length === 0 ? (
          <div className="flex h-[520px] flex-col items-center justify-center text-center text-xs text-slate-500">
            <Maximize2 className="mb-2 h-6 w-6 text-slate-300" />
            <p>{onlyCircular ? '当前筛选范围内没有检测到循环依赖节点。' : '当前筛选条件下没有可展示的文件节点。'}</p>
            {onlyCircular && <button onClick={() => setOnlyCircular(false)} className="mt-3 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">显示全部文件</button>}
          </div>
        ) : (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
            className="h-[580px] w-full cursor-grab select-none bg-[#fbfdff] active:cursor-grabbing"
            onPointerDown={(e) => { if (e.target === e.currentTarget) setPanning({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y }); }}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={() => { setDraggingNode(null); setPanning(null); }}
            onPointerLeave={() => { setDraggingNode(null); setPanning(null); }}
            onWheel={(e) => {
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                setZoom((z) => Math.max(0.5, Math.min(2.2, Number((z + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2)))));
              }
            }}
          >
            <defs>
              <pattern id="codelens-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M 24 0 L 0 0 0 24" fill="none" stroke="#e2e8f0" strokeWidth="0.6" /></pattern>
              <marker id="arrow-normal" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#94a3b8" /></marker>
              <marker id="arrow-down" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#2563eb" /></marker>
              <marker id="arrow-up" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#059669" /></marker>
              <marker id="arrow-cycle" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#dc2626" /></marker>
            </defs>
            <rect width={CANVAS_W} height={CANVAS_H} fill="url(#codelens-grid)" />
            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {filteredEdges.map((edge) => {
                const src = nodeMap.get(edge.source);
                const tgt = nodeMap.get(edge.target);
                if (!src || !tgt) return null;
                const isDown = activeFocusId === edge.source;
                const isUp = activeFocusId === edge.target;
                const isHighlighted = isDown || isUp;
                const dimmed = Boolean(activeFocusId) && !isHighlighted;
                const x1 = src.x + (src.x <= tgt.x ? src.w : 0), y1 = src.y + src.h / 2;
                const x2 = tgt.x + (src.x <= tgt.x ? 0 : tgt.w), y2 = tgt.y + tgt.h / 2;
                const pathD = Math.abs(src.x - tgt.x) < 12
                  ? `M ${src.x + src.w} ${y1} C ${src.x + src.w + 56} ${y1}, ${tgt.x + tgt.w + 56} ${y2}, ${tgt.x + tgt.w} ${y2}`
                  : `M ${x1} ${y1} C ${src.x <= tgt.x ? x1 + Math.abs(x2 - x1) * 0.45 : x1 - Math.abs(x2 - x1) * 0.45} ${y1}, ${src.x <= tgt.x ? x2 - Math.abs(x2 - x1) * 0.45 : x2 + Math.abs(x2 - x1) * 0.45} ${y2}, ${x2} ${y2}`;
                let stroke = '#cbd5e1', marker = 'url(#arrow-normal)', width = 1.4;
                if (edge.isCircular) { stroke = '#dc2626'; marker = 'url(#arrow-cycle)'; width = isHighlighted ? 2.4 : 1.9; }
                else if (isDown) { stroke = '#2563eb'; marker = 'url(#arrow-down)'; width = 2.2; }
                else if (isUp) { stroke = '#059669'; marker = 'url(#arrow-up)'; width = 2.2; }
                return <path key={edge.id} d={pathD} fill="none" stroke={stroke} strokeWidth={width} strokeDasharray={edge.isCircular ? '5 3' : undefined} opacity={dimmed ? 0.16 : edge.isCircular ? 0.92 : 0.78} markerEnd={marker} />;
              })}
              {Array.from(nodeMap.values()).map((pos) => {
                const { file } = pos;
                const isSelected = selectedFileId === file.id;
                const isMatched = searchLower.length > 0 && file.id.toLowerCase().includes(searchLower);
                const isRecent = recentChangedIds.has(file.id);
                const dimmed = (Boolean(activeFocusId) && !relatedSet.has(file.id)) || (searchLower.length > 0 && !isMatched);
                return (
                  <g
                    key={file.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    opacity={dimmed ? 0.25 : 1}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setHoveredId(file.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onPointerDown={(e) => { e.stopPropagation(); setDraggingNode({ id: file.id, startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y }); }}
                    onClick={(e) => { e.stopPropagation(); onSelectFile(file.id); }}
                  >
                    <rect width={pos.w} height={pos.h} rx={7} fill={isSelected ? '#eff6ff' : '#ffffff'} stroke={isSelected ? '#2563eb' : isRecent ? '#f59e0b' : isMatched ? '#2563eb' : '#cbd5e1'} strokeWidth={isSelected || isRecent || isMatched ? 2 : 1} />
                    <rect x={8} y={6} width={18} height={3} rx={1.5} fill={getComplexityColor(file.complexity)} />
                    <text x={pos.w - 8} y={12} textAnchor="end" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#64748b">{file.language.toUpperCase()}</text>
                    <text x={8} y={28} fontSize="11.5" fontWeight="600" fontFamily="JetBrains Mono, monospace" fill="#0f172a">{file.name.length > 18 ? `${file.name.slice(0, 17)}…` : file.name}</text>
                    <text x={8} y={44} fontSize="9.5" fontFamily="DM Sans, sans-serif" fill="#64748b">{formatBytes(file.sizeBytes)} · {file.functions.length} 函数 · 复杂度 {file.complexity}</text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-blue-600" />下游引用 (Imports)</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-emerald-600" />上游被引用 (Used by)</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-red-600" />循环依赖环路</span>
          </div>
          <span className="text-slate-400">拖拽节点可调整位置 · 拖拽空白处平移 · Ctrl+滚轮缩放</span>
        </div>
      </div>
    </div>
  );
}
