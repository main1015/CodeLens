import type {
  CircularGroup,
  ComplexityLevel,
  DependencyEdge,
  FileNode,
  FunctionKind,
  LanguageType,
  ProjectSnapshot,
  ProjectSummary,
} from '../types/analysis';

export const LANGUAGE_LABELS: Record<LanguageType, string> = {
  ts: 'TypeScript',
  tsx: 'React TSX',
  js: 'JavaScript',
  jsx: 'React JSX',
  py: 'Python',
};

export const LANGUAGE_COLORS: Record<LanguageType, string> = {
  ts: '#2563eb',
  tsx: '#0284c7',
  js: '#d97706',
  jsx: '#ea580c',
  py: '#059669',
};

export const FUNCTION_KIND_LABELS: Record<FunctionKind, string> = {
  function: '函数',
  arrow: '箭头函数',
  component: 'React 组件',
  method: '类方法',
  python_def: 'Python 函数',
  python_async_def: '异步函数',
};

export function getComplexityLevel(complexity: number): ComplexityLevel {
  if (complexity >= 20) return 'high';
  if (complexity >= 10) return 'medium';
  return 'low';
}

export function getComplexityLabel(level: ComplexityLevel): string {
  if (level === 'high') return '高复杂度';
  if (level === 'medium') return '中等';
  return '低复杂度';
}

export function getComplexityColor(complexity: number): string {
  if (complexity >= 20) return '#dc2626';
  if (complexity >= 10) return '#d97706';
  return '#16a34a';
}

export function getHeatmapFill(
  metric: 'complexity' | 'coupling' | 'churn',
  file: FileNode
): { bg: string; text: string; border: string; levelLabel: string } {
  let ratio = 0;
  if (metric === 'complexity') {
    ratio = Math.min(1, file.complexity / 36);
  } else if (metric === 'coupling') {
    ratio = Math.min(1, (file.fanIn + file.fanOut) / 10);
  } else {
    ratio = Math.min(1, file.churnCount / 12);
  }

  if (ratio >= 0.72) return { bg: '#fecaca', text: '#7f1d1d', border: '#ef4444', levelLabel: '高' };
  if (ratio >= 0.5) return { bg: '#fed7aa', text: '#7c2d12', border: '#f97316', levelLabel: '偏高' };
  if (ratio >= 0.3) return { bg: '#fef08a', text: '#713f12', border: '#eab308', levelLabel: '中等' };
  if (ratio >= 0.14) return { bg: '#bbf7d0', text: '#14532d', border: '#22c55e', levelLabel: '良好' };
  return { bg: '#dcfce7', text: '#166534', border: '#86efac', levelLabel: '清爽' };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatNumber(value: number): string {
  return value.toLocaleString('zh-CN');
}

export function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 5000) return '刚刚';
  if (diff < 60_000) return `${Math.floor(diff / 1000)} 秒前`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return new Date(timestamp).toLocaleDateString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function orderCyclePath(scc: string[], adj: Map<string, string[]>): string[] {
  const memberSet = new Set(scc);
  const start = scc[0];
  const path: string[] = [start];
  const visited = new Set<string>([start]);
  let current = start;

  while (path.length < scc.length) {
    const nextCandidates = (adj.get(current) || []).filter(
      (n) => memberSet.has(n) && !visited.has(n)
    );
    if (nextCandidates.length === 0) break;
    current = nextCandidates[0];
    visited.add(current);
    path.push(current);
  }
  for (const node of scc) {
    if (!visited.has(node)) path.push(node);
  }
  return path;
}

export function detectCircularDependencies(
  files: FileNode[],
  edges: DependencyEdge[]
): { groups: CircularGroup[]; circularEdgeIds: Set<string> } {
  const adj = new Map<string, string[]>();
  const validIds = new Set(files.map((f) => f.id));

  for (const f of files) adj.set(f.id, []);
  for (const e of edges) {
    if (validIds.has(e.source) && validIds.has(e.target) && e.source !== e.target) {
      adj.get(e.source)?.push(e.target);
    }
  }

  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const groups: CircularGroup[] = [];

  function strongConnect(v: string) {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) || []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);

      if (scc.length > 1) {
        scc.reverse();
        groups.push({ id: `cycle-${groups.length + 1}`, cycle: orderCyclePath(scc, adj) });
      }
    }
  }

  for (const f of files) {
    if (!indices.has(f.id)) strongConnect(f.id);
  }

  const circularEdgeIds = new Set<string>();
  for (const g of groups) {
    const memberSet = new Set(g.cycle);
    for (const e of edges) {
      if (memberSet.has(e.source) && memberSet.has(e.target)) {
        circularEdgeIds.add(e.id);
      }
    }
  }

  return { groups, circularEdgeIds };
}

