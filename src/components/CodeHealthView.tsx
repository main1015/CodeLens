import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Code2,
  Copy,
  Download,
  Flame,
  GitBranch,
  Layers,
  Network,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlink,
} from 'lucide-react';
import type {
  CodeHighlightRequest,
  CodeHighlightTone,
  DuplicateGroup,
  ExplainRequestPayload,
  FileNode,
  HealthCategory,
  HealthFinding,
  HealthSeverity,
  ProjectSnapshot,
} from '../types/analysis';
import {
  buildHealthMarkdownReport,
  computeOverallHealthScore,
  computeShishanScores,
  DEFAULT_LAYER_RULES,
  detectArchitectureViolations,
  detectDuplicatesFromFiles,
  detectOrphanAndDeadExports,
  downloadTextFile,
  HEALTH_CATEGORY_LABELS,
  HEALTH_SEVERITY_LABELS,
  loadLayerRules,
  saveLayerRules,
  scanSourceForFindings,
  type LayerRule,
} from '../utils/healthAnalyzer';
import { formatRelativeTime } from '../utils/metrics';

interface CodeHealthViewProps {
  snapshot: ProjectSnapshot;
  agentConnected: boolean;
  onSelectFile: (fileId: string) => void;
  onFocusInGraph: (fileId: string) => void;
  onHighlightInGraph: (fileIds: string[], label: string) => void;
  onLocateInCode: (req: Omit<CodeHighlightRequest, 'nonce'>) => void;
  onExplainFile: (file: FileNode) => void;
  onExplainDuplicate: (group: DuplicateGroup) => void;
  onExplainHealth: (payload: NonNullable<ExplainRequestPayload['health']>) => void;
  onRefreshSnapshot: () => void;
}

type HealthTab = 'shishan' | 'findings' | 'duplicates' | 'dead' | 'arch' | 'git';

const SEVERITY_STYLE: Record<HealthSeverity, string> = {
  critical: 'bg-red-50 text-red-700 border-red-200',
  high: 'bg-orange-50 text-orange-700 border-orange-200',
  medium: 'bg-amber-50 text-amber-700 border-amber-200',
  low: 'bg-slate-50 text-slate-600 border-slate-200',
};

const GRADE_STYLE: Record<'S' | 'A' | 'B' | 'C' | 'D', string> = {
  S: 'bg-red-600 text-white',
  A: 'bg-orange-500 text-white',
  B: 'bg-amber-500 text-white',
  C: 'bg-blue-100 text-blue-700',
  D: 'bg-emerald-100 text-emerald-700',
};

