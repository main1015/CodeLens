import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, FileCode2, GripVertical, Network, Sparkles, X } from 'lucide-react';
import type { FileNode, FunctionSymbol, ProjectSnapshot } from '../types/analysis';
import {
  formatBytes, FUNCTION_KIND_LABELS, getComplexityColor, getComplexityLabel, getComplexityLevel, LANGUAGE_LABELS,
} from '../utils/metrics';
import { CodePreview } from './CodePreview';

interface FileInspectorDrawerProps {
  file: FileNode | null;
  snapshot: ProjectSnapshot;
  agentConnected: boolean;
  onClose: () => void;
  onSelectFile: (fileId: string) => void;
  onFocusInGraph: (fileId: string) => void;
  onExplainFile: (file: FileNode) => void;
  onExplainFunction: (fn: FunctionSymbol) => void;
  onRequestSnippet: (fileId: string) => void;
}

const MIN_DRAWER_WIDTH = 360;
const MAX_DRAWER_WIDTH = 960;
const DEFAULT_DRAWER_WIDTH = 480;
const STORAGE_KEY = 'codelens_inspector_width';

function clampWidth(w: number): number {
  const viewportCap = typeof window !== 'undefined' ? Math.max(MIN_DRAWER_WIDTH, Math.min(MAX_DRAWER_WIDTH, window.innerWidth - 64)) : MAX_DRAWER_WIDTH;
  return Math.round(Math.max(MIN_DRAWER_WIDTH, Math.min(viewportCap, w)));
}

