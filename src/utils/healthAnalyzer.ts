import type {
  DependencyEdge,
  DuplicateGroup,
  FileNode,
  FunctionSymbol,
  HealthCategory,
  HealthFinding,
  HealthSeverity,
  ProjectSnapshot,
} from '../types/analysis';

export interface ShishanEntry {
  file: FileNode;
  score: number;
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
  reasons: string[];
  longestFn: FunctionSymbol | null;
  longestFnLines: number;
  maxParams: number;
  commentRatio: number;
  findingCount: number;
  highFindingCount: number;
}

export interface DeadExportItem {
  fileId: string;
  symbol: string;
  fanIn: number;
}

export interface LayerRule {
  id: string;
  name: string;
  patterns: string[];
}

export interface LayerViolation {
  edge: DependencyEdge;
  sourceLayer: string;
  targetLayer: string;
  sourceOrder: number;
  targetOrder: number;
  kind: 'reverse' | 'skip';
}

export const HEALTH_CATEGORY_LABELS: Record<HealthCategory, string> = {
  secret: '敏感密钥',
  hardcode: '硬编码',
  swallowed_error: '异常吞噬',
  todo: 'TODO/FIXME',
  debug: '调试残留',
  type_escape: '类型逃逸',
  smell: '代码坏味道',
};

export const HEALTH_SEVERITY_LABELS: Record<HealthSeverity, string> = {
  critical: '高危',
  high: '严重',
  medium: '中等',
  low: '提示',
};

export const DEFAULT_LAYER_RULES: LayerRule[] = [
  { id: 'layer-entry', name: '入口与路由层', patterns: ['pages', 'views', 'routes', 'app', 'main', 'entry'] },
  { id: 'layer-ui', name: '组件展示层', patterns: ['components', 'widgets', 'ui', 'screens'] },
  { id: 'layer-state', name: '状态与 Hook 层', patterns: ['hooks', 'store', 'stores', 'state', 'context', 'controllers'] },
  { id: 'layer-service', name: '业务服务层', patterns: ['services', 'service', 'api', 'pipeline', 'analytics', 'domain', 'handlers'] },
  { id: 'layer-base', name: '基础与工具层', patterns: ['utils', 'lib', 'common', 'shared', 'helpers', 'config', 'models', 'types', 'core'] },
];

const LAYER_RULES_STORAGE_KEY = 'codelens_arch_layer_rules';

