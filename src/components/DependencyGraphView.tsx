import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Crosshair, Download, GitFork, Hand, Maximize2, Move, RotateCcw, Search, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { DependencyEdge, FileNode, LanguageType, ProjectSnapshot } from '../types/analysis';
import { exportSvgElement } from '../utils/exportUtils';
import { formatBytes, getComplexityColor, LANGUAGE_LABELS } from '../utils/metrics';

interface DependencyGraphViewProps {
  snapshot: ProjectSnapshot;
  selectedFileId: string | null;
  recentChangedIds: Set<string>;
  onlyCircularDefault?: boolean;
  focusRequest?: { fileId: string; nonce: number } | null;
  highlightGroup?: { label: string; fileIds: string[]; nonce: number } | null;
  onClearHighlightGroup?: () => void;
  rightInset?: number;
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
  subCols: number;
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
const BASE_CANVAS_H = 680;
const NODE_W = 164;
const NODE_H = 54;
const SUB_COL_GAP = 14;
const ROW_STEP = 68;
const MIN_ZOOM = 0.08;
const MAX_ZOOM = 3.0;
const HEADER_H = 54;
const PAD_X = 28;
const PAD_TOP = 20;
const PAD_BOTTOM = 24;
const COL_PAD_X = 16;
const COL_GAP = 32;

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
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(z.toFixed(3))));
}

function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 6) return `${text.slice(0, maxChars - 1)}…`;
  const left = Math.ceil((maxChars - 1) * 0.45);
  const right = maxChars - 1 - left;
  return `${text.slice(0, left)}…${text.slice(text.length - right)}`;
}

