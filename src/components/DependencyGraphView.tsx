import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Hand, Maximize2, Move, RotateCcw, Search, ZoomIn, ZoomOut } from 'lucide-react';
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
  colId: string;
}

interface GraphColumn {
  id: string;
  title: string;
  fullTitle: string;
  subtitle: string;
  badge: string;
  x: number;
  y: number;
  w: number;
  h: number;
  index: number;
  accent: string;
  bg: string;
  headerBg: string;
  border: string;
}

interface GraphLayoutResult {
  nodes: PositionedNode[];
  columns: GraphColumn[];
  canvasW: number;
  canvasH: number;
}

const BASE_CANVAS_W = 1200;
const BASE_CANVAS_H = 760;
const NODE_W = 160;
const NODE_H = 54;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 3.0;
const HEADER_H = 54;
const PAD_X = 28;
const PAD_TOP = 20;
const PAD_BOTTOM = 22;
const COL_PAD_X = 16;
const COL_GAP = 28;

const DIR_PALETTE = [
  { accent: '#2563eb', bg: '#f8fbff', headerBg: '#eff6ff', border: '#bfdbfe' },
  { accent: '#0d9488', bg: '#f6fcfb', headerBg: '#ecfdf5', border: '#99f6e4' },
  { accent: '#7c3aed', bg: '#faf8ff', headerBg: '#f5f3ff', border: '#ddd6fe' },
  { accent: '#d97706', bg: '#fffcf5', headerBg: '#fffbeb', border: '#fde68a' },
  { accent: '#0284c7', bg: '#f7fbff', headerBg: '#f0f9ff', border: '#bae6fd' },
  { accent: '#e11d48', bg: '#fff8f9', headerBg: '#fff1f2', border: '#fecdd3' },
];

const LAYER_PALETTE = [
  { accent: '#1d4ed8', bg: '#f4f8ff', headerBg: '#dbeafe', border: '#93c5fd' },
  { accent: '#2563eb', bg: '#f7faff', headerBg: '#e0eaff', border: '#bfdbfe' },
  { accent: '#3b82f6', bg: '#f8fbff', headerBg: '#e8f1ff', border: '#c7d9fc' },
  { accent: '#4f46e5', bg: '#f8f8ff', headerBg: '#e9e8ff', border: '#c7d2fe' },
  { accent: '#0f766e', bg: '#f4fbfa', headerBg: '#ccfbf1', border: '#99f6e4' },
  { accent: '#475569', bg: '#f8fafc', headerBg: '#e2e8f0', border: '#cbd5e1' },
];

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(z.toFixed(2))));
}

function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 6) return `${text.slice(0, maxChars - 1)}…`;
  const left = Math.ceil((maxChars - 1) * 0.45);
  const right = maxChars - 1 - left;
  return `${text.slice(0, left)}…${text.slice(text.length - right)}`;
}