export function loadLayerRules(): LayerRule[] {
  try {
    const raw = localStorage.getItem(LAYER_RULES_STORAGE_KEY);
    if (!raw) return DEFAULT_LAYER_RULES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length >= 2) {
      return parsed.filter(
        (r: any) => typeof r?.id === 'string' && typeof r?.name === 'string' && Array.isArray(r?.patterns)
      );
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_LAYER_RULES;
}

export function saveLayerRules(rules: LayerRule[]): void {
  try {
    localStorage.setItem(LAYER_RULES_STORAGE_KEY, JSON.stringify(rules));
  } catch {
    // ignore storage errors
  }
}

const ENTRY_NAME_RE = /^(main|index|app|server|cli|manage|wsgi|asgi|__init__|__main__|conftest|setup|vite\.config|next\.config)\./i;

export function isLikelyEntryFile(file: FileNode): boolean {
  if (ENTRY_NAME_RE.test(file.name)) return true;
  if (/\.(test|spec)\.(ts|tsx|js|jsx|py)$/i.test(file.name)) return true;
  if (/^test_.*\.py$/i.test(file.name)) return true;
  return false;
}

export function computeShishanScores(
  snapshot: ProjectSnapshot,
  findings: HealthFinding[]
): ShishanEntry[] {
  const byFile = new Map<string, HealthFinding[]>();
  for (const f of findings) {
    if (!byFile.has(f.fileId)) byFile.set(f.fileId, []);
    byFile.get(f.fileId)!.push(f);
  }

  return snapshot.files
    .map((file) => {
      const fileFindings = byFile.get(file.id) || [];
      const highFindingCount = fileFindings.filter(
        (f) => f.severity === 'critical' || f.severity === 'high'
      ).length;

      let longestFn: FunctionSymbol | null = null;
      let longestFnLines = 0;
      let maxParams = 0;
      for (const fn of file.functions) {
        const len = Math.max(1, fn.endLine - fn.startLine + 1);
        if (len > longestFnLines) {
          longestFnLines = len;
          longestFn = fn;
        }
        if (fn.paramsCount > maxParams) maxParams = fn.paramsCount;
      }

      const commentRatio = file.totalLines > 0 ? file.commentLines / file.totalLines : 0;
      const coupling = file.fanIn + file.fanOut;
      const reasons: string[] = [];

      let score = 0;
      if (file.complexity >= 28) { score += 28; reasons.push(`圈复杂度 ${file.complexity}`); }
      else if (file.complexity >= 18) { score += 18; reasons.push(`复杂度偏高 (${file.complexity})`); }
      else if (file.complexity >= 10) { score += 8; }

      if (file.nestingDepth >= 5) { score += 18; reasons.push(`嵌套 ${file.nestingDepth} 层`); }
      else if (file.nestingDepth >= 4) { score += 11; reasons.push(`嵌套较深 (${file.nestingDepth} 层)`); }
      else if (file.nestingDepth >= 3) { score += 5; }

      if (longestFnLines >= 120) { score += 18; reasons.push(`超长函数 ${longestFnLines} 行`); }
      else if (longestFnLines >= 80) { score += 12; reasons.push(`长函数 ${longestFnLines} 行`); }
      else if (longestFnLines >= 55) { score += 6; }

      if (file.codeLines >= 350) { score += 14; reasons.push(`大文件 ${file.codeLines} 行`); }
      else if (file.codeLines >= 220) { score += 8; }

      if (maxParams >= 6) { score += 10; reasons.push(`参数过多 (${maxParams} 个)`); }
      else if (maxParams >= 4) { score += 4; }

      if (coupling >= 8) { score += 12; reasons.push(`高耦合 (${file.fanIn}入/${file.fanOut}出)`); }
      else if (coupling >= 5) { score += 6; }

      if (file.codeLines >= 150 && commentRatio < 0.05) {
        score += 7;
        reasons.push(`注释率仅 ${Math.round(commentRatio * 100)}%`);
      }

      if (highFindingCount > 0) {
        score += Math.min(18, highFindingCount * 7);
        reasons.push(`含 ${highFindingCount} 个高危/严重隐患`);
      } else if (fileFindings.length > 0) {
        score += Math.min(10, fileFindings.length * 2);
      }

      const inCycle = snapshot.circularGroups.some((g) => g.cycle.includes(file.id));
      if (inCycle) {
        score += 10;
        reasons.push('处于循环依赖');
      }

      const finalScore = Math.max(0, Math.min(100, Math.round(score)));
      const grade: ShishanEntry['grade'] =
        finalScore >= 72 ? 'S' : finalScore >= 52 ? 'A' : finalScore >= 34 ? 'B' : finalScore >= 18 ? 'C' : 'D';

      if (reasons.length === 0) reasons.push('结构清晰');

      return {
        file,
        score: finalScore,
        grade,
        reasons,
        longestFn,
        longestFnLines,
        maxParams,
        commentRatio,
        findingCount: fileFindings.length,
        highFindingCount,
      };
    })
    .sort((a, b) => b.score - a.score);
}

export function detectOrphanAndDeadExports(snapshot: ProjectSnapshot): {
  orphans: FileNode[];
  deadExports: DeadExportItem[];
} {
  const orphans = snapshot.files.filter(
    (f) => f.fanIn === 0 && !isLikelyEntryFile(f)
  );

  const importedSymbolsByTarget = new Map<string, Set<string>>();
  const hasWildcardImport = new Set<string>();
  for (const e of snapshot.edges) {
    if (!importedSymbolsByTarget.has(e.target)) {
      importedSymbolsByTarget.set(e.target, new Set());
    }
    if (!e.symbols || e.symbols.length === 0) {
      hasWildcardImport.add(e.target);
    } else {
      for (const s of e.symbols) {
        if (s === '*' || s.includes('*')) hasWildcardImport.add(e.target);
        importedSymbolsByTarget.get(e.target)!.add(s);
      }
    }
  }

  const deadExports: DeadExportItem[] = [];
  for (const f of snapshot.files) {
    if (isLikelyEntryFile(f)) continue;
    if (hasWildcardImport.has(f.id)) continue;
    const used = importedSymbolsByTarget.get(f.id) || new Set<string>();
    for (const sym of f.exports) {
      if (!sym || sym === 'default') continue;
      if (!used.has(sym)) {
        deadExports.push({ fileId: f.id, symbol: sym, fanIn: f.fanIn });
      }
    }
  }

  return { orphans, deadExports };
}

function matchFileLayer(file: FileNode, rules: LayerRule[]): { index: number; rule: LayerRule } | null {
  const lowerPath = file.id.toLowerCase();
  const segments = lowerPath.split('/');
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    for (const rawPat of rule.patterns) {
      const pat = rawPat.trim().toLowerCase();
      if (!pat) continue;
      if (segments.some((seg) => seg === pat || seg.startsWith(`${pat}.`) || seg.startsWith(`${pat}_`))) {
        return { index: i, rule };
      }
      if (pat.includes('/') && lowerPath.includes(pat)) {
        return { index: i, rule };
      }
    }
  }
  return null;
}