const SEVERITY_RANK: Record<HealthSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function CodeHealthView({
  snapshot,
  agentConnected,
  onSelectFile,
  onFocusInGraph,
  onHighlightInGraph,
  onLocateInCode,
  onExplainFile,
  onExplainDuplicate,
  onExplainHealth,
  onRefreshSnapshot,
}: CodeHealthViewProps) {
  const severityToTone = (sev: HealthSeverity): CodeHighlightTone =>
    sev === 'critical' || sev === 'high' ? 'danger' : sev === 'medium' ? 'warning' : 'info';

  const findSymbolLine = (fileId: string, symbol: string): number => {
    const file = snapshot.files.find((f) => f.id === fileId);
    if (!file?.snippet) return 1;
    const lines = file.snippet.split(/\r?\n/);
    const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`);
    const idx = lines.findIndex((l) => /export|def |class |function |const /.test(l) && re.test(l));
    if (idx !== -1) return idx + 1;
    const anyIdx = lines.findIndex((l) => re.test(l));
    return anyIdx !== -1 ? anyIdx + 1 : 1;
  };
  const [activeTab, setActiveTab] = useState<HealthTab>('shishan');
  const [layerRules, setLayerRules] = useState<LayerRule[]>(() => loadLayerRules());
  const [newRuleName, setNewRuleName] = useState('');
  const [newRulePatterns, setNewRulePatterns] = useState('');
  const [showRuleEditor, setShowRuleEditor] = useState(false);

  // Findings filter state
  const [findingQuery, setFindingQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'all' | HealthSeverity>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | HealthCategory>('all');

  // Backward compatible fallback if snapshot came from an older Agent export
  const findings = useMemo<HealthFinding[]>(() => {
    if (Array.isArray(snapshot.healthFindings)) return snapshot.healthFindings;
    const collected: HealthFinding[] = [];
    for (const f of snapshot.files) {
      if (f.snippet) {
        collected.push(...scanSourceForFindings(f.id, f.snippet, f.language));
      }
    }
    return collected;
  }, [snapshot.healthFindings, snapshot.files]);

  const duplicates = useMemo<DuplicateGroup[]>(() => {
    if (Array.isArray(snapshot.duplicateGroups)) return snapshot.duplicateGroups;
    return detectDuplicatesFromFiles(snapshot.files);
  }, [snapshot.duplicateGroups, snapshot.files]);

  const shishanList = useMemo(
    () => computeShishanScores(snapshot, findings),
    [snapshot, findings]
  );

  const { orphans, deadExports } = useMemo(
    () => detectOrphanAndDeadExports(snapshot),
    [snapshot]
  );

  const { violations, godFiles } = useMemo(
    () => detectArchitectureViolations(snapshot, layerRules),
    [snapshot, layerRules]
  );

  const healthScore = useMemo(
    () =>
      computeOverallHealthScore(
        shishanList,
        findings,
        duplicates.length,
        snapshot.circularGroups.length,
        violations.length
      ),
    [shishanList, findings, duplicates.length, snapshot.circularGroups.length, violations.length]
  );

  const severeShishanCount = useMemo(
    () => shishanList.filter((s) => s.grade === 'S' || s.grade === 'A').length,
    [shishanList]
  );

  const criticalOrHighFindings = useMemo(
    () => findings.filter((f) => f.severity === 'critical' || f.severity === 'high').length,
    [findings]
  );

  const categoryCounts = useMemo(() => {
    const map = new Map<HealthCategory, number>();
    for (const f of findings) {
      map.set(f.category, (map.get(f.category) || 0) + 1);
    }
    return map;
  }, [findings]);

  const filteredFindings = useMemo(() => {
    const q = findingQuery.trim().toLowerCase();
    return findings
      .filter((f) => {
        if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
        if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
        if (
          q &&
          !`${f.fileId} ${f.message} ${f.snippet || ''} ${f.rule}`.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  }, [findings, findingQuery, severityFilter, categoryFilter]);

  const updateRules = (next: LayerRule[]) => {
    setLayerRules(next);
    saveLayerRules(next);
  };

  const moveRule = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= layerRules.length) return;
    const copy = [...layerRules];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    updateRules(copy);
  };

  const removeRule = (id: string) => {
    if (layerRules.length <= 2) return;
    updateRules(layerRules.filter((r) => r.id !== id));
  };

  const addRule = () => {
    const name = newRuleName.trim();
    const patterns = newRulePatterns
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!name || patterns.length === 0) return;
    updateRules([
      ...layerRules,
      { id: `layer-${Date.now()}`, name, patterns },
    ]);
    setNewRuleName('');
    setNewRulePatterns('');
  };

  const handleExportReport = () => {
    const md = buildHealthMarkdownReport({
      snapshot,
      healthScore,
      shishan: shishanList,
      findings,
      duplicates,
      orphans,
      deadExports,
      violations,
    });
    const safeName = snapshot.projectName.replace(/[^a-zA-Z0-9_-]/g, '_');
    downloadTextFile(md, `${safeName}-health-report.md`);
  };

  const handleTriggerAiHealth = () => {
    const catSummary: NonNullable<ExplainRequestPayload['health']>['findingsSummary'] = [];
    for (const [cat, count] of categoryCounts.entries()) {
      const sample = findings.find((f) => f.category === cat);
      catSummary.push({
        category: HEALTH_CATEGORY_LABELS[cat],
        count,
        topSample: sample ? `${sample.fileId}:${sample.line} ${sample.message}` : undefined,
      });
    }
    onExplainHealth({
      healthScore,
      shishanTop: shishanList.slice(0, 6).map((s) => ({
        id: s.file.id,
        score: s.score,
        grade: s.grade,
        reasons: s.reasons,
      })),
      findingsSummary: catSummary,
      duplicateCount: duplicates.length,
      orphanCount: orphans.length,
      violationCount: violations.length,
      circularCount: snapshot.circularGroups.length,
    });
  };

  const scoreColor =
    healthScore >= 80
      ? 'text-emerald-600'
      : healthScore >= 60
      ? 'text-amber-600'
      : 'text-red-600';

  const scoreBarColor =
    healthScore >= 80
      ? 'bg-emerald-500'
      : healthScore >= 60
      ? 'bg-amber-500'
      : 'bg-red-500';

  const gitStats = snapshot.gitStats;
  const maxGitCommits = useMemo(
    () => Math.max(1, ...(gitStats?.hotspots.map((h) => h.commits) || [1])),
    [gitStats]
  );

  const tabs: Array<{ key: HealthTab; label: string; count: number; icon: typeof Flame }> = [
    { key: 'shishan', label: '屎山雷达', count: severeShishanCount, icon: Flame },
    { key: 'findings', label: '硬编码与坏味道', count: findings.length, icon: ShieldAlert },
    { key: 'duplicates', label: '相似代码', count: duplicates.length, icon: Copy },
    { key: 'dead', label: '孤立与死代码', count: orphans.length + deadExports.length, icon: Unlink },
    { key: 'arch', label: '架构越层', count: violations.length, icon: Layers },
    { key: 'git', label: 'Git 热点', count: gitStats?.hotspots.length || 0, icon: GitBranch },
  ];

  return (
    <div className="space-y-5">
      {/* Header Summary Card */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50">
              <span className={`font-mono text-2xl font-bold leading-none tabular-nums ${scoreColor}`}>
                {healthScore}
              </span>
              <span className="mt-1 text-[10px] text-slate-500">健康分</span>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">代码体检与坏味道扫描</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                综合评估复杂度、硬编码敏感信息、重复片段、异常吞噬、孤立模块、架构越层与 Git 热点。
              </p>
              <div className="mt-2 h-1.5 w-48 overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all ${scoreBarColor}`}
                  style={{ width: `${healthScore}%` }}
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {agentConnected && (
              <button
                onClick={onRefreshSnapshot}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新扫描
              </button>
            )}
            <button
              onClick={handleExportReport}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              导出报告 (.md)
            </button>
            <button
              onClick={handleTriggerAiHealth}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI 整改建议
            </button>
          </div>
        </div>

        {/* KPI Row */}
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4">
          <div className="rounded-md bg-slate-50 px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500">屎山重灾文件 (S/A)</div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className={`font-mono text-lg font-bold tabular-nums ${severeShishanCount > 0 ? 'text-red-600' : 'text-slate-900'}`}>
                {severeShishanCount}
              </span>
              <span className="text-[11px] text-slate-400">/ {snapshot.files.length} 文件</span>
            </div>
          </div>
          <div className="rounded-md bg-slate-50 px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500">硬编码与代码隐患</div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">{findings.length}</span>
              {criticalOrHighFindings > 0 && (
                <span className="text-[11px] font-medium text-red-600">{criticalOrHighFindings} 高危/严重</span>
              )}
            </div>
          </div>
          <div className="rounded-md bg-slate-50 px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500">相似代码片段</div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">{duplicates.length}</span>
              <span className="text-[11px] text-slate-400">组可抽离重复</span>
            </div>
          </div>
          <div className="rounded-md bg-slate-50 px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500">越层 / 循环 / 孤立</div>
            <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-lg font-bold tabular-nums">
              <span className={violations.length > 0 ? 'text-amber-600' : 'text-slate-900'}>{violations.length}</span>
              <span className="text-sm font-normal text-slate-300">/</span>
              <span className={snapshot.circularGroups.length > 0 ? 'text-red-600' : 'text-slate-900'}>{snapshot.circularGroups.length}</span>
              <span className="text-sm font-normal text-slate-300">/</span>
              <span className="text-slate-700">{orphans.length}</span>
            </div>
          </div>
        </div>

        {snapshot.codeScanAvailable === false && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>当前快照由旧版 Agent 生成，仅包含部分源码扫描结果。请重新下载并启动最新版 codelens-agent.mjs 以获得全量硬编码、相似代码与 Git 热点数据。</span>
          </div>
        )}
      </div>

      {/* Tabs Container */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex overflow-x-auto border-b border-slate-200 px-3 sm:px-4">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-3 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                    active ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="p-4 sm:p-5">
          {/* Tab 1: Shishan Radar */}
          {activeTab === 'shishan' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-500">
                  综合圈复杂度、嵌套深度、超长函数、参数数量、耦合度、低注释率、隐患数与循环依赖计算（满分 100，越高越需优先重构）。
                </p>
                {severeShishanCount > 0 && (
                  <button
                    onClick={() =>
                      onHighlightInGraph(
                        shishanList.filter((s) => s.grade === 'S' || s.grade === 'A').map((s) => s.file.id),
                        '屎山高危文件 (S/A)'
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 whitespace-nowrap"
                  >
                    <Network className="h-3.5 w-3.5" />
                    在图中标红高危 ({severeShishanCount})
                  </button>
                )}
              </div>

              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-medium text-slate-500">
                    <tr>
                      <th className="w-12 px-3 py-2.5 text-center">#</th>
                      <th className="px-3 py-2.5">文件</th>
                      <th className="w-36 px-3 py-2.5">屎山指数</th>
                      <th className="w-14 px-3 py-2.5 text-center">等级</th>
                      <th className="px-3 py-2.5">主要成因</th>
                      <th className="w-40 px-3 py-2.5 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {shishanList.slice(0, 40).map((entry, idx) => (
                      <tr key={entry.file.id} className="hover:bg-slate-50/80">
                        <td className="px-3 py-2.5 text-center font-mono text-slate-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            onClick={() => onSelectFile(entry.file.id)}
                            className="text-left hover:text-blue-600"
                          >
                            <div className="font-mono font-medium text-slate-900">{entry.file.name}</div>
                            <div className="truncate font-mono text-[10px] text-slate-400 max-w-[260px]">{entry.file.id}</div>
                          </button>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full ${
                                  entry.score >= 72
                                    ? 'bg-red-600'
                                    : entry.score >= 52
                                    ? 'bg-orange-500'
                                    : entry.score >= 34
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                                }`}
                                style={{ width: `${entry.score}%` }}
                              />
                            </div>
                            <span className="w-7 text-right font-mono font-semibold text-slate-800 tabular-nums">
                              {entry.score}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span className={`inline-block w-6 rounded py-0.5 font-mono text-[11px] font-bold ${GRADE_STYLE[entry.grade]}`}>
                            {entry.grade}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {entry.reasons.slice(0, 4).map((r) => (
                              <span
                                key={r}
                                className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700"
                              >
                                {r}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              onClick={() => {
                                const firstFinding = findings.find((f) => f.fileId === entry.file.id);
                                if (entry.longestFn) {
                                  onLocateInCode({
                                    fileId: entry.file.id,
                                    startLine: entry.longestFn.startLine,
                                    endLine: entry.longestFn.endLine,
                                    tone: 'warning',
                                    label: `最长函数 ${entry.longestFn.name}（${entry.longestFnLines} 行）`,
                                  });
                                } else if (firstFinding) {
                                  onLocateInCode({
                                    fileId: entry.file.id,
                                    startLine: firstFinding.line,
                                    endLine: firstFinding.line,
                                    tone: severityToTone(firstFinding.severity),
                                    label: firstFinding.message,
                                  });
                                } else {
                                  onLocateInCode({
                                    fileId: entry.file.id,
                                    startLine: 1,
                                    endLine: 1,
                                    tone: 'info',
                                    label: entry.reasons[0] || entry.file.name,
                                  });
                                }
                              }}
                              title="在代码预览中定位并高亮关键区域"
                              className="inline-flex items-center gap-0.5 rounded px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Code2 className="h-3 w-3" />
                              代码
                            </button>
                            <button
                              onClick={() => onFocusInGraph(entry.file.id)}
                              className="rounded px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                            >
                              定位
                            </button>
                            <button
                              onClick={() => onExplainFile(entry.file)}
                              className="inline-flex items-center gap-0.5 rounded px-2 py-1 text-[11px] font-medium text-blue-600 hover:bg-blue-50"
                            >
                              <Sparkles className="h-3 w-3" />
                              建议
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 2: Hardcode & Smell Findings */}
          {activeTab === 'findings' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px] max-w-xs">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={findingQuery}
                    onChange={(e) => setFindingQuery(e.target.value)}
                    placeholder="搜索文件路径、描述或代码..."
                    className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-blue-500 focus:bg-white focus:outline-none"
                  />
                </div>
                <select
                  value={severityFilter}
                  onChange={(e) => setSeverityFilter(e.target.value as 'all' | HealthSeverity)}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
                >
                  <option value="all">全部级别</option>
                  {(Object.keys(HEALTH_SEVERITY_LABELS) as HealthSeverity[]).map((s) => (
                    <option key={s} value={s}>{HEALTH_SEVERITY_LABELS[s]}</option>
                  ))}
                </select>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    onClick={() => setCategoryFilter('all')}
                    className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                      categoryFilter === 'all'
                        ? 'border-blue-200 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    全部 ({findings.length})
                  </button>
                  {(Object.keys(HEALTH_CATEGORY_LABELS) as HealthCategory[]).map((cat) => {
                    const cnt = categoryCounts.get(cat) || 0;
                    if (cnt === 0) return null;
                    return (
                      <button
                        key={cat}
                        onClick={() => setCategoryFilter(cat)}
                        className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          categoryFilter === cat
                            ? 'border-blue-200 bg-blue-50 text-blue-700'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {HEALTH_CATEGORY_LABELS[cat]} ({cnt})
                      </button>
                    );
                  })}
                </div>
              </div>

              {filteredFindings.length === 0 ? (
                <div className="rounded-md border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500">
                  当前筛选条件下未检测到硬编码、敏感信息或坏味道问题。
                </div>
              ) : (
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                  {filteredFindings.slice(0, 120).map((item) => (
                    <div key={item.id} className="p-3 transition-colors hover:bg-slate-50/70">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${SEVERITY_STYLE[item.severity]}`}>
                            {HEALTH_SEVERITY_LABELS[item.severity]}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                            {HEALTH_CATEGORY_LABELS[item.category]}
                          </span>
                          <span className="text-xs font-medium text-slate-900">{item.message}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() =>
                              onLocateInCode({
                                fileId: item.fileId,
                                startLine: item.line,
                                endLine: item.line,
                                tone: severityToTone(item.severity),
                                label: `${HEALTH_CATEGORY_LABELS[item.category]}：${item.message}`,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-medium text-blue-700 transition-colors hover:bg-blue-100"
                            title="打开源码并高亮定位到该行"
                          >
                            <Code2 className="h-3 w-3" />
                            {item.fileId}:{item.line}
                          </button>
                        </div>
                      </div>
                      {item.snippet && (
                        <button
                          type="button"
                          onClick={() =>
                            onLocateInCode({
                              fileId: item.fileId,
                              startLine: item.line,
                              endLine: item.line,
                              tone: severityToTone(item.severity),
                              label: `${HEALTH_CATEGORY_LABELS[item.category]}：${item.message}`,
                            })
                          }
                          className="mt-2 block w-full overflow-x-auto rounded bg-slate-900 px-2.5 py-1.5 text-left font-mono text-[11px] text-slate-100 transition-opacity hover:opacity-90"
                          title="点击定位到源码对应行"
                        >
                          {item.snippet}
                        </button>
                      )}
                      <p className="mt-1.5 text-[11px] text-slate-500">建议：{item.suggestion}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Duplicate / Similar Code */}
          {activeTab === 'duplicates' && (
            <div className="space-y-4">
              {duplicates.length === 0 ? (
                <div className="rounded-md border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500">
                  未检测到高相似度重复代码片段（可通过本地 Agent 扫描完整源码获得更准确的结果）。
                </div>
              ) : (
                duplicates.map((group, idx) => (
                  <div key={group.id} className="rounded-md border border-slate-200 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-xs text-slate-900">相似片段 #{idx + 1}</span>
                        <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700">
                          相似度 {group.similarity}%
                        </span>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          约 {group.lineCount} 行 · {group.occurrences.length} 处出现
                        </span>
                      </div>
                      <button
                        onClick={() => onExplainDuplicate(group)}
                        className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                      >
                        <Sparkles className="h-3 w-3" />
                        AI 抽离建议
                      </button>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
                      {group.occurrences.map((occ, oi) => (
                        <div key={`${occ.fileId}-${occ.startLine}-${oi}`} className="min-w-0 rounded border border-violet-200 bg-violet-50/30">
                          <div className="flex items-center justify-between gap-2 border-b border-violet-200/70 bg-violet-50/60 px-2.5 py-1.5">
                            <button
                              onClick={() =>
                                onLocateInCode({
                                  fileId: occ.fileId,
                                  startLine: occ.startLine,
                                  endLine: occ.endLine,
                                  tone: 'duplicate',
                                  label: `相似片段 #${idx + 1}（相似度 ${group.similarity}%）`,
                                })
                              }
                              className="truncate font-mono text-[11px] font-medium text-violet-700 hover:underline"
                            >
                              {occ.fileId}
                            </button>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono text-[10px] text-violet-600 tabular-nums">
                                L{occ.startLine}-L{occ.endLine}
                              </span>
                              <button
                                onClick={() =>
                                  onLocateInCode({
                                    fileId: occ.fileId,
                                    startLine: occ.startLine,
                                    endLine: occ.endLine,
                                    tone: 'duplicate',
                                    label: `相似片段 #${idx + 1}（相似度 ${group.similarity}%）`,
                                  })
                                }
                                className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-violet-700 border border-violet-200 hover:bg-violet-100"
                              >
                                <Code2 className="h-3 w-3" />定位
                              </button>
                            </div>
                          </div>
                          <pre className="max-h-44 overflow-auto p-2.5 font-mono text-[11px] leading-relaxed text-slate-800">
                            {occ.preview}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Tab 4: Orphans & Dead Exports */}
          {activeTab === 'dead' && (
            <div className="space-y-5">
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                说明：静态引用分析未覆盖动态 <code className="font-mono">import()</code>、反射、路由字符串或跨包外部调用，删除前请结合测试与检索确认。
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900">
                    孤立文件（无内部引用且非典型入口，{orphans.length} 个）
                  </h3>
                  {orphans.length > 0 && (
                    <button
                      onClick={() => onHighlightInGraph(orphans.map((o) => o.id), '孤立文件')}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                    >
                      <Network className="h-3 w-3" />
                      在图中高亮
                    </button>
                  )}
                </div>
                {orphans.length === 0 ? (
                  <p className="text-xs text-slate-400">未发现孤立文件。</p>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                    {orphans.map((f) => (
                      <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50">
                        <div className="min-w-0">
                          <button
                            onClick={() => onSelectFile(f.id)}
                            className="font-mono text-xs font-medium text-slate-900 hover:text-blue-600"
                          >
                            {f.id}
                          </button>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {f.codeLines} 行 · {f.functions.length} 函数 · 复杂度 {f.complexity}
                          </div>
                        </div>
                        <button
                          onClick={() => onFocusInGraph(f.id)}
                          className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                        >
                          定位
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold text-slate-900">
                  疑似未引用导出符号（{deadExports.length} 个）
                </h3>
                {deadExports.length === 0 ? (
                  <p className="text-xs text-slate-400">未检测到疑似闲置导出。</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-slate-200">
                    <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] font-medium text-slate-500">
                        <tr>
                          <th className="px-3 py-2">导出符号</th>
                          <th className="px-3 py-2">所属文件</th>
                          <th className="px-3 py-2 text-right">文件扇入</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {deadExports.slice(0, 80).map((d) => (
                          <tr key={`${d.fileId}:${d.symbol}`} className="hover:bg-slate-50">
                            <td className="px-3 py-2 font-mono font-medium text-slate-900">{d.symbol}</td>
                            <td className="px-3 py-2">
                              <button
                                onClick={() => {
                                  const line = findSymbolLine(d.fileId, d.symbol);
                                  onLocateInCode({
                                    fileId: d.fileId,
                                    startLine: line,
                                    endLine: line,
                                    tone: 'info',
                                    label: `疑似未引用导出：${d.symbol}`,
                                  });
                                }}
                                className="inline-flex items-center gap-1 font-mono text-blue-600 hover:underline"
                                title="在代码预览中定位导出定义"
                              >
                                <Code2 className="h-3 w-3 shrink-0" />
                                {d.fileId}
                              </button>
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-500 tabular-nums">{d.fanIn}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 5: Architecture Layer Violations & God Files */}
          {activeTab === 'arch' && (
            <div className="space-y-5">
              <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      分层依赖规则（自顶向下，允许上层引用下层，禁止反向引用或跨 ≥3 层跳跃）
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                      {layerRules.map((r, i) => (
                        <span key={r.id} className="inline-flex items-center gap-1">
                          <span className="rounded border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-800">
                            L{i + 1} {r.name}
                          </span>
                          {i < layerRules.length - 1 && <span className="text-slate-400">→</span>}
                        </span>
                      ))}
                    </div>
                  </div>
                  <button
                    onClick={() => setShowRuleEditor((v) => !v)}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {showRuleEditor ? '收起规则' : '编辑层级规则'}
                  </button>
                </div>

                {showRuleEditor && (
                  <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                    {layerRules.map((rule, idx) => (
                      <div key={rule.id} className="flex flex-wrap items-center gap-2 rounded bg-white p-2 border border-slate-200 text-xs">
                        <span className="w-7 font-mono text-[11px] font-semibold text-slate-400">L{idx + 1}</span>
                        <input
                          value={rule.name}
                          onChange={(e) => {
                            const copy = [...layerRules];
                            copy[idx] = { ...rule, name: e.target.value };
                            updateRules(copy);
                          }}
                          className="w-32 rounded border border-slate-200 px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                        />
                        <input
                          value={rule.patterns.join(', ')}
                          onChange={(e) => {
                            const copy = [...layerRules];
                            copy[idx] = {
                              ...rule,
                              patterns: e.target.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
                            };
                            updateRules(copy);
                          }}
                          placeholder="目录关键词，逗号分隔"
                          className="flex-1 min-w-[180px] rounded border border-slate-200 px-2 py-1 font-mono text-[11px] focus:border-blue-500 focus:outline-none"
                        />
                        <div className="flex items-center gap-0.5">
                          <button onClick={() => moveRule(idx, -1)} disabled={idx === 0} className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                          <button onClick={() => moveRule(idx, 1)} disabled={idx === layerRules.length - 1} className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                          <button onClick={() => removeRule(rule.id)} disabled={layerRules.length <= 2} className="rounded p-1 text-red-500 hover:bg-red-50 disabled:opacity-30"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </div>
                    ))}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        value={newRuleName}
                        onChange={(e) => setNewRuleName(e.target.value)}
                        placeholder="新层级名称"
                        className="w-32 rounded border border-slate-200 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                      />
                      <input
                        value={newRulePatterns}
                        onChange={(e) => setNewRulePatterns(e.target.value)}
                        placeholder="匹配目录（逗号分隔，如 infra, db）"
                        className="flex-1 min-w-[180px] rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] focus:border-blue-500 focus:outline-none"
                      />
                      <button
                        onClick={addRule}
                        className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                      >
                        <Plus className="h-3 w-3" />添加
                      </button>
                      <button
                        onClick={() => updateRules(DEFAULT_LAYER_RULES)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3 w-3" />恢复默认
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900">越层 / 反向依赖（{violations.length} 条）</h3>
                  {violations.length > 0 && (
                    <button
                      onClick={() => {
                        const ids = Array.from(
                          new Set(violations.flatMap((v) => [v.edge.source, v.edge.target]))
                        );
                        onHighlightInGraph(ids, '越层依赖涉及文件');
                      }}
                      className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                    >
                      <Network className="h-3 w-3" />
                      在图中高亮
                    </button>
                  )}
                </div>
                {violations.length === 0 ? (
                  <p className="text-xs text-slate-400">当前规则下未检测到反向依赖或跨层跳跃。</p>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                    {violations.map((v) => (
                      <div key={v.edge.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs hover:bg-slate-50">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${v.kind === 'reverse' ? 'border-red-200 bg-red-50 text-red-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
                            {v.kind === 'reverse' ? '反向依赖' : '跨层跳跃'}
                          </span>
                          <button onClick={() => onSelectFile(v.edge.source)} className="font-mono text-slate-900 hover:text-blue-600">{v.edge.source}</button>
                          <span className="text-[10px] text-slate-400">({v.sourceLayer})</span>
                          <span className="text-slate-400">→</span>
                          <button onClick={() => onSelectFile(v.edge.target)} className="font-mono text-slate-900 hover:text-blue-600">{v.edge.target}</button>
                          <span className="text-[10px] text-slate-400">({v.targetLayer})</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold text-slate-900">高耦合上帝文件（扇入+扇出 ≥ 6，{godFiles.length} 个）</h3>
                {godFiles.length === 0 ? (
                  <p className="text-xs text-slate-400">未检测到高耦合上帝文件。</p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {godFiles.map((gf) => (
                      <button
                        key={gf.id}
                        onClick={() => onSelectFile(gf.id)}
                        className="rounded-md border border-slate-200 p-3 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/30"
                      >
                        <div className="truncate font-mono text-xs font-semibold text-slate-900">{gf.name}</div>
                        <div className="truncate font-mono text-[10px] text-slate-400">{gf.id}</div>
                        <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-600 tabular-nums">
                          <span>扇入 <strong>{gf.fanIn}</strong></span>
                          <span>扇出 <strong>{gf.fanOut}</strong></span>
                          <span>复杂度 <strong>{gf.complexity}</strong></span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 6: Git Hotspots & Co-changes */}
          {activeTab === 'git' && (
            <div className="space-y-5">
              {!gitStats?.available ? (
                <div className="rounded-md border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500">
                  <GitBranch className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                  <p>当前项目未检测到可用的 Git 提交历史，或快照由旧版 Agent 生成。</p>
                  <p className="mt-1 text-[11px] text-slate-400">在 Git 仓库目录运行最新版 codelens-agent.mjs 即可自动统计近 90 天热点与共变文件。</p>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    {gitStats.branch && (
                      <span>分支：<strong className="font-mono text-slate-800">{gitStats.branch}</strong></span>
                    )}
                    {gitStats.rangeLabel && <span>范围：{gitStats.rangeLabel}</span>}
                  </div>

                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-slate-900">高频修改热点文件</h3>
                    {gitStats.hotspots.length === 0 ? (
                      <p className="text-xs text-slate-400">统计窗口内无文件提交记录。</p>
                    ) : (
                      <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                        {gitStats.hotspots.slice(0, 20).map((h) => (
                          <div key={h.fileId} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 hover:bg-slate-50">
                            <div className="min-w-0 flex-1">
                              <button
                                onClick={() => onSelectFile(h.fileId)}
                                className="truncate font-mono text-xs font-medium text-slate-900 hover:text-blue-600"
                              >
                                {h.fileId}
                              </button>
                              <div className="mt-0.5 text-[10px] text-slate-400">
                                贡献者：{h.authors.slice(0, 3).join(', ') || '—'} · 最近提交：{formatRelativeTime(h.lastCommitAt)}
                              </div>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <div className="hidden sm:block h-1.5 w-28 overflow-hidden rounded-full bg-slate-100">
                                <div
                                  className="h-full rounded-full bg-blue-600"
                                  style={{ width: `${Math.round((h.commits / maxGitCommits) * 100)}%` }}
                                />
                              </div>
                              <span className="w-16 text-right font-mono text-xs font-semibold text-slate-800 tabular-nums">
                                {h.commits} 次提交
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-slate-900">隐式共变文件对（经常一起改动）</h3>
                    {gitStats.coChanges.length === 0 ? (
                      <p className="text-xs text-slate-400">暂无显著共变文件对。</p>
                    ) : (
                      <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                        {gitStats.coChanges.slice(0, 15).map((cc) => (
                          <div key={`${cc.fileA}|${cc.fileB}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs hover:bg-slate-50">
                            <div className="flex flex-wrap items-center gap-2 min-w-0 font-mono">
                              <button onClick={() => onSelectFile(cc.fileA)} className="text-slate-900 hover:text-blue-600">{cc.fileA}</button>
                              <span className="text-slate-400">↔</span>
                              <button onClick={() => onSelectFile(cc.fileB)} className="text-slate-900 hover:text-blue-600">{cc.fileB}</button>
                            </div>
                            <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-medium text-blue-700 tabular-nums shrink-0">
                              同改 {cc.count} 次
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