function computeFullLayout(
  files: FileNode[],
  edges: DependencyEdge[],
  mode: 'layered' | 'directory'
): GraphLayoutResult {
  if (files.length === 0) {
    return { nodes: [], columns: [], canvasW: BASE_CANVAS_W, canvasH: BASE_CANVAS_H };
  }

  let grouped: Array<{ id: string; label: string; badge: string; list: FileNode[] }> = [];

  if (mode === 'directory') {
    const groups = new Map<string, FileNode[]>();
    for (const f of files) {
      if (!groups.has(f.dir)) groups.set(f.dir, []);
      groups.get(f.dir)!.push(f);
    }
    const dirNames = Array.from(groups.keys()).sort();
    grouped = dirNames.map((dir, idx) => ({
      id: `dir:${dir}`,
      label: dir,
      badge: `D${idx + 1}`,
      list: groups.get(dir)!.sort((a, b) => b.complexity - a.complexity),
    }));
  } else {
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
    const totalLayers = layers.length;
    grouped = layers.map((layerKey, colIdx) => {
      let roleLabel = `中间层`;
      if (totalLayers === 1) roleLabel = '单层模块';
      else if (colIdx === 0) roleLabel = '入口 / 顶层';
      else if (colIdx === totalLayers - 1) roleLabel = '底层 / 基础';
      return {
        id: `layer:${layerKey}`,
        label: roleLabel,
        badge: `L${colIdx}`,
        list: buckets.get(layerKey)!.sort((a, b) => a.dir.localeCompare(b.dir) || b.complexity - a.complexity),
      };
    });
  }

  const colCount = grouped.length;
  const maxRows = Math.max(1, ...grouped.map((g) => g.list.length));
  const minColW = NODE_W + COL_PAD_X * 2;
  const naturalColW = (BASE_CANVAS_W - PAD_X * 2 - COL_GAP * (colCount - 1)) / Math.max(1, colCount);
  const colW = Math.max(minColW, Math.min(280, naturalColW));
  const canvasW = Math.max(BASE_CANVAS_W, PAD_X * 2 + colCount * colW + COL_GAP * (colCount - 1));
  const rowStep = 76;
  const colInnerTop = HEADER_H + 18;
  const colInnerBottom = 20;
  const naturalBodyH = Math.max(
    BASE_CANVAS_H - PAD_TOP - PAD_BOTTOM - HEADER_H - 36,
    maxRows * rowStep + 10
  );
  const colH = HEADER_H + naturalBodyH + colInnerBottom;
  const canvasH = Math.max(BASE_CANVAS_H, PAD_TOP + colH + PAD_BOTTOM);

  const totalContentW = colCount * colW + COL_GAP * (colCount - 1);
  const startX = (canvasW - totalContentW) / 2;

  const nodes: PositionedNode[] = [];
  const columns: GraphColumn[] = [];

  grouped.forEach((group, cIdx) => {
    const colX = startX + cIdx * (colW + COL_GAP);
    const colY = PAD_TOP;
    const palette =
      mode === 'directory'
        ? DIR_PALETTE[cIdx % DIR_PALETTE.length]
        : LAYER_PALETTE[Math.min(cIdx, LAYER_PALETTE.length - 1)];

    const totalComplexity = group.list.reduce((s, f) => s + f.complexity, 0);
    const totalLines = group.list.reduce((s, f) => s + f.codeLines, 0);
    const maxTitleChars = Math.max(10, Math.floor((colW - (mode === 'layered' ? 58 : 38)) / 6.7));

    columns.push({
      id: group.id,
      title: mode === 'directory' ? truncateMiddle(group.label, maxTitleChars) : group.label,
      fullTitle: group.label,
      subtitle:
        mode === 'directory'
          ? `${group.list.length} 文件 · ${totalLines} 行 · 复杂度 ${totalComplexity}`
          : `${group.list.length} 文件 · 总复杂度 ${totalComplexity}`,
      badge: group.badge,
      x: colX,
      y: colY,
      w: colW,
      h: colH,
      index: cIdx,
      accent: palette.accent,
      bg: palette.bg,
      headerBg: palette.headerBg,
      border: palette.border,
    });

    const usableH = colH - colInnerTop - colInnerBottom;
    const listLen = group.list.length;
    const effectiveStep = Math.max(68, Math.min(110, usableH / Math.max(1, listLen)));
    const firstNodeY =
      colY + colInnerTop + Math.max(0, (usableH - ((listLen - 1) * effectiveStep + NODE_H)) / 2);

    group.list.forEach((file, rIdx) => {
      nodes.push({
        file,
        x: colX + (colW - NODE_W) / 2,
        y: firstNodeY + rIdx * effectiveStep,
        w: NODE_W,
        h: NODE_H,
        layer: cIdx,
        colId: group.id,
      });
    });
  });

  return { nodes, columns, canvasW, canvasH };
}

export function computeGraphLayout(
  files: FileNode[],
  edges: DependencyEdge[],
  mode: 'layered' | 'directory'
): PositionedNode[] {
  return computeFullLayout(files, edges, mode).nodes;
}

