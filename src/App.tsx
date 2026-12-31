import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  FileCode2,
  FileDown,
  Flame,
  LayoutDashboard,
  Menu,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { DEMO_SNAPSHOT } from './data/demoSnapshot';
import type {
  AgentConnectionState,
  AiConfig,
  CircularGroup,
  CodeHighlightRequest,
  DuplicateGroup,
  ExplainRequestPayload,
  FileChangeEvent,
  FileNode,
  FunctionSymbol,
  ProjectSnapshot,
  ViewRoute,
} from './types/analysis';
import { getImpactedDownstream, recomputeSnapshot } from './utils/metrics';
import { OverviewView } from './components/OverviewView';
import { DependencyGraphView } from './components/DependencyGraphView';
import { ComplexityHeatmapView } from './components/ComplexityHeatmapView';
import { CodeHealthView } from './components/CodeHealthView';
import { FilesTableView } from './components/FilesTableView';
import { LiveChangesView } from './components/LiveChangesView';
import { AgentSetupView } from './components/AgentSetupView';
import { FileInspectorDrawer } from './components/FileInspectorDrawer';
import { AiExplainDrawer } from './components/AiExplainDrawer';
import { AiSettingsView } from './components/AiSettingsView';
import { ExportReportModal } from './components/ExportReportModal';
import { formatActiveModelLabel, loadAiConfig, PROVIDER_META, saveAiConfig } from './utils/aiConfig';

const NAV_ITEMS: Array<{ key: ViewRoute; label: string; icon: typeof LayoutDashboard }> = [
  { key: 'overview', label: '概览总览', icon: LayoutDashboard },
  { key: 'graph', label: '依赖关系图', icon: Network },
  { key: 'heatmap', label: '复杂度热力图', icon: Flame },
  { key: 'health', label: '代码体检', icon: ShieldAlert },
  { key: 'files', label: '文件与函数', icon: FileCode2 },
  { key: 'changes', label: '实时变动', icon: Activity },
  { key: 'agent', label: '本地 Agent', icon: Plug },
  { key: 'ai', label: 'AI 模型配置', icon: Sparkles },
];

const VIEW_TITLES: Record<ViewRoute, string> = {
  overview: '概览总览',
  graph: '依赖关系图',
  heatmap: '复杂度热力图',
  health: '代码体检与坏味道扫描',
  files: '文件与函数明细',
  changes: '实时文件变动',
  agent: '本地 Agent 接入',
  ai: 'AI 模型配置',
};