export function FileInspectorDrawer({
  file, snapshot, agentConnected, onClose, onSelectFile, onFocusInGraph, onExplainFile, onExplainFunction, onRequestSnippet,
}: FileInspectorDrawerProps) {
  const [activeTab, setActiveTab] = useState<'functions' | 'deps' | 'code'>('functions');
  const [drawerWidth, setDrawerWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= MIN_DRAWER_WIDTH) return clampWidth(saved);
    } catch {
      // ignore storage errors
    }
    return DEFAULT_DRAWER_WIDTH;
  });
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (!resizing) return;

    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const handleMove = (e: PointerEvent) => {
      const next = clampWidth(window.innerWidth - e.clientX);
      setDrawerWidth(next);
    };

    const handleUp = () => {
      setResizing(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [resizing]);

  useEffect(() => {
    if (!resizing) {
      try {
        localStorage.setItem(STORAGE_KEY, String(drawerWidth));
      } catch {
        // ignore storage errors
      }
    }
  }, [drawerWidth, resizing]);

  useEffect(() => {
    const onResize = () => setDrawerWidth((w) => clampWidth(w));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  if (!file) return null;

  const upstream = snapshot.edges.filter((e) => e.target === file.id);
  const downstream = snapshot.edges.filter((e) => e.source === file.id);
  const level = getComplexityLevel(file.complexity);

  return (
    <aside
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[100vw] flex-col border-l border-slate-200 bg-white shadow-xl no-print sm:w-[var(--inspector-width)]"
      style={{ '--inspector-width': `${drawerWidth}px` } as React.CSSProperties}
    >
      {/* Left-edge Resize Handle (desktop/tablet) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整右侧栏宽度"
        aria-valuemin={MIN_DRAWER_WIDTH}
        aria-valuemax={MAX_DRAWER_WIDTH}
        aria-valuenow={drawerWidth}
        title={`拖拽调整宽度（${MIN_DRAWER_WIDTH}px - ${MAX_DRAWER_WIDTH}px），双击恢复默认`}
        onPointerDown={(e) => {
          e.preventDefault();
          setResizing(true);
        }}
        onDoubleClick={() => setDrawerWidth(clampWidth(DEFAULT_DRAWER_WIDTH))}
        className={`group absolute inset-y-0 -left-1.5 z-50 hidden w-3 cursor-col-resize items-center justify-center sm:flex`}
      >
        <div
          className={`h-full w-0.5 transition-colors ${
            resizing ? 'bg-blue-500' : 'bg-transparent group-hover:bg-blue-400'
          }`}
        />
        <div
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded border px-0.5 py-2 shadow-sm transition-opacity ${
            resizing
              ? 'border-blue-400 bg-blue-50 text-blue-600 opacity-100'
              : 'border-slate-200 bg-white text-slate-400 opacity-0 group-hover:opacity-100'
          }`}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </div>
        {resizing && (
          <div className="pointer-events-none absolute top-3 -left-16 rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-white shadow tabular-nums">
            {drawerWidth}px
          </div>
        )}
      </div>

      <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div className="min-w-0">
          <div className="text-[11px] font-medium text-slate-500">{LANGUAGE_LABELS[file.language]} · {file.dir}</div>
          <h3 className="mt-0.5 truncate font-mono text-sm font-semibold text-slate-900">{file.name}</h3>
          <p className="mt-0.5 truncate font-mono text-[11px] text-slate-400">{file.id}</p>
        </div>
        <button onClick={onClose} aria-label="关闭检查器" className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
      </div>

      <div className="grid grid-cols-4 divide-x divide-slate-100 border-b border-slate-200 bg-slate-50/70 text-center">
        <div className="py-2.5"><div className="text-[10px] text-slate-500">体积</div><div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">{formatBytes(file.sizeBytes)}</div></div>
        <div className="py-2.5"><div className="text-[10px] text-slate-500">代码行</div><div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">{file.codeLines}</div></div>
        <div className="py-2.5"><div className="text-[10px] text-slate-500">圈复杂度</div><div className="mt-0.5 font-mono text-xs font-semibold tabular-nums" style={{ color: getComplexityColor(file.complexity) }}>{file.complexity} ({getComplexityLabel(level).slice(0, 2)})</div></div>
        <div className="py-2.5"><div className="text-[10px] text-slate-500">维护性</div><div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">{file.maintainability}</div></div>
      </div>

      <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3">
        <button onClick={() => onExplainFile(file)} className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"><Sparkles className="h-3.5 w-3.5" />AI 解释此文件</button>
        <button onClick={() => onFocusInGraph(file.id)} className="flex items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"><Network className="h-3.5 w-3.5" />在图中定位</button>
      </div>

      <div className="flex border-b border-slate-200 px-5">
        {([{ key: 'functions', label: `函数 (${file.functions.length})` }, { key: 'deps', label: `依赖 (${upstream.length + downstream.length})` }, { key: 'code', label: '代码预览' }] as const).map((t) => (
          <button key={t.key} onClick={() => setActiveTab(t.key)} className={`border-b-2 px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap ${activeTab === t.key ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{t.label}</button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        {activeTab === 'functions' && (
          <div className="space-y-2.5">
            {file.functions.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">此文件中未检测到显式函数或组件定义。</div>
            ) : (
              [...file.functions].sort((a, b) => b.complexity - a.complexity).map((fn) => (
                <div key={fn.id} className="rounded-md border border-slate-200 p-3 transition-colors hover:border-slate-300">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-xs font-semibold text-slate-900">{fn.name}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">{FUNCTION_KIND_LABELS[fn.kind]} · L{fn.startLine}-L{fn.endLine} · 参数 {fn.paramsCount}</div>
                    </div>
                    <button onClick={() => onExplainFunction(fn)} className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-blue-600 hover:bg-blue-50 whitespace-nowrap shrink-0"><Sparkles className="h-3 w-3" />解释</button>
                  </div>
                  <div className="mt-2 flex items-center gap-4 text-[11px] text-slate-600 tabular-nums">
                    <span>圈复杂度 <strong className="font-mono" style={{ color: getComplexityColor(fn.complexity) }}>{fn.complexity}</strong></span>
                    <span>嵌套深度 {fn.nestingDepth}</span>
                    {fn.exported && <span className="text-slate-500">已导出</span>}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
        {activeTab === 'deps' && (
          <div className="space-y-5">
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-800"><ArrowDownLeft className="h-3.5 w-3.5 text-slate-400" />被以下文件引用 ({upstream.length})</div>
              {upstream.length === 0 ? <p className="text-xs text-slate-400">无内部文件引用（可能为入口文件或孤立模块）。</p> : (
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                  {upstream.map((e) => (
                    <button key={e.id} onClick={() => onSelectFile(e.source)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50">
                      <span className="truncate font-mono text-xs text-slate-800">{e.source}</span>
                      {e.isCircular && <span className="text-[11px] font-medium text-red-600 shrink-0">循环</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-800"><ArrowUpRight className="h-3.5 w-3.5 text-slate-400" />此文件引用了 ({downstream.length})</div>
              {downstream.length === 0 ? <p className="text-xs text-slate-400">不依赖其他内部文件（叶子节点）。</p> : (
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                  {downstream.map((e) => (
                    <button key={e.id} onClick={() => onSelectFile(e.target)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-xs text-slate-800">{e.target}</div>
                        {e.symbols.length > 0 && <div className="truncate text-[11px] text-slate-400">引入：{e.symbols.join(', ')}</div>}
                      </div>
                      {e.isCircular && <span className="text-[11px] font-medium text-red-600 shrink-0">循环</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {file.externalImports.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-semibold text-slate-800">外部依赖</div>
                <p className="font-mono text-[11px] leading-relaxed text-slate-600">{file.externalImports.join(' · ')}</p>
              </div>
            )}
          </div>
        )}
        {activeTab === 'code' && (
          <div>
            {file.snippet ? (
              <CodePreview code={file.snippet} language={file.language} fileKey={file.id} />
            ) : (
              <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-8 text-center">
                <FileCode2 className="mx-auto h-6 w-6 text-slate-400" />
                <p className="mt-2 text-xs text-slate-600">默认仅同步分析元数据以保护源码隐私。</p>
                {agentConnected ? (
                  <button onClick={() => onRequestSnippet(file.id)} className="mt-3 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700">从本地 Agent 读取代码片段</button>
                ) : (
                  <p className="mt-1.5 text-[11px] text-slate-400">连接本地 Agent 后可按需实时读取本地文件源码。</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