function computeSubCols(count: number, mode: 'layered' | 'directory'): number {
  if (mode === 'layered') {
    if (count <= 10) return 1;
    const targetRows = count > 80 ? 18 : count > 40 ? 14 : count > 20 ? 11 : 10;
    return Math.min(5, Math.max(2, Math.ceil(count / targetRows)));
  }
  if (count <= 12) return 1;
  return Math.min(3, Math.max(2, Math.ceil(count / 12)));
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
    for (const f of files) {
      outMap.set(f.id, []);
      inCount.set(f.id, 0);
    }
    for (const e of edges) {
      if (validIds.has(e.source) && validIds.has(e.target) && e.source !== e.target) {
        outMap.get(e.source)!.push(e.target);
        inCount.set(e.target, (inCount.get(e.target) || 0) + 1);
      }
    }

    const layerMap = new Map<string, number>();
    const bfsFromSeeds = (seeds: string[]) => {
      const queue = [...seeds];
      let head = 0;
      while (head < queue.length && head < files.length * 4) {
        const cur = queue[head++];
        const curLayer = layerMap.get(cur) || 0;
        if (curLayer >= 6) continue;
        for (const next of outMap.get(cur) || []) {
          if (layerMap.get(next) === undefined) {
            layerMap.set(next, curLayer + 1);
            queue.push(next);
          }
        }
      }
    };

    const roots = files.filter((f) => (inCount.get(f.id) || 0) === 0).map((f) => f.id);
    if (roots.length > 0) {
      for (const r of roots) layerMap.set(r, 0);
      bfsFromSeeds(roots);
    }

    // Spread cyclic or disconnected subgraphs across layers instead of dumping all into Layer 2
    const unvisited = files
      .filter((f) => !layerMap.has(f.id))
      .sort(
        (a, b) =>
          (inCount.get(a.id) || 0) - (inCount.get(b.id) || 0) ||
          (outMap.get(b.id)?.length || 0) - (outMap.get(a.id)?.length || 0)
      );
    for (const f of unvisited) {
      if (layerMap.has(f.id)) continue;
      const startLayer = roots.length === 0 ? 0 : 1;
      layerMap.set(f.id, startLayer);
      bfsFromSeeds([f.id]);
    }

    const buckets = new Map<number, FileNode[]>();
    for (const f of files) {
      const l = layerMap.get(f.id) || 0;
      if (!buckets.has(l)) buckets.set(l, []);
      buckets.get(l)!.push(f);
    }
    const layers = Array.from(buckets.keys()).sort((a, b) => a - b);
    const totalLayers = layers.length;
    grouped = layers.map((layerKey, colIdx) => {
      let roleLabel = '中间层';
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

  // Compute sub-columns and individual column widths so small buckets stay compact
  // and giant buckets (40–100+ files) wrap into clean matrices instead of 7,000px noodles.
  const colMeta = grouped.map((g) => {
    const subCols = computeSubCols(g.list.length, mode);
    const rows = Math.ceil(g.list.length / subCols);
    const minW = subCols * NODE_W + (subCols - 1) * SUB_COL_GAP + COL_PAD_X * 2;
    return { subCols, rows, colW: minW };
  });

  const maxRows = Math.max(1, ...colMeta.map((m) => m.rows));
  const rawTotalW =
    PAD_X * 2 +
    colMeta.reduce((sum, m) => sum + m.colW, 0) +
    COL_GAP * Math.max(0, grouped.length - 1);

  // Only gently widen single-sub-column buckets on small graphs
  if (rawTotalW < BASE_CANVAS_W && colMeta.every((m) => m.subCols === 1)) {
    const extra = Math.min(80, Math.floor((BASE_CANVAS_W - rawTotalW) / Math.max(1, grouped.length)));
    if (extra > 0) {
      colMeta.forEach((m) => {
        m.colW = Math.min(276, m.colW + extra);
      });
    }
  }

  const colInnerTop = HEADER_H + 16;
  const colInnerBottom = 18;
  const isCompactGraph = maxRows <= 8 && grouped.length <= 8;
  const bodyH = Math.max(
    isCompactGraph ? 420 : 280,
    maxRows * ROW_STEP - (ROW_STEP - NODE_H) + 24
  );
  const colH = colInnerTop + bodyH + colInnerBottom;

  const totalContentW =
    colMeta.reduce((sum, m) => sum + m.colW, 0) + COL_GAP * Math.max(0, grouped.length - 1);
  const canvasW = Math.max(BASE_CANVAS_W, totalContentW + PAD_X * 2);
  const canvasH = Math.max(BASE_CANVAS_H, PAD_TOP + colH + PAD_BOTTOM);
  const startX = (canvasW - totalContentW) / 2;

  const nodes: PositionedNode[] = [];
  const columns: GraphColumn[] = [];
  let cursorX = startX;

  grouped.forEach((group, cIdx) => {
    const { subCols, rows, colW } = colMeta[cIdx];
    const colX = cursorX;
    const colY = PAD_TOP;
    cursorX += colW + COL_GAP;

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
          ? `${group.list.length} 文件 · ${totalLines} 行 · 复杂度 ${totalComplexity}${subCols > 1 ? ` · ${subCols}列` : ''}`
          : `${group.list.length} 文件 · 总复杂度 ${totalComplexity}${subCols > 1 ? ` · ${subCols}列` : ''}`,
      badge: group.badge,
      subCols,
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
    const effectiveStep =
      subCols === 1
        ? Math.max(ROW_STEP, Math.min(104, usableH / Math.max(1, rows)))
        : ROW_STEP;
    const usedGridH = (rows - 1) * effectiveStep + NODE_H;
    const firstNodeY =
      colY + colInnerTop + (isCompactGraph ? Math.max(0, (usableH - usedGridH) / 2) : 6);
    const innerGridW = subCols * NODE_W + (subCols - 1) * SUB_COL_GAP;
    const firstNodeX = colX + (colW - innerGridW) / 2;

    // Column-major fill so related files stay vertically grouped inside each sub-column
    group.list.forEach((file, idx) => {
      const sCol = Math.floor(idx / rows);
      const sRow = idx % rows;
      nodes.push({
        file,
        x: firstNodeX + sCol * (NODE_W + SUB_COL_GAP),
        y: firstNodeY + sRow * effectiveStep,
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

export function DependencyGraphView({
  snapshot,
  selectedFileId,
  recentChangedIds,
  onlyCircularDefault = false,
  focusRequest = null,
  highlightGroup = null,
  onClearHighlightGroup,
  rightInset = 0,
  onSelectFile,
}: DependencyGraphViewProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ w: 1200, h: 680 });
  const [layoutMode, setLayoutMode] = useState<'layered' | 'directory'>('layered');
  const [dragMode, setDragMode] = useState<'pan' | 'node'>('pan');
  const [query, setQuery] = useState('');
  const [searchIdx, setSearchIdx] = useState(0);
  const [langFilter, setLangFilter] = useState<'all' | LanguageType>('all');
  const [onlyCircular, setOnlyCircular] = useState(onlyCircularDefault);
  const [onlyNeighbors, setOnlyNeighbors] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragOverrides, setDragOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [draggingNode, setDraggingNode] = useState<{ id: string; startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const [panning, setPanning] = useState<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const dragMovedRef = useRef(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredColId, setHoveredColId] = useState<string | null>(null);
  const [pulseState, setPulseState] = useState<{ fileId: string; nonce: number } | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const pulseNonceRef = useRef<number>(0);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const hasMeasuredRef = useRef(false);
  const hasFittedKeyRef = useRef<string>('');
  const pendingFocusRef = useRef<{ fileId: string; nonce: number } | null>(null);
  const lastHandledNonceRef = useRef<number>(0);
  const minimapDraggingRef = useRef(false);

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const viewportRefSize = useRef(viewportSize);
  const rightInsetRef = useRef(rightInset);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => { panRef.current = pan; }, [pan]);
  useEffect(() => { viewportRefSize.current = viewportSize; }, [viewportSize]);
  useEffect(() => { rightInsetRef.current = rightInset; }, [rightInset]);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    };
  }, []);

  useEffect(() => { setOnlyCircular(onlyCircularDefault); }, [onlyCircularDefault]);
  useEffect(() => {
    if (!selectedFileId && onlyNeighbors) setOnlyNeighbors(false);
  }, [selectedFileId, onlyNeighbors]);

  const triggerPulse = useCallback((fileId: string) => {
    const nonce = ++pulseNonceRef.current;
    setPulseState({ fileId, nonce });
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => {
      setPulseState((cur) => (cur && cur.nonce === nonce ? null : cur));
    }, 2600);
  }, []);

  const getUsableViewportWidth = useCallback(() => {
    const { w: vw } = viewportRefSize.current;
    const inset = rightInsetRef.current;
    if (inset > 0 && vw > 640) {
      return Math.max(320, vw - Math.min(inset, vw - 320));
    }
    return vw;
  }, []);

  const circularIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const g of snapshot.circularGroups) g.cycle.forEach((id) => set.add(id));
    return set;
  }, [snapshot.circularGroups]);

  const highlightSet = useMemo(() => {
    return new Set<string>(highlightGroup?.fileIds || []);
  }, [highlightGroup]);

  // Clear restrictive filters when a new highlightGroup arrives from Health view or Inspector
  const lastHighlightNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!highlightGroup || highlightGroup.nonce === lastHighlightNonceRef.current) return;
    lastHighlightNonceRef.current = highlightGroup.nonce;
    if (langFilter !== 'all') setLangFilter('all');
    if (onlyCircular) setOnlyCircular(false);
    if (onlyNeighbors) setOnlyNeighbors(false);
    if (query.trim()) setQuery('');
  }, [highlightGroup, langFilter, onlyCircular, onlyNeighbors, query]);

  const filteredFiles = useMemo(() => {
    const neighborSet = new Set<string>();
    if (onlyNeighbors && selectedFileId) {
      neighborSet.add(selectedFileId);
      for (const e of snapshot.edges) {
        if (e.source === selectedFileId) neighborSet.add(e.target);
        if (e.target === selectedFileId) neighborSet.add(e.source);
      }
    }

    return snapshot.files.filter((f) => {
      if (onlyNeighbors && selectedFileId && !neighborSet.has(f.id)) return false;
      if (langFilter !== 'all' && f.language !== langFilter) return false;
      if (onlyCircular && !circularIdSet.has(f.id)) return false;
      return true;
    });
  }, [snapshot.files, snapshot.edges, circularIdSet, langFilter, onlyCircular, onlyNeighbors, selectedFileId]);

  const hasVisibleNodes = filteredFiles.length > 0;

  // Measure actual pixel viewport so 1 SVG unit === 1 CSS pixel (true 100% readable scale)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        const next = { w: Math.round(rect.width), h: Math.round(rect.height) };
        viewportRefSize.current = next;
        hasMeasuredRef.current = true;
        setViewportSize((prev) =>
          Math.abs(prev.w - next.w) > 1 || Math.abs(prev.h - next.h) > 1 ? next : prev
        );
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasVisibleNodes]);

  const visibleIds = useMemo(() => new Set(filteredFiles.map((f) => f.id)), [filteredFiles]);
  const filteredEdges = useMemo(
    () => snapshot.edges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target) && (!onlyCircular || e.isCircular)),
    [snapshot.edges, visibleIds, onlyCircular]
  );

  const layout = useMemo(() => computeFullLayout(filteredFiles, filteredEdges, layoutMode), [filteredFiles, filteredEdges, layoutMode]);
  const { nodes: basePositions, columns, canvasW, canvasH } = layout;

  const fitBounds = useCallback(
    (bx: number, by: number, bw: number, bh: number, options?: { padding?: number; maxZoom?: number; alignTop?: boolean; respectInset?: boolean }) => {
      const { h: vh } = viewportRefSize.current;
      const vw = options?.respectInset ? getUsableViewportWidth() : viewportRefSize.current.w;
      const pad = options?.padding ?? 24;
      const maxZ = options?.maxZoom ?? 1.0;
      const scaleX = (vw - pad * 2) / Math.max(1, bw);
      const scaleY = (vh - pad * 2) / Math.max(1, bh);
      const nextZoom = clampZoom(Math.min(scaleX, scaleY, maxZ));
      const panX = (vw - bw * nextZoom) / 2 - bx * nextZoom;
      const panY = options?.alignTop
        ? pad - by * nextZoom
        : (vh - bh * nextZoom) / 2 - by * nextZoom;
      const nextPan = { x: panX, y: panY };
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
    },
    [getUsableViewportWidth]
  );

  const fitAll = useCallback(() => {
    fitBounds(0, 0, canvasW, canvasH, { padding: 20, maxZoom: 1.05, respectInset: rightInsetRef.current > 0 });
  }, [canvasW, canvasH, fitBounds]);

  // Fit graph automatically when dataset, filter, or layout mode changes (after viewport measurement)
  useEffect(() => {
    if (filteredFiles.length === 0 || !hasMeasuredRef.current) return;
    if (pendingFocusRef.current) return;
    if (focusRequest && focusRequest.nonce !== lastHandledNonceRef.current) return;
    const key = `${snapshot.projectName}|${snapshot.scannedAt}|${layoutMode}|${langFilter}|${onlyCircular}|${onlyNeighbors ? selectedFileId : ''}|${filteredFiles.length}`;
    if (hasFittedKeyRef.current !== key) {
      hasFittedKeyRef.current = key;
      fitAll();
    }
  }, [focusRequest, snapshot.projectName, snapshot.scannedAt, layoutMode, langFilter, onlyCircular, onlyNeighbors, selectedFileId, filteredFiles.length, viewportSize, fitAll]);

  // Smooth cursor-centered wheel zoom (non-passive, exact CSS pixel space)
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZoom = clampZoom(curZoom * factor);
      const wx = (sx - curPan.x) / curZoom;
      const wy = (sy - curPan.y) / curZoom;
      setZoom(nextZoom);
      setPan({ x: sx - wx * nextZoom, y: sy - wy * nextZoom });
    };
    svg.addEventListener('wheel', handleWheel, { passive: false });
    return () => svg.removeEventListener('wheel', handleWheel);
  }, [filteredFiles.length]);

  const zoomByCenter = (factor: number) => {
    const nextZoom = clampZoom(zoom * factor);
    const cx = getUsableViewportWidth() / 2;
    const cy = viewportSize.h / 2;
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

  const focusNodeById = useCallback(
    (fileId: string, options?: { minZoom?: number; maxZoom?: number; pulse?: boolean }) => {
      const pos = nodeMap.get(fileId);
      if (!pos) return false;
      const minZ = options?.minZoom ?? 1.0;
      const maxZ = options?.maxZoom ?? 1.35;
      const nextZoom = clampZoom(Math.min(maxZ, Math.max(zoomRef.current, minZ)));
      const usableW = getUsableViewportWidth();
      const { h: vh } = viewportRefSize.current;
      const nextPan = {
        x: usableW / 2 - (pos.x + pos.w / 2) * nextZoom,
        y: vh / 2 - (pos.y + pos.h / 2) * nextZoom,
      };
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
      if (options?.pulse !== false) {
        triggerPulse(fileId);
      }
      return true;
    },
    [nodeMap, getUsableViewportWidth, triggerPulse]
  );

  // Receive external focus requests (e.g. from FileInspectorDrawer "在图中定位")
  // Always depends on `focusRequest` so re-clicking locate while already on the graph executes immediately!
  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.nonce !== lastHandledNonceRef.current) {
      lastHandledNonceRef.current = focusRequest.nonce;
      pendingFocusRef.current = focusRequest;

      // Ensure the target node is not hidden by active filters
      const targetFile = snapshot.files.find((f) => f.id === focusRequest.fileId);
      if (targetFile) {
        if (langFilter !== 'all' && targetFile.language !== langFilter) setLangFilter('all');
        if (onlyCircular && !circularIdSet.has(targetFile.id)) setOnlyCircular(false);
        if (onlyNeighbors && selectedFileId !== targetFile.id) setOnlyNeighbors(false);
        if (query.trim() && !targetFile.id.toLowerCase().includes(query.trim().toLowerCase())) setQuery('');
      }
    }

    const req = pendingFocusRef.current;
    if (!req || !hasMeasuredRef.current) return;
    if (!nodeMap.has(req.fileId)) return;
    pendingFocusRef.current = null;
    // Mark current layout key as fitted so auto-fitAll won't override this focus jump
    hasFittedKeyRef.current = `${snapshot.projectName}|${snapshot.scannedAt}|${layoutMode}|${langFilter}|${onlyCircular}|${onlyNeighbors ? selectedFileId : ''}|${filteredFiles.length}`;
    focusNodeById(req.fileId, { minZoom: 1.05, maxZoom: 1.25, pulse: true });
  }, [focusRequest, nodeMap, viewportSize, snapshot.files, snapshot.projectName, snapshot.scannedAt, circularIdSet, layoutMode, langFilter, onlyCircular, onlyNeighbors, selectedFileId, filteredFiles.length, query, focusNodeById]);

  const setExactReadableZoom = () => {
    const targetZoom = 1.0;
    if (selectedFileId && nodeMap.has(selectedFileId)) {
      const pos = nodeMap.get(selectedFileId)!;
      const usableW = getUsableViewportWidth();
      setZoom(targetZoom);
      setPan({
        x: usableW / 2 - (pos.x + pos.w / 2) * targetZoom,
        y: viewportSize.h / 2 - (pos.y + pos.h / 2) * targetZoom,
      });
      triggerPulse(selectedFileId);
      return;
    }
    const cx = getUsableViewportWidth() / 2;
    const cy = viewportSize.h / 2;
    const wx = (cx - pan.x) / zoom;
    const wy = (cy - pan.y) / zoom;
    setZoom(targetZoom);
    setPan({ x: cx - wx * targetZoom, y: cy - wy * targetZoom });
  };

  const focusColumn = (col: GraphColumn) => {
    const usableW = getUsableViewportWidth();
    const readableZoom = clampZoom(Math.min((usableW - 48) / Math.max(1, col.w), 1.05));
    const finalZoom = Math.max(readableZoom, 0.85);
    const panX = (usableW - col.w * finalZoom) / 2 - col.x * finalZoom;
    const panY = 24 - col.y * finalZoom;
    setZoom(finalZoom);
    setPan({ x: panX, y: panY });
  };

  const focusSelectedNode = () => {
    if (!selectedFileId) return;
    focusNodeById(selectedFileId, { minZoom: 1.0, maxZoom: 1.25, pulse: true });
  };

  const activeFocusId = hoveredId || selectedFileId;
  const activeColId = hoveredColId || (activeFocusId ? nodeMap.get(activeFocusId)?.colId || null : null);
  const searchLower = query.trim().toLowerCase();
  const matchedIds = useMemo(() => {
    if (!searchLower) return [];
    return filteredFiles.filter((f) => f.id.toLowerCase().includes(searchLower)).map((f) => f.id);
  }, [filteredFiles, searchLower]);

  useEffect(() => {
    setSearchIdx(0);
  }, [searchLower]);

  const jumpToSearchMatch = (delta: number) => {
    if (matchedIds.length === 0) return;
    const nextIdx = (searchIdx + delta + matchedIds.length) % matchedIds.length;
    setSearchIdx(nextIdx);
    const targetId = matchedIds[nextIdx];
    onSelectFile(targetId);
    focusNodeById(targetId, { minZoom: 1.0, maxZoom: 1.25, pulse: true });
  };

  const isDenseGraph = filteredEdges.length > 80;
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
    if (
      exportSvgElement(svgRef.current, `${snapshot.projectName}-dependencies.svg`, {
        viewBox: `0 0 ${canvasW} ${canvasH}`,
        width: canvasW,
        height: canvasH,
        resetWorldTransform: true,
      })
    ) {
      setExportNotice('已导出 SVG 矢量图');
      window.setTimeout(() => setExportNotice(null), 2200);
    }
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
      setDragOverrides((prev) => ({
        ...prev,
        [draggingNode.id]: {
          x: draggingNode.origX + dxPx / zoom,
          y: draggingNode.origY + dyPx / zoom,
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
      setPan({
        x: panning.origX + dxPx,
        y: panning.origY + dyPx,
      });
    }
  };

  const availableLangs = (Object.keys(snapshot.summary.languageCounts) as LanguageType[]).filter((l) => snapshot.summary.languageCounts[l] > 0);
  const canFocusSelected = Boolean(selectedFileId && nodeMap.has(selectedFileId));

  // Partition edges so highlighted & circular edges always paint above background edges
  const { backgroundEdges, highlightedEdges } = useMemo(() => {
    const bg: DependencyEdge[] = [];
    const hi: DependencyEdge[] = [];
    for (const edge of filteredEdges) {
      const isDown = activeFocusId === edge.source;
      const isUp = activeFocusId === edge.target;
      if (isDown || isUp || edge.isCircular) hi.push(edge);
      else bg.push(edge);
    }
    return { backgroundEdges: bg, highlightedEdges: hi };
  }, [filteredEdges, activeFocusId]);

  const renderEdge = (edge: DependencyEdge) => {
    const src = nodeMap.get(edge.source);
    const tgt = nodeMap.get(edge.target);
    if (!src || !tgt) return null;
    const isDown = activeFocusId === edge.source;
    const isUp = activeFocusId === edge.target;
    const isHighlighted = isDown || isUp;
    const dimmed = Boolean(activeFocusId) && !isHighlighted;
    const sameSubCol = Math.abs(src.x - tgt.x) < 12;
    const y1 = src.y + src.h / 2;
    const y2 = tgt.y + tgt.h / 2;

    let pathD: string;
    if (sameSubCol) {
      const bulge = Math.min(42, 16 + Math.abs(y2 - y1) * 0.08);
      pathD = `M ${src.x + src.w} ${y1} C ${src.x + src.w + bulge} ${y1}, ${tgt.x + tgt.w + bulge} ${y2}, ${tgt.x + tgt.w} ${y2}`;
    } else {
      const x1 = src.x + (src.x <= tgt.x ? src.w : 0);
      const x2 = tgt.x + (src.x <= tgt.x ? 0 : tgt.w);
      const dx = Math.abs(x2 - x1);
      const cp = Math.min(180, dx * 0.45);
      pathD = `M ${x1} ${y1} C ${src.x <= tgt.x ? x1 + cp : x1 - cp} ${y1}, ${src.x <= tgt.x ? x2 - cp : x2 + cp} ${y2}, ${x2} ${y2}`;
    }

    let stroke = '#cbd5e1';
    let marker = 'url(#arrow-normal)';
    let width = isDenseGraph ? 1.0 : 1.35;
    let opacity = isDenseGraph ? 0.28 : 0.72;

    if (edge.isCircular) {
      stroke = '#dc2626';
      marker = 'url(#arrow-cycle)';
      width = isHighlighted ? 2.4 : 1.85;
      opacity = dimmed ? 0.14 : 0.92;
    } else if (isDown) {
      stroke = '#2563eb';
      marker = 'url(#arrow-down)';
      width = 2.2;
      opacity = 0.96;
    } else if (isUp) {
      stroke = '#059669';
      marker = 'url(#arrow-up)';
      width = 2.2;
      opacity = 0.96;
    } else if (dimmed) {
      opacity = isDenseGraph ? 0.06 : 0.15;
    }

    return (
      <path
        key={edge.id}
        d={pathD}
        fill="none"
        stroke={stroke}
        strokeWidth={width}
        strokeDasharray={edge.isCircular ? '5 3' : undefined}
        opacity={opacity}
        markerEnd={dimmed && isDenseGraph ? undefined : marker}
      />
    );
  };

  return (
    <div className="flex h-full min-h-[520px] flex-col gap-3 lg:min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-md bg-slate-100 p-0.5">
            <button onClick={() => { setLayoutMode('layered'); setDragOverrides({}); }} className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${layoutMode === 'layered' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>分层视图</button>
            <button onClick={() => { setLayoutMode('directory'); setDragOverrides({}); }} className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${layoutMode === 'directory' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>目录分列</button>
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

          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  jumpToSearchMatch(e.shiftKey ? -1 : 1);
                }
              }}
              placeholder="搜索并定位节点..."
              className={`rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none ${
                searchLower ? 'w-44 pr-16 sm:w-52' : 'w-36 pr-2.5 sm:w-40'
              }`}
            />
            {searchLower && (
              <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 text-[10px] text-slate-500">
                <span className="px-0.5 font-mono tabular-nums">
                  {matchedIds.length === 0 ? '0' : `${(searchIdx % matchedIds.length) + 1}/${matchedIds.length}`}
                </span>
                <button
                  type="button"
                  disabled={matchedIds.length === 0}
                  onClick={() => jumpToSearchMatch(-1)}
                  title="上一个匹配 (Shift+Enter)"
                  className="rounded p-0.5 hover:bg-slate-200 disabled:opacity-30"
                >
                  <ChevronUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={matchedIds.length === 0}
                  onClick={() => jumpToSearchMatch(1)}
                  title="下一个匹配 (Enter)"
                  className="rounded p-0.5 hover:bg-slate-200 disabled:opacity-30"
                >
                  <ChevronDown className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
          <select value={langFilter} onChange={(e) => setLangFilter(e.target.value as 'all' | LanguageType)} className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none">
            <option value="all">全部语言</option>
            {availableLangs.map((lang) => <option key={lang} value={lang}>{LANGUAGE_LABELS[lang]}</option>)}
          </select>
          <button onClick={() => setOnlyCircular((v) => !v)} className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${onlyCircular ? 'border-red-300 bg-red-50 text-red-700' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>仅循环依赖 ({snapshot.circularGroups.length})</button>
          {selectedFileId && (
            <button
              onClick={() => setOnlyNeighbors((v) => !v)}
              title="仅保留当前选中文件及其直接上下游依赖"
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                onlyNeighbors
                  ? 'border-blue-300 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <GitFork className="h-3 w-3" />
              <span>仅看关联</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button onClick={() => zoomByCenter(1 / 1.25)} title="缩小" aria-label="缩小关系图" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><ZoomOut className="h-3.5 w-3.5" /></button>
          <button
            onClick={setExactReadableZoom}
            title="点击切换到 100% 原始清晰尺寸"
            className="w-12 rounded-md border border-transparent py-1 text-center font-mono text-[11px] font-medium text-slate-700 tabular-nums hover:border-slate-200 hover:bg-slate-50"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button onClick={() => zoomByCenter(1.25)} title="放大（最大 300% 原始清晰尺寸）" aria-label="放大关系图" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><ZoomIn className="h-3.5 w-3.5" /></button>
          <button onClick={setExactReadableZoom} title="切换 1:1 原始尺寸（清晰阅读文字）" className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap">1:1</button>
          <button onClick={fitAll} title="缩放以适应全部节点" className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"><Maximize2 className="h-3 w-3" />适应</button>
          {canFocusSelected && (
            <button onClick={focusSelectedNode} title="聚焦并放大当前选中节点" className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap"><Crosshair className="h-3 w-3" />定位</button>
          )}
          <button onClick={() => { setDragOverrides({}); setOnlyNeighbors(false); fitAll(); }} title="重置布局与视角" aria-label="重置视图" className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><RotateCcw className="h-3.5 w-3.5" /></button>
          <button onClick={handleExportSvg} className="ml-0.5 inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"><Download className="h-3.5 w-3.5" />{exportNotice || '导出 SVG'}</button>
        </div>
      </div>

      <div className="relative flex min-h-[420px] flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white lg:min-h-0">
        {highlightGroup && highlightGroup.fileIds.length > 0 && (
          <div className="absolute left-3 top-3 z-10 flex items-center gap-2 rounded-md border border-rose-200 bg-white/95 px-3 py-1.5 text-xs shadow-sm backdrop-blur-xs">
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            <span className="font-medium text-slate-800">
              当前高亮：{highlightGroup.label}（{highlightGroup.fileIds.length} 个文件）
            </span>
            {onClearHighlightGroup && (
              <button
                onClick={onClearHighlightGroup}
                className="ml-1 inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-3 w-3" />
                清除
              </button>
            )}
          </div>
        )}
        {filteredFiles.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-slate-500">
            <Maximize2 className="mb-2 h-6 w-6 text-slate-300" />
            <p>{onlyCircular ? '当前筛选范围内没有检测到循环依赖节点。' : '当前筛选条件下没有可展示的文件节点。'}</p>
            {onlyCircular && <button onClick={() => setOnlyCircular(false)} className="mt-3 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">显示全部文件</button>}
          </div>
        ) : (
          <div ref={viewportRef} className="relative flex-1 overflow-hidden">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${viewportSize.w} ${viewportSize.h}`}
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
              <rect data-graph-bg="true" width={viewportSize.w} height={viewportSize.h} fill="url(#codelens-grid)" />
              <g data-graph-world="true" transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {/* Directory Swimlanes or Architectural Layer Bands */}
                {columns.map((col, idx) => {
                  const isColActive = activeColId === col.id;
                  const nextCol = columns[idx + 1];
                  const borderW = zoom < 0.35 ? (isColActive ? 3 : 2) : isColActive ? 1.8 : 1.1;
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
                        strokeWidth={borderW}
                        strokeDasharray={layoutMode === 'layered' ? '5 4' : undefined}
                        opacity={isColActive ? 1 : 0.96}
                      />

                      {/* Clickable Header: Click to zoom cleanly into this layer/directory */}
                      <g
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredColId(col.id)}
                        onMouseLeave={() => setHoveredColId(null)}
                        onClick={(e) => {
                          if (dragMovedRef.current) return;
                          e.stopPropagation();
                          focusColumn(col);
                        }}
                      >
                        <title>{`${layoutMode === 'layered' ? `${col.badge} · ` : ''}${col.fullTitle}（点击放大定位到该列）`}</title>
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
                        <rect
                          x={col.x + 1}
                          y={col.y + HEADER_H - 10}
                          width={col.w - 2}
                          height={10}
                          fill={col.headerBg}
                        />
                        <rect
                          x={col.x + 10}
                          y={col.y}
                          width={col.w - 20}
                          height={3}
                          rx={1.5}
                          fill={col.accent}
                        />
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

                        <text
                          x={col.x + 12}
                          y={col.y + 42}
                          fontSize="10"
                          fontFamily="DM Sans, sans-serif"
                          fill="#475569"
                        >
                          {col.subtitle}
                        </text>
                      </g>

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

                {backgroundEdges.map(renderEdge)}
                {highlightedEdges.map(renderEdge)}

                {Array.from(nodeMap.values()).map((pos) => {
                  const { file } = pos;
                  const isSelected = selectedFileId === file.id;
                  const isPulsing = pulseState?.fileId === file.id;
                  const isMatched = searchLower.length > 0 && file.id.toLowerCase().includes(searchLower);
                  const isGroupHighlighted = highlightSet.size > 0 && highlightSet.has(file.id);
                  const isRecent = recentChangedIds.has(file.id);
                  const dimmed =
                    (Boolean(activeFocusId) && !relatedSet.has(file.id)) ||
                    (searchLower.length > 0 && !isMatched) ||
                    (highlightSet.size > 0 && !isGroupHighlighted && !isSelected);
                  return (
                    <g
                      key={file.id}
                      transform={`translate(${pos.x}, ${pos.y})`}
                      opacity={dimmed ? 0.24 : 1}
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
                      <title>{file.id}</title>
                      {isPulsing && pulseState && (
                        <g key={pulseState.nonce}>
                          <rect x={-6} y={-6} width={pos.w + 12} height={pos.h + 12} rx={11} fill="none" stroke="#2563eb" strokeWidth={2.5} opacity={0.9}>
                            <animate attributeName="opacity" values="0.95;0.15;0.95" dur="0.75s" repeatCount="3" />
                            <animate attributeName="stroke-width" values="3.5;1.5;3.5" dur="0.75s" repeatCount="3" />
                          </rect>
                          <rect x={-12} y={-12} width={pos.w + 24} height={pos.h + 24} rx={15} fill="none" stroke="#3b82f6" strokeWidth={1.8}>
                            <animate attributeName="opacity" values="0.85;0;0.85" dur="0.75s" repeatCount="3" />
                          </rect>
                        </g>
                      )}
                      <rect width={pos.w} height={pos.h} rx={7} fill={isSelected ? '#eff6ff' : isGroupHighlighted ? '#fff1f2' : '#ffffff'} stroke={isSelected ? '#2563eb' : isGroupHighlighted ? '#e11d48' : isRecent ? '#f59e0b' : isMatched ? '#2563eb' : '#cbd5e1'} strokeWidth={isSelected || isGroupHighlighted || isRecent || isMatched ? 2.2 : 1} />
                      <rect x={8} y={6} width={18} height={3} rx={1.5} fill={getComplexityColor(file.complexity)} />
                      <text x={pos.w - 8} y={12} textAnchor="end" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#64748b">{file.language.toUpperCase()}</text>
                      <text x={8} y={28} fontSize="11.5" fontWeight="600" fontFamily="JetBrains Mono, monospace" fill="#0f172a">{file.name.length > 19 ? `${file.name.slice(0, 18)}…` : file.name}</text>
                      <text x={8} y={44} fontSize="9.5" fontFamily="DM Sans, sans-serif" fill="#64748b">{formatBytes(file.sizeBytes)} · {file.functions.length} 函数 · 复杂度 {file.complexity}</text>
                    </g>
                  );
                })}
              </g>
            </svg>

            {/* Interactive Bottom-Left Minimap (always clear of right Inspector Drawer) */}
            {(filteredFiles.length > 12 || zoom > 0.85) && (() => {
              const mmW = 168;
              const mmH = 104;
              const pad = 6;
              const scale = Math.min((mmW - pad * 2) / Math.max(1, canvasW), (mmH - pad * 2) / Math.max(1, canvasH));
              const ox = (mmW - canvasW * scale) / 2;
              const oy = (mmH - canvasH * scale) / 2;
              const vpX = ox + (-pan.x / zoom) * scale;
              const vpY = oy + (-pan.y / zoom) * scale;
              const vpW = (getUsableViewportWidth() / zoom) * scale;
              const vpH = (viewportSize.h / zoom) * scale;

              const jumpByMinimap = (e: React.PointerEvent<SVGSVGElement>) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const mx = e.clientX - rect.left;
                const my = e.clientY - rect.top;
                const wx = (mx - ox) / scale;
                const wy = (my - oy) / scale;
                const usableW = getUsableViewportWidth();
                setPan({
                  x: usableW / 2 - wx * zoomRef.current,
                  y: viewportRefSize.current.h / 2 - wy * zoomRef.current,
                });
              };

              return (
                <div className="absolute bottom-3 left-3 hidden overflow-hidden rounded-md border border-slate-200 bg-white/95 shadow-md backdrop-blur-xs sm:block">
                  <svg
                    width={mmW}
                    height={mmH}
                    className="block cursor-crosshair select-none"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      minimapDraggingRef.current = true;
                      jumpByMinimap(e);
                    }}
                    onPointerMove={(e) => {
                      if (!minimapDraggingRef.current) return;
                      e.stopPropagation();
                      jumpByMinimap(e);
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      minimapDraggingRef.current = false;
                    }}
                  >
                    <title>点击或拖拽小地图快速跳转视角</title>
                    {columns.map((col) => (
                      <rect
                        key={col.id}
                        x={ox + col.x * scale}
                        y={oy + col.y * scale}
                        width={Math.max(1, col.w * scale)}
                        height={Math.max(1, col.h * scale)}
                        rx={1.5}
                        fill={col.bg}
                        stroke={col.border}
                        strokeWidth={0.7}
                      />
                    ))}
                    {Array.from(nodeMap.values()).map((pos) => {
                      const isSel = selectedFileId === pos.file.id;
                      const isMatch = searchLower.length > 0 && pos.file.id.toLowerCase().includes(searchLower);
                      const isGrp = highlightSet.has(pos.file.id);
                      return (
                        <rect
                          key={pos.file.id}
                          x={ox + pos.x * scale}
                          y={oy + pos.y * scale}
                          width={Math.max(2, pos.w * scale)}
                          height={Math.max(1.5, pos.h * scale)}
                          fill={isSel ? '#2563eb' : isGrp ? '#e11d48' : isMatch ? '#f59e0b' : circularIdSet.has(pos.file.id) ? '#dc2626' : '#94a3b8'}
                          opacity={isSel || isGrp || isMatch ? 1 : 0.7}
                        />
                      );
                    })}
                    <rect
                      x={vpX}
                      y={vpY}
                      width={Math.max(4, vpW)}
                      height={Math.max(4, vpH)}
                      fill="rgba(37, 99, 235, 0.08)"
                      stroke="#2563eb"
                      strokeWidth={1.2}
                      rx={1}
                    />
                  </svg>
                </div>
              );
            })()}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-blue-600" />下游引用 (Imports)</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-emerald-600" />上游被引用 (Used by)</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-red-600" />循环依赖环路</span>
          </div>
          <span className="text-slate-400">
            {zoom < 0.65
              ? `总览 ${Math.round(zoom * 100)}%（1:1 为原始清晰字号）· 点击任意列头或「1:1」直接放大阅读`
              : dragMode === 'pan'
              ? '当前：拖拽任意位置平移窗口 · 滚轮缩放 · 点击列头定位该列 · 点击节点查看详情'
              : '当前：拖拽节点调整位置 · 拖拽空白处平移窗口 · 滚轮缩放'}
          </span>
        </div>
      </div>
    </div>
  );
}