export function detectArchitectureViolations(
  snapshot: ProjectSnapshot,
  rules: LayerRule[]
): { violations: LayerViolation[]; godFiles: FileNode[] } {
  const fileMap = new Map(snapshot.files.map((f) => [f.id, f]));
  const violations: LayerViolation[] = [];

  for (const edge of snapshot.edges) {
    const src = fileMap.get(edge.source);
    const tgt = fileMap.get(edge.target);
    if (!src || !tgt) continue;
    const srcLayer = matchFileLayer(src, rules);
    const tgtLayer = matchFileLayer(tgt, rules);
    if (!srcLayer || !tgtLayer) continue;

    if (srcLayer.index > tgtLayer.index) {
      violations.push({
        edge,
        sourceLayer: srcLayer.rule.name,
        targetLayer: tgtLayer.rule.name,
        sourceOrder: srcLayer.index,
        targetOrder: tgtLayer.index,
        kind: 'reverse',
      });
    } else if (tgtLayer.index - srcLayer.index >= 3) {
      violations.push({
        edge,
        sourceLayer: srcLayer.rule.name,
        targetLayer: tgtLayer.rule.name,
        sourceOrder: srcLayer.index,
        targetOrder: tgtLayer.index,
        kind: 'skip',
      });
    }
  }

  const godFiles = snapshot.files
    .filter((f) => f.fanIn + f.fanOut >= 6 || (f.fanIn >= 3 && f.fanOut >= 3))
    .sort((a, b) => b.fanIn + b.fanOut - (a.fanIn + a.fanOut));

  return { violations, godFiles };
}

