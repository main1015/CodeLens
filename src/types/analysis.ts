export type LanguageType = 'ts' | 'tsx' | 'js' | 'jsx' | 'py';

export type ComplexityLevel = 'low' | 'medium' | 'high';

export type DataSourceType = 'demo' | 'agent' | 'json';

export type AgentConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type ViewRoute =
  | 'overview'
  | 'graph'
  | 'heatmap'
  | 'health'
  | 'files'
  | 'changes'
  | 'agent'
  | 'ai';

export type FunctionKind =
  | 'function'
  | 'arrow'
  | 'component'
  | 'method'
  | 'python_def'
  | 'python_async_def';

export interface FunctionSymbol {
  id: string;
  name: string;
  fileId: string;
  kind: FunctionKind;
  startLine: number;
  endLine: number;
  paramsCount: number;
  complexity: number;
  nestingDepth: number;
  calls: string[];
  exported: boolean;
}

export interface FileNode {
  id: string;
  name: string;
  dir: string;
  language: LanguageType;
  sizeBytes: number;
  totalLines: number;
  codeLines: number;
  commentLines: number;
  complexity: number;
  maxFunctionComplexity: number;
  nestingDepth: number;
  maintainability: number;
  fanIn: number;
  fanOut: number;
  churnCount: number;
  functions: FunctionSymbol[];
  exports: string[];
  externalImports: string[];
  lastModified: number;
  snippet?: string;
  gitCommits?: number;
  lastAuthor?: string;
}

export type EdgeImportKind = 'esm' | 'cjs' | 'python' | 'dynamic';

export interface DependencyEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeImportKind;
  symbols: string[];
  isCircular?: boolean;
}

export interface CircularGroup {
  id: string;
  cycle: string[];
}

export interface ProjectSummary {
  fileCount: number;
  totalBytes: number;
  totalLines: number;
  totalCodeLines: number;
  totalFunctions: number;
  avgComplexity: number;
  maxComplexity: number;
  circularCount: number;
  languageCounts: Record<LanguageType, number>;
  languageBytes: Record<LanguageType, number>;
  highRiskCount: number;
  mediumRiskCount: number;
  lowRiskCount: number;
}

export type HealthSeverity = 'critical' | 'high' | 'medium' | 'low';

export type HealthCategory =
  | 'secret'
  | 'hardcode'
  | 'swallowed_error'
  | 'todo'
  | 'debug'
  | 'type_escape'
  | 'smell';

export interface HealthFinding {
  id: string;
  category: HealthCategory;
  severity: HealthSeverity;
  fileId: string;
  line: number;
  rule: string;
  message: string;
  snippet?: string;
  suggestion: string;
}

export interface DuplicateOccurrence {
  fileId: string;
  name: string;
  startLine: number;
  endLine: number;
  lineCount: number;
  preview: string;
}

export interface DuplicateGroup {
  id: string;
  similarity: number;
  lineCount: number;
  tokenCount: number;
  occurrences: DuplicateOccurrence[];
}

export interface GitHotspot {
  fileId: string;
  commits: number;
  authors: string[];
  lastCommitAt: number;
}

export interface GitCoChange {
  fileA: string;
  fileB: string;
  count: number;
}

export interface GitSummary {
  available: boolean;
  branch?: string;
  rangeLabel?: string;
  hotspots: GitHotspot[];
  coChanges: GitCoChange[];
}

export interface ProjectSnapshot {
  projectName: string;
  rootPath: string;
  scannedAt: number;
  source: DataSourceType;
  files: FileNode[];
  edges: DependencyEdge[];
  circularGroups: CircularGroup[];
  summary: ProjectSummary;
  healthFindings?: HealthFinding[];
  duplicateGroups?: DuplicateGroup[];
  gitStats?: GitSummary;
  codeScanAvailable?: boolean;
}

export type FileChangeType = 'added' | 'modified' | 'removed';

export interface FileChangeEvent {
  id: string;
  type: FileChangeType;
  fileId: string;
  timestamp: number;
  bytesDelta: number;
  linesDelta: number;
  complexityDelta: number;
  functionsDelta: number;
  impactedFiles: string[];
}

export type ExplainMode = 'file' | 'function' | 'cycle' | 'architecture' | 'duplicate' | 'health';

export type CodeHighlightTone = 'danger' | 'warning' | 'info' | 'duplicate';

export interface CodeHighlightRequest {
  fileId: string;
  startLine: number;
  endLine: number;
  tone?: CodeHighlightTone;
  label?: string;
  nonce: number;
}

export type AiProviderType = 'gemini' | 'ollama' | 'openai_compatible';

export interface AiConfig {
  provider: AiProviderType;
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
  stream: boolean;
  customSystemPrompt: string;
}

export interface ExplainRequestPayload {
  mode: ExplainMode;
  projectName: string;
  aiConfig?: AiConfig;
  file?: {
    id: string;
    language: LanguageType;
    sizeBytes: number;
    codeLines: number;
    complexity: number;
    nestingDepth: number;
    maintainability: number;
    fanIn: number;
    fanOut: number;
    exports: string[];
    externalImports: string[];
    functions: Array<{
      name: string;
      kind: FunctionKind;
      startLine: number;
      endLine: number;
      complexity: number;
      paramsCount: number;
    }>;
    upstream: string[];
    downstream: string[];
    snippet?: string;
  };
  func?: {
    name: string;
    fileId: string;
    kind: FunctionKind;
    startLine: number;
    endLine: number;
    paramsCount: number;
    complexity: number;
    nestingDepth: number;
    calls: string[];
    snippet?: string;
  };
  cycle?: {
    files: string[];
    edgeDetails: Array<{ source: string; target: string; symbols: string[] }>;
  };
  architecture?: {
    summary: ProjectSummary;
    topHotspots: Array<{
      id: string;
      language: LanguageType;
      codeLines: number;
      complexity: number;
      fanIn: number;
      fanOut: number;
    }>;
    circularGroups: string[][];
    directories: Array<{ dir: string; files: number; codeLines: number; avgComplexity: number }>;
  };
  duplicate?: {
    similarity: number;
    lineCount: number;
    occurrences: Array<{ fileId: string; name: string; startLine: number; endLine: number; preview: string }>;
  };
  health?: {
    healthScore: number;
    shishanTop: Array<{ id: string; score: number; grade: string; reasons: string[] }>;
    findingsSummary: Array<{ category: string; count: number; topSample?: string }>;
    duplicateCount: number;
    orphanCount: number;
    violationCount: number;
    circularCount: number;
  };
}