export function recomputeSnapshot(
  base: Pick<ProjectSnapshot, 'projectName' | 'rootPath' | 'source' | 'scannedAt'>,
  files: FileNode[],
  edges: DependencyEdge[]
): ProjectSnapshot {
  const validIds = new Set(files.map((f) => f.id));
  const cleanEdges = edges.filter((e) => validIds.has(e.source) && validIds.has(e.target));

  const fanInMap = new Map<string, number>();
  const fanOutMap = new Map<string, number>();
  for (const f of files) {
    fanInMap.set(f.id, 0);
    fanOutMap.set(f.id, 0);
  }
  for (const e of cleanEdges) {
    fanOutMap.set(e.source, (fanOutMap.get(e.source) || 0) + 1);
    fanInMap.set(e.target, (fanInMap.get(e.target) || 0) + 1);
  }

  const { groups, circularEdgeIds } = detectCircularDependencies(files, cleanEdges);

  const updatedFiles: FileNode[] = files.map((f) => ({
    ...f,
    fanIn: fanInMap.get(f.id) || 0,
    fanOut: fanOutMap.get(f.id) || 0,
  }));

  const updatedEdges: DependencyEdge[] = cleanEdges.map((e) => ({
    ...e,
    isCircular: circularEdgeIds.has(e.id),
  }));

  const languageCounts: Record<LanguageType, number> = { ts: 0, tsx: 0, js: 0, jsx: 0, py: 0 };
  const languageBytes: Record<LanguageType, number> = { ts: 0, tsx: 0, js: 0, jsx: 0, py: 0 };

  let totalBytes = 0;
  let totalLines = 0;
  let totalCodeLines = 0;
  let totalFunctions = 0;
  let complexitySum = 0;
  let maxComplexity = 0;
  let highRiskCount = 0;
  let mediumRiskCount = 0;
  let lowRiskCount = 0;

  for (const f of updatedFiles) {
    languageCounts[f.language] = (languageCounts[f.language] || 0) + 1;
    languageBytes[f.language] = (languageBytes[f.language] || 0) + f.sizeBytes;
    totalBytes += f.sizeBytes;
    totalLines += f.totalLines;
    totalCodeLines += f.codeLines;
    totalFunctions += f.functions.length;
    complexitySum += f.complexity;
    if (f.complexity > maxComplexity) maxComplexity = f.complexity;

    const lvl = getComplexityLevel(f.complexity);
    if (lvl === 'high') highRiskCount++;
    else if (lvl === 'medium') mediumRiskCount++;
    else lowRiskCount++;
  }

  const summary: ProjectSummary = {
    fileCount: updatedFiles.length,
    totalBytes,
    totalLines,
    totalCodeLines,
    totalFunctions,
    avgComplexity: updatedFiles.length ? Number((complexitySum / updatedFiles.length).toFixed(1)) : 0,
    maxComplexity,
    circularCount: groups.length,
    languageCounts,
    languageBytes,
    highRiskCount,
    mediumRiskCount,
    lowRiskCount,
  };

  return {
    ...base,
    files: updatedFiles,
    edges: updatedEdges,
    circularGroups: groups,
    summary,
  };
}

export function getImpactedDownstream(startFileId: string, edges: DependencyEdge[]): string[] {
  const reverseAdj = new Map<string, string[]>();
  for (const e of edges) {
    if (!reverseAdj.has(e.target)) reverseAdj.set(e.target, []);
    reverseAdj.get(e.target)!.push(e.source);
  }
  const visited = new Set<string>([startFileId]);
  const queue: string[] = [startFileId];
  const impacted: string[] = [];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const parent of reverseAdj.get(cur) || []) {
      if (!visited.has(parent)) {
        visited.add(parent);
        impacted.push(parent);
        queue.push(parent);
      }
    }
  }
  return impacted;
}