// Frontend source analyzer (mirrors codelens-agent.mjs so demo/offline snapshots with snippets work identically)
export function scanSourceForFindings(
  fileId: string,
  content: string,
  lang: FileNode['language']
): HealthFinding[] {
  const lines = content.split(/\r?\n/);
  const findings: HealthFinding[] = [];
  const push = (
    category: HealthCategory,
    severity: HealthSeverity,
    line: number,
    rule: string,
    message: string,
    snippet: string,
    suggestion: string
  ) => {
    if (findings.length >= 20) return;
    findings.push({
      id: `${fileId}:${line}:${rule}:${findings.length}`,
      category,
      severity,
      fileId,
      line,
      rule,
      message,
      snippet: snippet.trim().slice(0, 140),
      suggestion,
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // 1. Secrets / credentials
    if (/AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}/.test(raw)) {
      push('secret', 'critical', i + 1, 'hardcoded-token', '疑似硬编码密钥或私钥凭证', raw, '立即吊销并迁移至环境变量或密钥管理服务。');
      continue;
    }
    if (/(?:password|passwd|secret|api_?key|access_?token|private_?key)\s*[:=]\s*['"`][^'"`\s]{6,}['"`]/i.test(raw) && !/process\.env|os\.environ|getenv|example|placeholder|your[_-]/i.test(raw)) {
      push('secret', 'critical', i + 1, 'hardcoded-secret', '疑似硬编码密码 / Token / API Key', raw, '改用环境变量（.env）并在运行时注入。');
      continue;
    }

    // 2. Hardcoded URL / IP / raw SQL / magic numbers
    const urlMatch = raw.match(/https?:\/\/(?!(?:localhost|127\.0\.0\.1|example\.com|w3\.org))[^\s'"`)]+/i);
    if (urlMatch && !trimmed.startsWith('//') && !trimmed.startsWith('#') && !trimmed.startsWith('*')) {
      push('hardcode', 'medium', i + 1, 'hardcoded-url', `硬编码外部地址：${urlMatch[0].slice(0, 48)}`, raw, '抽离到统一配置文件或环境变量中，便于多环境切换。');
    } else if (/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{2,5})?\b/.test(raw) && !/127\.0\.0\.1|0\.0\.0\.0/.test(raw) && !trimmed.startsWith('//') && !trimmed.startsWith('#')) {
      push('hardcode', 'high', i + 1, 'hardcoded-ip', '硬编码 IP 地址（或端口）', raw, '移入配置文件或服务发现环境变量。');
    } else if (!trimmed.startsWith('//') && !trimmed.startsWith('#') && /['"`]\s*(?:SELECT|INSERT|UPDATE|DELETE)\s+.+(?:FROM|INTO|SET)\s+/i.test(raw)) {
      push('hardcode', 'medium', i + 1, 'raw-sql', '代码中内联拼接原始 SQL', raw, '使用参数化查询 / ORM，避免硬编码与 SQL 注入风险。');
    }

    // Magic numbers in comparisons/arithmetic (ignore 0, 1, 2, -1, 100, 1000)
    if (
      !trimmed.startsWith('//') &&
      !trimmed.startsWith('#') &&
      !trimmed.startsWith('import ') &&
      !trimmed.startsWith('export ') &&
      /^(?:const|let|var|[A-Z_]{3,})/.test(trimmed) === false
    ) {
      const magic = raw.match(/(?:===|!==|==|!=|>=|<=|>|<|\*)\s*(\d+(?:\.\d+)?)\b/);
      if (magic) {
        const val = Number(magic[1]);
        if (![0, 1, 2, 10, 100, 1000].includes(val) && (val >= 3 || !Number.isInteger(val))) {
          push('hardcode', 'low', i + 1, 'magic-number', `疑似魔法数字 ${magic[1]}`, raw, '提取为具名常量（如 TAX_RATE、BULK_THRESHOLD）。');
        }
      }
    }

    // 3. TODO / FIXME / HACK
    const todoMatch = raw.match(/\b(TODO|FIXME|HACK|XXX)\b[:\s-]*(.*)/);
    if (todoMatch) {
      const sev: HealthSeverity = todoMatch[1] === 'FIXME' || todoMatch[1] === 'HACK' ? 'medium' : 'low';
      push('todo', sev, i + 1, todoMatch[1].toLowerCase(), `${todoMatch[1]}：${todoMatch[2].trim().slice(0, 60) || '待处理技术债'}`, raw, '评估是否需创建 Issue 跟进或在重构时一并清理。');
    }

    // 4. Swallowed errors
    if (lang === 'py') {
      if (/^\s*except\b.*:\s*pass\b/.test(raw) || (/^\s*except\b.*:\s*$/.test(raw) && /^\s*pass\s*$/.test(lines[i + 1] || ''))) {
        push('swallowed_error', 'high', i + 1, 'silent-except', '异常被 except ... pass 静默吞噬', raw, '至少记录错误日志或仅捕获特定异常并上抛。');
      }
    } else {
      if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(raw) || (/catch\s*(?:\([^)]*\))?\s*\{\s*$/.test(raw) && /^\s*\}\s*$/.test(lines[i + 1] || ''))) {
        push('swallowed_error', 'high', i + 1, 'empty-catch', '空 catch 块静默吞噬异常', raw, '记录异常信息或向调用方返回明确错误状态。');
      }
    }

    // 5. Debug leftovers
    if (lang === 'py') {
      if (/^\s*print\s*\(/.test(raw)) {
        push('debug', 'low', i + 1, 'print-leftover', '残留 print 调试输出', raw, '替换为结构化 logger（如 logging.info）。');
      }
    } else if (/\bconsole\.(?:log|debug)\s*\(/.test(raw) && !trimmed.startsWith('//')) {
      push('debug', 'low', i + 1, 'console-log', '残留 console.log / debug 输出', raw, '移除或改用统一日志工具。');
    }

    // 6. Type escapes
    if (lang === 'py') {
      if (/#\s*type:\s*ignore/.test(raw)) {
        push('type_escape', 'low', i + 1, 'type-ignore', '使用 # type: ignore 跳过类型检查', raw, '补全准确的类型注解以保障静态检查覆盖。');
      }
    } else if ((/:\s*any\b|\bas\s+any\b/.test(raw) || /@ts-ignore|@ts-nocheck/.test(raw)) && !trimmed.startsWith('//')) {
      push('type_escape', 'medium', i + 1, 'ts-any', '使用 any / @ts-ignore 绕过类型检查', raw, '替换为具体接口类型或 unknown + 类型守卫。');
    }
  }

  return findings;
}

