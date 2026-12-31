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

export interface ProjectSnapshot {
  projectName: string;
  rootPath: string;
  scannedAt: number;
  source: DataSourceType;
  files: FileNode[];
  edges: DependencyEdge[];
  circularGroups: CircularGroup[];
  summary: ProjectSummary;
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

export type ExplainMode = 'file' | 'function' | 'cycle' | 'architecture';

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
}