export function DependencyGraphView({ snapshot, selectedFileId, recentChangedIds, onlyCircularDefault = false, onSelectFile }: DependencyGraphViewProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [layoutMode, setLayoutMode] = useState<'layered' | 'directory'>('layered');
  const [dragMode, setDragMode] = useState<'pan' | 'node'>('pan');
  const [query, setQuery] = useState('');
  const [langFilter, setLangFilter] = useState<'all' | LanguageType>('all');
  const [onlyCircular, setOnlyCircular] = useState(onlyCircularDefault);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragOverrides, setDragOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [draggingNode, setDraggingNode] = useState<{ id: string; startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const [panning, setPanning] = useState<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const dragMovedRef = useRef(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => { panRef.current = pan; }, [pan]);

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

  const layout = useMemo(() => computeFullLayout(filteredFiles, filteredEdges, layoutMode), [filteredFiles, filteredEdges, layoutMode]);
  const { nodes: basePositions, columns, canvasW, canvasH } = layout;

  const canvasSizeRef = useRef({ w: canvasW, h: canvasH });
  useEffect(() => {
    canvasSizeRef.current = { w: canvasW, h: canvasH };
  }, [canvasW, canvasH]);

  // Smooth cursor-centered wheel zoom (non-passive)
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const { w, h } = canvasSizeRef.current;
      const sx = ((e.clientX - rect.left) / rect.width) * w;
      const sy = ((e.clientY - rect.top) / rect.height) * h;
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
  }, [snapshot.files.length, langFilter, onlyCircular]);

  const zoomByCenter = (factor: number) => {
    const nextZoom = clampZoom(zoom * factor);
    const cx = canvasW / 2;
    const cy = canvasH / 2;
    const wx = (cx - pan.x) / zoom;
    const wy = (cy - pan.y) / zoom;
    setZoom(nextZoom);
    setPan({ x: cx - wx * nextZoom, y: cy - wy * nextZoom });
  };

  const nodeMap = useMemo(() => {
    const map = new Map<string, PositionedNode>();
    for (const p of basePositions) {
      const ov = dragOverrides[p.file.id];
      map.set(p.file.id, ov ? { ...p, x: ov.x, y: ov.y } : p);
    }
    return map;
  }, [basePositions, dragOverrides]);

  const activeFocusId = hoveredId || selectedFileId;
  const activeColId = activeFocusId ? nodeMap.get(activeFocusId)?.colId || null : null;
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

  const getSvgScale = () => {
    const rect = svgRef.current?.getBoundingClientRect();
    return {
      x: rect && rect.width ? canvasW / rect.width : 1,
      y: rect && rect.height ? canvasH / rect.height : 1,
    };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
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

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingNode) {
      const dxPx = e.clientX - draggingNode.startX;
      const dyPx = e.clientY - draggingNode.startY;
      if (!draggingNode.moved && Math.hypot(dxPx, dyPx) < 4) return;
      if (!draggingNode.moved) {
        dragMovedRef.current = true;
        setDraggingNode((prev) => (prev ? { ...prev, moved: true } : null));
      }
      const scale = getSvgScale();
      setDragOverrides((prev) => ({
        ...prev,
        [draggingNode.id]: {
          x: draggingNode.origX + (dxPx * scale.x) / zoom,
          y: draggingNode.origY + (dyPx * scale.y) / zoom,
        },
      }));
      return;
    }
    if (panning) {
      const dxPx = e.clientX - panning.startX;
      const dyPx = e.clientY - panning.startY;
      if (!panning.moved && Math.hypot(dxPx, dyPx) < 4) return;
      if (!panning.moved) {
        dragMovedRef.current = true;
        setPanning((prev) => (prev ? { ...prev, moved: true } : null));
      }
      const scale = getSvgScale();
      setPan({
        x: panning.origX + dxPx * scale.x,
        y: panning.origY + dyPx * scale.y,
      });
    }
  };

  const availableLangs = (Object.keys(snapshot.summary.languageCounts) as LanguageType[]).filter((l) => snapshot.summary.languageCounts[l] > 0);

  return (
    <div className="flex h-full min-h-[520px] flex-col gap-3 lg:min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-md bg-slate-100 p-0.5">
            <button onClick={() => { setLayoutMode('layered'); setDragOverrides({}); setPan({ x: 0, y: 0 }); setZoom(1); }} className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${layoutMode === 'layered' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>分层视图</button>
            <button onClick={() => { setLayoutMode('directory'); setDragOverrides({}); setPan({ x: 0, y: 0 }); setZoom(1); }} className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${layoutMode === 'directory' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>目录分列</button>
          </div>

          <div className="flex items-center rounded-md bg-slate-100 p-0.5">
            <button
              onClick={() => setDragMode('pan')}
              title="拖拽任意位置移动整个展示窗口"
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${dragMode === 'pan' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              <Hand className="h-3.5 w-3.5" />
              <span>平移画布</span>
            </button>
            <button
              onClick={() => setDragMode('node')}
              title="拖拽单个节点调整位置"
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${dragMode === 'node' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              <Move className="h-3.5 w-3.5" />
              <span>移动节点</span>
            </button>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索高亮节点..." className="w-40 rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none" />
          </div>
          <select value={langFilter} onChange={(e) => setLangFilter(e.target.value as 'all' | LanguageType)} className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none">
            <option value="all">全部语言</option>
            {availableLangs.map((lang) => <option key={lang} value={lang}>{LANGUAGE_LABELS[lang]}</option>)}
          </select>
          <button onClick={() => setOnlyCircular((v) => !v)} className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${onlyCircular ? 'border-red-300 bg-red-50 text-red-700' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>仅循环依赖 ({snapshot.circularGroups.length})</button>
        </div>

        <div className="flex items-center gap-1.5">
          <button onClick={() => zoomByCenter(1 / 1.2)} title="缩小" aria-label="缩小关系图" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><ZoomOut className="h-3.5 w-3.5" /></button>
          <span className="w-11 text-center font-mono text-[11px] text-slate-600 tabular-nums">{Math.round(zoom * 100)}%</span>
          <button onClick={() => zoomByCenter(1.2)} title="放大" aria-label="放大关系图" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><ZoomIn className="h-3.5 w-3.5" /></button>
          <button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); setDragOverrides({}); }} title="重置布局与缩放" aria-label="重置视图" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><RotateCcw className="h-3.5 w-3.5" /></button>
          <button onClick={handleExportSvg} className="ml-1 inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"><Download className="h-3.5 w-3.5" />{exportNotice || '导出 SVG'}</button>
        </div>
      </div>

      <div className="relative flex min-h-[420px] flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white lg:min-h-0">
        {filteredFiles.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-slate-500">
            <Maximize2 className="mb-2 h-6 w-6 text-slate-300" />
            <p>{onlyCircular ? '当前筛选范围内没有检测到循环依赖节点。' : '当前筛选条件下没有可展示的文件节点。'}</p>
            {onlyCircular && <button onClick={() => setOnlyCircular(false)} className="mt-3 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">显示全部文件</button>}
          </div>
        ) : (
          <div className="relative flex-1 overflow-hidden">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${canvasW} ${canvasH}`}
              preserveAspectRatio="xMidYMid meet"
              className="h-full w-full cursor-grab select-none bg-[#fbfdff] active:cursor-grabbing"
              onPointerDown={handleSvgPointerDown}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={() => { setDraggingNode(null); setPanning(null); }}
              onPointerLeave={() => { setDraggingNode(null); setPanning(null); }}
            >
              <defs>
                <pattern id="codelens-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M 24 0 L 0 0 0 24" fill="none" stroke="#e2e8f0" strokeWidth="0.6" /></pattern>
                <marker id="arrow-normal" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#94a3b8" /></marker>
                <marker id="arrow-down" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#2563eb" /></marker>
                <marker id="arrow-up" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#059669" /></marker>
                <marker id="arrow-cycle" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#dc2626" /></marker>
              </defs>
              <rect width={canvasW} height={canvasH} fill="url(#codelens-grid)" />
              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {/* Directory Swimlanes or Architectural Layer Bands */}
                {columns.map((col, idx) => {
                  const isColActive = activeColId === col.id;
                  const nextCol = columns[idx + 1];
                  return (
                    <g key={col.id}>
                      {/* Column / Layer Container */}
                      <rect
                        x={col.x}
                        y={col.y}
                        width={col.w}
                        height={col.h}
                        rx={10}
                        fill={col.bg}
                        stroke={isColActive ? col.accent : col.border}
                        strokeWidth={isColActive ? 1.8 : 1.1}
                        strokeDasharray={layoutMode === 'layered' ? '5 4' : undefined}
                        opacity={isColActive ? 1 : 0.96}
                      />

                      {/* Header Background */}
                      <rect
                        x={col.x}
                        y={col.y}
                        width={col.w}
                        height={HEADER_H}
                        rx={10}
                        fill={col.headerBg}
                        stroke={isColActive ? col.accent : col.border}
                        strokeWidth={isColActive ? 1.6 : 1}
                      />
                      {/* Square off bottom corners of header */}
                      <rect
                        x={col.x + 1}
                        y={col.y + HEADER_H - 10}
                        width={col.w - 2}
                        height={10}
                        fill={col.headerBg}
                      />
                      {/* Top Accent Stripe */}
                      <rect
                        x={col.x + 10}
                        y={col.y}
                        width={col.w - 20}
                        height={3}
                        rx={1.5}
                        fill={col.accent}
                      />
                      {/* Header Bottom Divider */}
                      <line
                        x1={col.x}
                        y1={col.y + HEADER_H}
                        x2={col.x + col.w}
                        y2={col.y + HEADER_H}
                        stroke={isColActive ? col.accent : col.border}
                        strokeWidth={1}
                      />

                      {layoutMode === 'directory' ? (
                        <>
                          <title>{col.fullTitle}</title>
                          {/* Folder Glyph */}
                          <path
                            d={`M ${col.x + 12} ${col.y + 15} h 5 l 1.5 2 h 5.5 a 1 1 0 0 1 1 1 v 6 a 1 1 0 0 1 -1 1 h -12 a 1 1 0 0 1 -1 -1 v -8 a 1 1 0 0 1 1 -1 z`}
                            fill={col.accent}
                            opacity={0.85}
                          />
                          <text
                            x={col.x + 30}
                            y={col.y + 24}
                            fontSize="11.5"
                            fontWeight="700"
                            fontFamily="JetBrains Mono, monospace"
                            fill="#0f172a"
                          >
                            {col.title}
                          </text>
                        </>
                      ) : (
                        <>
                          <title>{`${col.badge} · ${col.fullTitle}`}</title>
                          {/* Layer Badge Pill */}
                          <rect
                            x={col.x + 12}
                            y={col.y + 11}
                            width={28}
                            height={18}
                            rx={4}
                            fill={col.accent}
                          />
                          <text
                            x={col.x + 26}
                            y={col.y + 23.5}
                            textAnchor="middle"
                            fontSize="10"
                            fontWeight="700"
                            fontFamily="JetBrains Mono, monospace"
                            fill="#ffffff"
                          >
                            {col.badge}
                          </text>
                          <text
                            x={col.x + 48}
                            y={col.y + 24}
                            fontSize="12"
                            fontWeight="700"
                            fontFamily="DM Sans, sans-serif"
                            fill="#0f172a"
                          >
                            {col.title}
                          </text>
                        </>
                      )}

                      {/* Stats Subtitle */}
                      <text
                        x={col.x + 12}
                        y={col.y + 42}
                        fontSize="10"
                        fontFamily="DM Sans, sans-serif"
                        fill="#475569"
                      >
                        {col.subtitle}
                      </text>

                      {/* Flow Chevron between Layers */}
                      {layoutMode === 'layered' && nextCol && (
                        <g transform={`translate(${col.x + col.w + COL_GAP / 2}, ${col.y + HEADER_H / 2})`}>
                          <circle r={9} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1} />
                          <path
                            d="M -2 -3.5 L 2 0 L -2 3.5"
                            fill="none"
                            stroke="#64748b"
                            strokeWidth={1.6}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </g>
                      )}
                    </g>
                  );
                })}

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
                      className={dragMode === 'node' ? 'cursor-move' : 'cursor-grab active:cursor-grabbing'}
                      onMouseEnter={() => setHoveredId(file.id)}
                      onMouseLeave={() => setHoveredId(null)}
                      onPointerDown={(e) => {
                        if (dragMode !== 'node' || e.button !== 0) return;
                        e.stopPropagation();
                        dragMovedRef.current = false;
                        setDraggingNode({ id: file.id, startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y, moved: false });
                      }}
                      onClick={(e) => {
                        if (dragMovedRef.current) return;
                        e.stopPropagation();
                        onSelectFile(file.id);
                      }}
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
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-blue-600" />下游引用 (Imports)</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-emerald-600" />上游被引用 (Used by)</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-red-600" />循环依赖环路</span>
          </div>
          <span className="text-slate-400">
            {dragMode === 'pan'
              ? '当前：拖拽任意位置平移展示窗口 · 滚轮缩放 · 点击节点查看详情'
              : '当前：拖拽节点调整位置 · 拖拽空白处平移窗口 · 滚轮缩放'}
          </span>
        </div>
      </div>
    </div>
  );
}