function normalizeCodeLine(line: string, lang: FileNode['language']): string {
  let s = line.trim();
  if (!s) return '';
  if (lang === 'py' && s.startsWith('#')) return '';
  if (lang !== 'py' && (s.startsWith('//') || s.startsWith('/*') || s.startsWith('*'))) return '';
  if (/^(?:import|from|export\s+\{)\b/.test(s)) return '';
  s = s.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '$STR');
  s = s.replace(/\b\d+(?:\.\d+)?\b/g, '$NUM');
  s = s.replace(/\s+/g, ' ');
  return s.length >= 6 ? s : '';
}

export function detectDuplicatesFromFiles(files: FileNode[]): DuplicateGroup[] {
  const blocks: Array<{
    fileId: string;
    name: string;
    startLine: number;
    endLine: number;
    normLines: string[];
    rawLines: string[];
    shingles: Set<string>;
  }> = [];

  for (const f of files) {
    if (!f.snippet) continue;
    const rawLines = f.snippet.split(/\r?\n/);
    const normPairs: Array<{ lineNo: number; norm: string; raw: string }> = [];
    rawLines.forEach((raw, idx) => {
      const norm = normalizeCodeLine(raw, f.language);
      if (norm) normPairs.push({ lineNo: idx + 1, norm, raw });
    });

    const WIN = 5;
    if (normPairs.length < WIN) continue;

    // Sample non-overlapping / lightly stepped windows to keep blocks compact
    for (let i = 0; i <= normPairs.length - WIN; i += 2) {
      const slice = normPairs.slice(i, i + Math.min(8, normPairs.length - i));
      const normLines = slice.map((x) => x.norm);
      const shingles = new Set<string>();
      for (let k = 0; k < normLines.length - 1; k++) {
        shingles.add(`${normLines[k]}|${normLines[k + 1]}`);
      }
      if (shingles.size < 3) continue;
      blocks.push({
        fileId: f.id,
        name: f.name,
        startLine: slice[0].lineNo,
        endLine: slice[slice.length - 1].lineNo,
        normLines,
        rawLines: slice.map((x) => x.raw),
        shingles,
      });
    }
  }

  const groups: DuplicateGroup[] = [];
  const usedPairs = new Set<string>();

  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i];
      const b = blocks[j];
      if (a.fileId === b.fileId && Math.abs(a.startLine - b.startLine) < 5) continue;
      const pairKey = `${a.fileId}|${b.fileId}`;
      if (usedPairs.has(pairKey)) continue;

      let inter = 0;
      for (const sh of a.shingles) if (b.shingles.has(sh)) inter++;
      const union = a.shingles.size + b.shingles.size - inter;
      const sim = union > 0 ? inter / union : 0;
      if (sim >= 0.55) {
        usedPairs.add(pairKey);
        groups.push({
          id: `dup-${groups.length + 1}`,
          similarity: Math.round(sim * 100),
          lineCount: Math.max(a.endLine - a.startLine + 1, b.endLine - b.startLine + 1),
          tokenCount: a.normLines.join(' ').split(/\s+/).length,
          occurrences: [
            {
              fileId: a.fileId,
              name: a.name,
              startLine: a.startLine,
              endLine: a.endLine,
              lineCount: a.endLine - a.startLine + 1,
              preview: a.rawLines.join('\n'),
            },
            {
              fileId: b.fileId,
              name: b.name,
              startLine: b.startLine,
              endLine: b.endLine,
              lineCount: b.endLine - b.startLine + 1,
              preview: b.rawLines.join('\n'),
            },
          ],
        });
      }
    }
  }

  return groups.sort((a, b) => b.similarity - a.similarity).slice(0, 30);
}