export default function App() {
  const [activeView, setActiveView] = useState<ViewRoute>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('codelens_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('codelens_sidebar_collapsed', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const [snapshot, setSnapshot] = useState<ProjectSnapshot>(DEMO_SNAPSHOT);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [onlyCircularGraph, setOnlyCircularGraph] = useState(false);
  const [graphFocusRequest, setGraphFocusRequest] = useState<{ fileId: string; nonce: number } | null>(null);
  const [graphHighlightGroup, setGraphHighlightGroup] = useState<{ label: string; fileIds: string[]; nonce: number } | null>(null);
  const [codeFocusRequest, setCodeFocusRequest] = useState<CodeHighlightRequest | null>(null);
  const [inspectorWidth, setInspectorWidth] = useState(480);
  const [exportModalOpen, setExportModalOpen] = useState(false);

  // Real-time Agent state
  const [wsUrl, setWsUrl] = useState(() => localStorage.getItem('codelens_ws_url') || 'ws://127.0.0.1:4789');
  const [token, setToken] = useState('');
  const [connectionState, setConnectionState] = useState<AgentConnectionState>('disconnected');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [changes, setChanges] = useState<FileChangeEvent[]>([]);
  const [recentChangedIds, setRecentChangedIds] = useState<Set<string>>(new Set());

  const wsRef = useRef<WebSocket | null>(null);
  const manualCloseRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const seenEventIdsRef = useRef<Set<string>>(new Set());

  // AI Explain Drawer & Model Config state
  const [aiConfig, setAiConfig] = useState<AiConfig>(() => loadAiConfig());
  const [aiModelLabel, setAiModelLabel] = useState<string>(() => formatActiveModelLabel(loadAiConfig()));
  const [aiOpen, setAiOpen] = useState(false);
  const [aiTitle, setAiTitle] = useState('');
  const [aiSubtitle, setAiSubtitle] = useState('');
  const [aiContent, setAiContent] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const lastAiPayloadRef = useRef<{
    payload: ExplainRequestPayload;
    title: string;
    subtitle: string;
  } | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);

  const selectedFile = selectedFileId
    ? snapshot.files.find((f) => f.id === selectedFileId) || null
    : null;

  const markRecentlyChanged = useCallback((fileId: string) => {
    setRecentChangedIds((prev) => {
      const next = new Set(prev);
      next.add(fileId);
      return next;
    });
    window.setTimeout(() => {
      setRecentChangedIds((prev) => {
        const next = new Set(prev);
        next.delete(fileId);
        return next;
      });
    }, 6000);
  }, []);

  const clearReconnectTimer = () => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  };

  const disconnectAgent = useCallback(() => {
    manualCloseRef.current = true;
    clearReconnectTimer();
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setConnectionState('disconnected');
    setConnectionError(null);
  }, []);

  const connectAgent = useCallback(() => {
    const trimmedUrl = wsUrl.trim();
    if (!trimmedUrl) {
      setConnectionError('请输入有效的 WebSocket 地址（例如 ws://127.0.0.1:4789）。');
      setConnectionState('error');
      return;
    }

    localStorage.setItem('codelens_ws_url', trimmedUrl);
    manualCloseRef.current = false;
    clearReconnectTimer();

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    let finalUrl = trimmedUrl;
    if (token.trim()) {
      const sep = finalUrl.includes('?') ? '&' : '?';
      finalUrl = `${finalUrl}${sep}token=${encodeURIComponent(token.trim())}`;
    }

    setConnectionState('connecting');
    setConnectionError(null);

    try {
      const ws = new WebSocket(finalUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnectionState('connected');
        setConnectionError(null);
      };

      ws.onmessage = (message) => {
        try {
          const data = JSON.parse(String(message.data || '{}'));
          if (data.type === 'snapshot:init' && data.payload?.files) {
            const incoming = data.payload as ProjectSnapshot;
            const recomputed = recomputeSnapshot(
              {
                projectName: incoming.projectName || 'local-project',
                rootPath: incoming.rootPath || trimmedUrl,
                scannedAt: incoming.scannedAt || Date.now(),
                source: 'agent',
              },
              incoming.files,
              incoming.edges || []
            );
            setSnapshot({
              ...recomputed,
              healthFindings: Array.isArray(incoming.healthFindings) ? incoming.healthFindings : undefined,
              duplicateGroups: Array.isArray(incoming.duplicateGroups) ? incoming.duplicateGroups : undefined,
              gitStats: incoming.gitStats,
              codeScanAvailable: typeof incoming.codeScanAvailable === 'boolean'
                ? incoming.codeScanAvailable
                : Array.isArray(incoming.healthFindings),
            });
          } else if (
            (data.type === 'file:added' ||
              data.type === 'file:changed' ||
              data.type === 'file:removed') &&
            data.event
          ) {
            const incomingSnap: ProjectSnapshot | undefined = data.snapshot;
            const rawEvent: FileChangeEvent = data.event;

            if (incomingSnap?.files) {
              const recomputed = recomputeSnapshot(
                {
                  projectName: incomingSnap.projectName || 'local-project',
                  rootPath: incomingSnap.rootPath || trimmedUrl,
                  scannedAt: Date.now(),
                  source: 'agent',
                },
                incomingSnap.files,
                incomingSnap.edges || []
              );
              setSnapshot({
                ...recomputed,
                healthFindings: Array.isArray(incomingSnap.healthFindings) ? incomingSnap.healthFindings : undefined,
                duplicateGroups: Array.isArray(incomingSnap.duplicateGroups) ? incomingSnap.duplicateGroups : undefined,
                gitStats: incomingSnap.gitStats,
                codeScanAvailable: typeof incomingSnap.codeScanAvailable === 'boolean'
                  ? incomingSnap.codeScanAvailable
                  : Array.isArray(incomingSnap.healthFindings),
              });

              if (!seenEventIdsRef.current.has(rawEvent.id)) {
                seenEventIdsRef.current.add(rawEvent.id);
                const impacted = getImpactedDownstream(rawEvent.fileId, recomputed.edges);
                setChanges((prev) => [{ ...rawEvent, impactedFiles: impacted }, ...prev].slice(0, 120));
                if (rawEvent.type !== 'removed') {
                  markRecentlyChanged(rawEvent.fileId);
                }
              }
            }
          } else if (data.type === 'file:content' && data.fileId && typeof data.snippet === 'string') {
            setSnapshot((prev) => ({
              ...prev,
              files: prev.files.map((f) =>
                f.id === data.fileId ? { ...f, snippet: data.snippet } : f
              ),
            }));
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onerror = () => {
        setConnectionError('无法连接到本地 Agent。请确认脚本已启动、端口与令牌正确，且未被浏览器 HTTPS 策略拦截。');
      };

      ws.onclose = () => {
        wsRef.current = null;
        if (manualCloseRef.current) {
          setConnectionState('disconnected');
          return;
        }
        setConnectionState('error');
      };
    } catch (err) {
      setConnectionState('error');
      setConnectionError(err instanceof Error ? err.message : '创建 WebSocket 连接失败。');
    }
  }, [wsUrl, token, markRecentlyChanged]);

  useEffect(() => {
    return () => {
      manualCloseRef.current = true;
      clearReconnectTimer();
      wsRef.current?.close();
      aiAbortRef.current?.abort();
    };
  }, []);

  const handleRefreshSnapshot = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'snapshot:refresh' }));
    }
  };

  const handleRequestSnippet = (fileId: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'file:read', fileId }));
    }
  };

  const handleImportJson = (jsonText: string) => {
    const parsed = JSON.parse(jsonText);
    if (!parsed || !Array.isArray(parsed.files)) {
      throw new Error('JSON 文件缺少 files 数组，请使用 codelens-agent.mjs --export 生成的快照。');
    }
    const normalized = recomputeSnapshot(
      {
        projectName: parsed.projectName || 'imported-project',
        rootPath: parsed.rootPath || '离线导入快照',
        scannedAt: parsed.scannedAt || Date.now(),
        source: 'json',
      },
      parsed.files,
      Array.isArray(parsed.edges) ? parsed.edges : []
    );
    setSnapshot({
      ...normalized,
      healthFindings: Array.isArray(parsed.healthFindings) ? parsed.healthFindings : undefined,
      duplicateGroups: Array.isArray(parsed.duplicateGroups) ? parsed.duplicateGroups : undefined,
      gitStats: parsed.gitStats,
      codeScanAvailable: typeof parsed.codeScanAvailable === 'boolean'
        ? parsed.codeScanAvailable
        : Array.isArray(parsed.healthFindings),
    });
    setSelectedFileId(null);
    setGraphHighlightGroup(null);
    setActiveView('overview');
  };

  const handleRestoreDemo = () => {
    setSnapshot(DEMO_SNAPSHOT);
    setSelectedFileId(null);
    setOnlyCircularGraph(false);
    setActiveView('overview');
  };

  // Streaming AI Explanation runner
  const runExplain = useCallback(
    async (payload: ExplainRequestPayload, title: string, subtitle: string) => {
      aiAbortRef.current?.abort();
      const controller = new AbortController();
      aiAbortRef.current = controller;

      lastAiPayloadRef.current = { payload, title, subtitle };
      setAiOpen(true);
      setAiTitle(title);
      setAiSubtitle(subtitle);
      setAiModelLabel(formatActiveModelLabel(aiConfig));
      setAiContent('');
      setAiError(null);
      setAiLoading(true);

      try {
        const response = await fetch('/api/explain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, aiConfig }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          throw new Error(`服务端返回异常状态 (${response.status})，请稍后重试。`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const processChunk = (chunk: string) => {
          const line = chunk.trim();
          if (!line.startsWith('data:')) return;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) return;
          try {
            const evt = JSON.parse(jsonStr);
            if (evt.type === 'meta' && evt.provider && evt.model) {
              const p = evt.provider as keyof typeof PROVIDER_META;
              const pLabel = PROVIDER_META[p]?.shortLabel || String(evt.provider);
              setAiModelLabel(`${pLabel} · ${evt.model}`);
            } else if (evt.type === 'delta' && evt.text) {
              setAiContent((prev) => prev + evt.text);
            } else if (evt.type === 'error') {
              setAiError(evt.message || 'AI 解读请求失败。');
            }
          } catch {
            // skip invalid SSE line
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split('\n\n');
          buffer = parts.pop() || '';
          for (const chunk of parts) {
            processChunk(chunk);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const chunk of buffer.split('\n\n')) {
            processChunk(chunk);
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (aiAbortRef.current === controller) {
          setAiError(err instanceof Error ? err.message : '网络请求失败，请检查服务端连接。');
        }
      } finally {
        if (aiAbortRef.current === controller) {
          setAiLoading(false);
        }
      }
    },
    [aiConfig]
  );

  const handleSaveAiConfig = (next: AiConfig) => {
    setAiConfig(next);
    saveAiConfig(next);
    setAiModelLabel(formatActiveModelLabel(next));
  };

  const handleExplainFile = (file: FileNode) => {
    const upstream = snapshot.edges.filter((e) => e.target === file.id).map((e) => e.source);
    const downstream = snapshot.edges.filter((e) => e.source === file.id).map((e) => e.target);
    runExplain(
      {
        mode: 'file',
        projectName: snapshot.projectName,
        file: {
          id: file.id,
          language: file.language,
          sizeBytes: file.sizeBytes,
          codeLines: file.codeLines,
          complexity: file.complexity,
          nestingDepth: file.nestingDepth,
          maintainability: file.maintainability,
          fanIn: file.fanIn,
          fanOut: file.fanOut,
          exports: file.exports,
          externalImports: file.externalImports,
          functions: file.functions.map((f) => ({
            name: f.name,
            kind: f.kind,
            startLine: f.startLine,
            endLine: f.endLine,
            complexity: f.complexity,
            paramsCount: f.paramsCount,
          })),
          upstream,
          downstream,
          snippet: file.snippet,
        },
      },
      file.name,
      file.id
    );
  };

  const handleExplainFunction = (fn: FunctionSymbol) => {
    const parent = snapshot.files.find((f) => f.id === fn.fileId);
    runExplain(
      {
        mode: 'function',
        projectName: snapshot.projectName,
        func: {
          name: fn.name,
          fileId: fn.fileId,
          kind: fn.kind,
          startLine: fn.startLine,
          endLine: fn.endLine,
          paramsCount: fn.paramsCount,
          complexity: fn.complexity,
          nestingDepth: fn.nestingDepth,
          calls: fn.calls,
          snippet: parent?.snippet,
        },
      },
      fn.name,
      `${fn.fileId} · L${fn.startLine}-L${fn.endLine}`
    );
  };

  const handleExplainCycle = (group: CircularGroup) => {
    const members = new Set(group.cycle);
    const edgeDetails = snapshot.edges
      .filter((e) => members.has(e.source) && members.has(e.target))
      .map((e) => ({ source: e.source, target: e.target, symbols: e.symbols }));

    runExplain(
      {
        mode: 'cycle',
        projectName: snapshot.projectName,
        cycle: { files: group.cycle, edgeDetails },
      },
      '循环依赖解耦建议',
      `${group.cycle.length} 个文件构成环路`
    );
  };

  const handleExplainArchitecture = () => {
    const dirMap = new Map<string, { files: number; codeLines: number; compSum: number }>();
    for (const f of snapshot.files) {
      const cur = dirMap.get(f.dir) || { files: 0, codeLines: 0, compSum: 0 };
      cur.files += 1;
      cur.codeLines += f.codeLines;
      cur.compSum += f.complexity;
      dirMap.set(f.dir, cur);
    }

    const topHotspots = [...snapshot.files]
      .sort((a, b) => b.complexity - a.complexity)
      .slice(0, 6)
      .map((f) => ({
        id: f.id,
        language: f.language,
        codeLines: f.codeLines,
        complexity: f.complexity,
        fanIn: f.fanIn,
        fanOut: f.fanOut,
      }));

    runExplain(
      {
        mode: 'architecture',
        projectName: snapshot.projectName,
        architecture: {
          summary: snapshot.summary,
          topHotspots,
          circularGroups: snapshot.circularGroups.map((g) => g.cycle),
          directories: Array.from(dirMap.entries()).map(([dir, v]) => ({
            dir,
            files: v.files,
            codeLines: v.codeLines,
            avgComplexity: Number((v.compSum / v.files).toFixed(1)),
          })),
        },
      },
      '项目整体架构解读',
      snapshot.projectName
    );
  };

  const handleExplainDuplicate = (group: DuplicateGroup) => {
    runExplain(
      {
        mode: 'duplicate',
        projectName: snapshot.projectName,
        duplicate: {
          similarity: group.similarity,
          lineCount: group.lineCount,
          occurrences: group.occurrences.map((o) => ({
            fileId: o.fileId,
            name: o.name,
            startLine: o.startLine,
            endLine: o.endLine,
            preview: o.preview,
          })),
        },
      },
      '相似代码抽离建议',
      `相似度 ${group.similarity}% · ${group.occurrences.length} 处重复片段`
    );
  };

  const handleExplainHealth = (healthPayload: NonNullable<ExplainRequestPayload['health']>) => {
    runExplain(
      {
        mode: 'health',
        projectName: snapshot.projectName,
        health: healthPayload,
      },
      '代码体检整改建议',
      `综合健康评分 ${healthPayload.healthScore} / 100`
    );
  };

  const handleLocateInCode = (req: Omit<CodeHighlightRequest, 'nonce'>) => {
    setSelectedFileId(req.fileId);
    setCodeFocusRequest({ ...req, nonce: Date.now() });
  };

  const handleFocusInGraph = (fileId: string) => {
    setOnlyCircularGraph(false);
    setSelectedFileId(fileId);
    setActiveView('graph');
    setGraphFocusRequest({ fileId, nonce: Date.now() });
  };

  const handleHighlightInGraph = (fileIds: string[], label: string) => {
    if (fileIds.length === 0) return;
    setOnlyCircularGraph(false);
    setGraphHighlightGroup({ label, fileIds, nonce: Date.now() });
    setActiveView('graph');
  };

  const handleHighlightImpact = (fileId: string, impactedIds: string[]) => {
    const combined = Array.from(new Set([fileId, ...impactedIds]));
    setOnlyCircularGraph(false);
    setSelectedFileId(fileId);
    setGraphHighlightGroup({
      label: `影响面（波及 ${impactedIds.length} 个上游文件）`,
      fileIds: combined,
      nonce: Date.now(),
    });
    setActiveView('graph');
    setGraphFocusRequest({ fileId, nonce: Date.now() });
  };

  const handleFocusCycle = (group: CircularGroup) => {
    setOnlyCircularGraph(true);
    setGraphHighlightGroup(null);
    setSelectedFileId(group.cycle[0] || null);
    setActiveView('graph');
  };

  const navigate = (view: ViewRoute) => {
    setActiveView(view);
    setMobileMenuOpen(false);
  };

  const sourceLabel =
    snapshot.source === 'agent'
      ? '本地 Agent 实时流'
      : snapshot.source === 'json'
      ? '离线 JSON 快照'
      : '演示快照';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-slate-200 bg-white transition-[width] duration-200 lg:flex no-print ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div
          className={`flex h-14 items-center border-b border-slate-200 ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          {!sidebarCollapsed && (
            <button
              onClick={() => navigate('overview')}
              className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap"
            >
              CodeLens
            </button>
          )}
          <button
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? '展开左侧边栏' : '收起左侧边栏'}
            title={sidebarCollapsed ? '展开左侧边栏' : '收起左侧边栏'}
            className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className={`flex-1 space-y-1 ${sidebarCollapsed ? 'p-2' : 'p-3'}`}>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                onClick={() => navigate(item.key)}
                title={sidebarCollapsed ? item.label : undefined}
                aria-label={item.label}
                className={`relative flex w-full items-center rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  sidebarCollapsed ? 'justify-center p-2.5' : 'gap-2.5 px-3 py-2'
                } ${
                  active
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!sidebarCollapsed && <span>{item.label}</span>}
                {item.key === 'changes' && changes.length > 0 && (
                  sidebarCollapsed ? (
                    <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-blue-600" />
                  ) : (
                    <span className="ml-auto font-mono text-[11px] text-slate-500 tabular-nums">
                      {changes.length}
                    </span>
                  )
                )}
              </button>
            );
          })}
        </nav>

        <div
          className={`border-t border-slate-200 text-xs ${
            sidebarCollapsed ? 'flex justify-center p-3' : 'p-4'
          }`}
          title={`${snapshot.projectName} · ${sourceLabel}`}
        >
          {sidebarCollapsed ? (
            <span
              className={`inline-block h-2.5 w-2.5 rounded-full ${
                connectionState === 'connected' ? 'bg-emerald-500' : 'bg-slate-300'
              }`}
            />
          ) : (
            <>
              <div className="font-mono font-medium text-slate-900 truncate">
                {snapshot.projectName}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                {connectionState === 'connected' && (
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                )}
                <span>{sourceLabel}</span>
              </div>
            </>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden no-print">
          <div
            className="fixed inset-0 bg-slate-900/30"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative flex w-60 flex-col bg-white shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-5">
              <span className="font-display text-lg font-bold text-slate-900">CodeLens</span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.key;
                return (
                  <button
                    key={item.key}
                    onClick={() => navigate(item.key)}
                    className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div
        className={`flex min-h-screen flex-col transition-[padding] duration-200 ${
          sidebarCollapsed ? 'lg:pl-16' : 'lg:pl-60'
        } ${activeView === 'graph' || activeView === 'heatmap' ? 'lg:h-screen lg:overflow-hidden' : ''}`}
      >
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-sm sm:px-6 no-print">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(true)}
              aria-label="打开导航菜单"
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-xs text-slate-500">
              <span className="hidden truncate font-mono text-slate-700 sm:inline">
                {snapshot.projectName}
              </span>
              <span className="hidden text-slate-300 sm:inline">/</span>
              <h1 className="truncate font-display text-sm font-semibold text-slate-900 whitespace-nowrap">
                {VIEW_TITLES[activeView]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              onClick={() => setExportModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <FileDown className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">导出报告</span>
            </button>
            <button
              onClick={() => navigate('agent')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                connectionState === 'connected'
                  ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              <Plug className="h-3.5 w-3.5" />
              <span>{connectionState === 'connected' ? '已连接 Agent' : '连接 Agent'}</span>
            </button>
          </div>
        </header>

        {/* Workspace Viewport */}
        <main
          className={`mx-auto flex w-full flex-1 flex-col no-print ${
            activeView === 'graph' || activeView === 'heatmap'
              ? 'min-h-0 max-w-none p-3 sm:p-4'
              : 'max-w-[1440px] p-4 sm:p-6'
          }`}
        >
          {snapshot.source === 'demo' && activeView !== 'agent' && (
            <div
              className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 text-xs text-slate-600 ${
                activeView === 'graph' || activeView === 'heatmap' ? 'mb-3 pb-2' : 'mb-5 pb-3'
              }`}
            >
              <span>
                当前展示内置演示项目 <strong className="font-mono text-slate-900">shopflow-platform</strong>（JS/TS/React + Python），连接你的本地 Agent 后可实时分析本机项目。
              </span>
              <button
                onClick={() => navigate('agent')}
                className="font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
              >
                配置本地 Agent →
              </button>
            </div>
          )}

          {activeView === 'overview' && (
            <OverviewView
              snapshot={snapshot}
              changes={changes}
              onSelectFile={(id) => setSelectedFileId(id)}
              onNavigate={navigate}
              onFocusCycle={handleFocusCycle}
              onExplainCycle={handleExplainCycle}
              onExplainArchitecture={handleExplainArchitecture}
            />
          )}

          {activeView === 'graph' && (
            <DependencyGraphView
              snapshot={snapshot}
              selectedFileId={selectedFileId}
              recentChangedIds={recentChangedIds}
              onlyCircularDefault={onlyCircularGraph}
              focusRequest={graphFocusRequest}
              highlightGroup={graphHighlightGroup}
              onClearHighlightGroup={() => setGraphHighlightGroup(null)}
              rightInset={selectedFile ? inspectorWidth : 0}
              onSelectFile={(id) => setSelectedFileId(id)}
            />
          )}

          {activeView === 'heatmap' && (
            <ComplexityHeatmapView
              snapshot={snapshot}
              selectedFileId={selectedFileId}
              onSelectFile={(id) => setSelectedFileId(id)}
            />
          )}

          {activeView === 'health' && (
            <CodeHealthView
              snapshot={snapshot}
              agentConnected={connectionState === 'connected'}
              onSelectFile={(id) => setSelectedFileId(id)}
              onFocusInGraph={handleFocusInGraph}
              onHighlightInGraph={handleHighlightInGraph}
              onLocateInCode={handleLocateInCode}
              onExplainFile={handleExplainFile}
              onExplainDuplicate={handleExplainDuplicate}
              onExplainHealth={handleExplainHealth}
              onRefreshSnapshot={handleRefreshSnapshot}
            />
          )}

          {activeView === 'files' && (
            <FilesTableView
              snapshot={snapshot}
              onSelectFile={(id) => setSelectedFileId(id)}
              onExplainFunction={handleExplainFunction}
            />
          )}

          {activeView === 'changes' && (
            <LiveChangesView
              changes={changes}
              connectionState={connectionState}
              onClear={() => setChanges([])}
              onSelectFile={(id) => setSelectedFileId(id)}
              onNavigate={navigate}
            />
          )}

          {activeView === 'agent' && (
            <AgentSetupView
              wsUrl={wsUrl}
              token={token}
              connectionState={connectionState}
              connectionError={connectionError}
              snapshot={snapshot}
              onWsUrlChange={setWsUrl}
              onTokenChange={setToken}
              onConnect={connectAgent}
              onDisconnect={disconnectAgent}
              onRefreshSnapshot={handleRefreshSnapshot}
              onImportJson={handleImportJson}
              onRestoreDemo={handleRestoreDemo}
            />
          )}

          {activeView === 'ai' && (
            <AiSettingsView
              config={aiConfig}
              onSave={handleSaveAiConfig}
              onTestExplain={handleExplainArchitecture}
            />
          )}
        </main>
      </div>

      {/* File Inspector Drawer */}
      <FileInspectorDrawer
        file={selectedFile}
        snapshot={snapshot}
        agentConnected={connectionState === 'connected'}
        healthFindings={snapshot.healthFindings}
        codeFocusRequest={codeFocusRequest}
        onClearCodeFocus={() => setCodeFocusRequest(null)}
        onLocateInCode={handleLocateInCode}
        onClose={() => setSelectedFileId(null)}
        onSelectFile={(id) => setSelectedFileId(id)}
        onFocusInGraph={handleFocusInGraph}
        onHighlightImpact={handleHighlightImpact}
        onExplainFile={handleExplainFile}
        onExplainFunction={handleExplainFunction}
        onRequestSnippet={handleRequestSnippet}
        onWidthChange={setInspectorWidth}
      />

      {/* AI Explanation Drawer */}
      <AiExplainDrawer
        open={aiOpen}
        title={aiTitle}
        subtitle={aiSubtitle}
        modelLabel={aiModelLabel}
        content={aiContent}
        loading={aiLoading}
        error={aiError}
        onClose={() => {
          aiAbortRef.current?.abort();
          setAiOpen(false);
        }}
        onRetry={() => {
          if (lastAiPayloadRef.current) {
            const { payload, title, subtitle } = lastAiPayloadRef.current;
            runExplain(payload, title, subtitle);
          }
        }}
        onOpenSettings={() => {
          setAiOpen(false);
          navigate('ai');
        }}
      />

      {/* PDF / SVG / JSON Export Report Modal */}
      <ExportReportModal
        open={exportModalOpen}
        snapshot={snapshot}
        onClose={() => setExportModalOpen(false)}
      />
    </div>
  );
}