export function computeOverallHealthScore(
  shishan: ShishanEntry[],
  findings: HealthFinding[],
  duplicateCount: number,
  circularCount: number,
  violationCount: number
): number {
  const avgShishan = shishan.length
    ? shishan.reduce((s, x) => s + x.score, 0) / shishan.length
    : 0;
  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const highCount = findings.filter((f) => f.severity === 'high').length;
  const penalty =
    avgShishan * 0.45 +
    criticalCount * 8 +
    highCount * 3.5 +
    duplicateCount * 3 +
    circularCount * 4 +
    violationCount * 2;
  return Math.max(5, Math.min(100, Math.round(100 - penalty)));
}

export function buildHealthMarkdownReport(params: {
  snapshot: ProjectSnapshot;
  healthScore: number;
  shishan: ShishanEntry[];
  findings: HealthFinding[];
  duplicates: DuplicateGroup[];
  orphans: FileNode[];
  deadExports: DeadExportItem[];
  violations: LayerViolation[];
}): string {
  const { snapshot, healthScore, shishan, findings, duplicates, orphans, deadExports, violations } = params;
  const lines: string[] = [
    `# CodeLens 代码体检报告 — ${snapshot.projectName}`,
    '',
    `- **生成时间**：${new Date().toLocaleString('zh-CN')}`,
    `- **综合健康评分**：**${healthScore} / 100**`,
    `- **文件总数**：${snapshot.summary.fileCount}（代码行 ${snapshot.summary.totalCodeLines}）`,
    `- **循环依赖**：${snapshot.circularGroups.length} 组`,
    `- **硬编码/坏味道发现**：${findings.length} 项`,
    `- **相似代码组**：${duplicates.length} 组`,
    `- **孤立文件 / 疑似未引用导出**：${orphans.length} / ${deadExports.length}`,
    `- **架构越层/跨层依赖**：${violations.length} 条`,
    '',
    '## 1. 屎山代码排行（Top 10）',
    '',
    '| 排名 | 文件 | 屎山指数 | 等级 | 主要原因 |',
    '| --- | --- | ---: | :---: | --- |',
    ...shishan.slice(0, 10).map(
      (s, i) => `| ${i + 1} | \`${s.file.id}\` | ${s.score} | ${s.grade} | ${s.reasons.join('、')} |`
    ),
    '',
    '## 2. 硬编码与代码坏味道',
    '',
    ...(findings.length === 0
      ? ['未检测到显著硬编码或坏味道问题。']
      : findings.slice(0, 50).map(
          (f) => `- **[${HEALTH_SEVERITY_LABELS[f.severity]} · ${HEALTH_CATEGORY_LABELS[f.category]}]** \`${f.fileId}:${f.line}\` — ${f.message}（建议：${f.suggestion}）`
        )),
    '',
    '## 3. 相似 / 重复代码片段',
    '',
    ...(duplicates.length === 0
      ? ['未检测到高相似度重复片段。']
      : duplicates.map(
          (d, i) => `- **组 ${i + 1}（相似度 ${d.similarity}%）**：${d.occurrences.map((o) => `\`${o.fileId}:L${o.startLine}-L${o.endLine}\``).join(' ↔ ')}`
        )),
    '',
    '## 4. 架构越层与循环依赖',
    '',
    ...(violations.length === 0 && snapshot.circularGroups.length === 0
      ? ['未检测到越层或循环依赖。']
      : [
          ...snapshot.circularGroups.map((g, i) => `- **循环环路 ${i + 1}**：${g.cycle.map((c) => `\`${c}\``).join(' → ')}`),
          ...violations.slice(0, 20).map((v) => `- **${v.kind === 'reverse' ? '反向依赖' : '跨层跳跃'}**：\`${v.edge.source}\` (${v.sourceLayer}) → \`${v.edge.target}\` (${v.targetLayer})`),
        ]),
    '',
    '## 5. 孤立文件',
    '',
    ...(orphans.length === 0 ? ['无孤立文件。'] : orphans.map((o) => `- \`${o.id}\` (${o.codeLines} 行, 复杂度 ${o.complexity})`)),
    '',
  ];
  return lines.join('\n');
}

export function downloadTextFile(content: string, filename: string, mime = 'text/markdown;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
