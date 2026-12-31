import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Copy, Check, Crosshair, X } from 'lucide-react';
import type { CodeHighlightTone, LanguageType } from '../types/analysis';
import { LANGUAGE_LABELS } from '../utils/metrics';

export interface CodeHighlightRange {
  startLine: number; // 1-indexed inclusive
  endLine: number;   // 1-indexed inclusive
  tone?: CodeHighlightTone;
  label?: string;
  nonce?: number;
}

interface CodePreviewProps {
  code: string;
  language: LanguageType;
  fileKey: string;
  highlightRange?: CodeHighlightRange | null;
  onClearHighlight?: () => void;
}

interface FoldRegion {
  startLine: number; // 0-indexed
  endLine: number;   // 0-indexed, inclusive
  kind: 'function' | 'class';
}

type TokenKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'keyword'
  | 'literal'
  | 'number'
  | 'func'
  | 'type'
  | 'decorator'
  | 'tag'
  | 'punct';

interface Token {
  kind: TokenKind;
  text: string;
}

const JS_KEYWORDS = new Set([
  'import', 'export', 'from', 'default', 'as', 'const', 'let', 'var',
  'function', 'return', 'async', 'await', 'if', 'else', 'for', 'while',
  'do', 'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally',
  'throw', 'new', 'class', 'extends', 'implements', 'interface', 'type',
  'enum', 'typeof', 'instanceof', 'keyof', 'in', 'of', 'void', 'delete',
  'readonly', 'public', 'private', 'protected', 'static', 'this', 'super',
]);

const JS_LITERALS = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);

const PY_KEYWORDS = new Set([
  'import', 'from', 'as', 'def', 'class', 'return', 'async', 'await',
  'if', 'elif', 'else', 'for', 'while', 'break', 'continue', 'pass',
  'try', 'except', 'finally', 'raise', 'with', 'yield', 'lambda',
  'and', 'or', 'not', 'in', 'is', 'global', 'nonlocal', 'assert', 'del',
]);

const PY_LITERALS = new Set(['True', 'False', 'None', 'self', 'cls']);

const TOKEN_CLASSES: Record<TokenKind, string> = {
  plain: 'text-slate-800',
  comment: 'text-slate-400 italic',
  string: 'text-emerald-700',
  keyword: 'text-violet-700 font-medium',
  literal: 'text-amber-700',
  number: 'text-amber-600',
  func: 'text-blue-700',
  type: 'text-cyan-700',
  decorator: 'text-rose-600',
  tag: 'text-sky-700',
  punct: 'text-slate-500',
};

const HIGHLIGHT_STYLES: Record<
  CodeHighlightTone,
  { row: string; gutter: string; banner: string; dot: string }
> = {
  danger: {
    row: 'bg-red-100/80 border-l-[3px] border-red-500 hover:bg-red-100',
    gutter: 'bg-red-100/95 text-red-700 font-semibold border-r-red-200',
    banner: 'border-red-200 bg-red-50 text-red-800',
    dot: 'bg-red-500',
  },
  warning: {
    row: 'bg-amber-100/80 border-l-[3px] border-amber-500 hover:bg-amber-100',
    gutter: 'bg-amber-100/95 text-amber-800 font-semibold border-r-amber-200',
    banner: 'border-amber-200 bg-amber-50 text-amber-900',
    dot: 'bg-amber-500',
  },
  duplicate: {
    row: 'bg-violet-100/80 border-l-[3px] border-violet-500 hover:bg-violet-100',
    gutter: 'bg-violet-100/95 text-violet-800 font-semibold border-r-violet-200',
    banner: 'border-violet-200 bg-violet-50 text-violet-900',
    dot: 'bg-violet-500',
  },
  info: {
    row: 'bg-blue-100/80 border-l-[3px] border-blue-500 hover:bg-blue-100',
    gutter: 'bg-blue-100/95 text-blue-700 font-semibold border-r-blue-200',
    banner: 'border-blue-200 bg-blue-50 text-blue-900',
    dot: 'bg-blue-500',
  },
};

function tokenizeLines(lines: string[], lang: LanguageType): Token[][] {
  const isPy = lang === 'py';
  const keywords = isPy ? PY_KEYWORDS : JS_KEYWORDS;
  const literals = isPy ? PY_LITERALS : JS_LITERALS;
  const result: Token[][] = [];

  let inBlockComment = false;
  let pyTripleQuote: "'''" | '"""' | null = null;
  let inTemplate = false;

  const push = (arr: Token[], kind: TokenKind, text: string) => {
    if (!text) return;
    if (arr.length > 0 && arr[arr.length - 1].kind === kind) {
      arr[arr.length - 1].text += text;
    } else {
      arr.push({ kind, text });
    }
  };

  for (const line of lines) {
    const tokens: Token[] = [];
    let i = 0;
    const len = line.length;

    while (i < len) {
      // Multi-line block comment (JS/TS)
      if (inBlockComment) {
        const endIdx = line.indexOf('*/', i);
        if (endIdx === -1) {
          push(tokens, 'comment', line.slice(i));
          i = len;
        } else {
          push(tokens, 'comment', line.slice(i, endIdx + 2));
          i = endIdx + 2;
          inBlockComment = false;
        }
        continue;
      }

      // Multi-line triple-quoted string (Python)
      if (pyTripleQuote) {
        const endIdx = line.indexOf(pyTripleQuote, i);
        if (endIdx === -1) {
          push(tokens, 'string', line.slice(i));
          i = len;
        } else {
          push(tokens, 'string', line.slice(i, endIdx + 3));
          i = endIdx + 3;
          pyTripleQuote = null;
        }
        continue;
      }

      // Multi-line template literal (JS/TS)
      if (inTemplate) {
        let j = i;
        while (j < len) {
          if (line[j] === '\\' && j + 1 < len) {
            j += 2;
            continue;
          }
          if (line[j] === '`') {
            j++;
            inTemplate = false;
            break;
          }
          j++;
        }
        push(tokens, 'string', line.slice(i, j));
        i = j;
        continue;
      }

      const ch = line[i];

      // Whitespace
      if (ch === ' ' || ch === '\t') {
        let j = i;
        while (j < len && (line[j] === ' ' || line[j] === '\t')) j++;
        push(tokens, 'plain', line.slice(i, j));
        i = j;
        continue;
      }

      // Comments
      if (isPy && ch === '#') {
        push(tokens, 'comment', line.slice(i));
        break;
      }
      if (!isPy && ch === '/' && line[i + 1] === '/') {
        push(tokens, 'comment', line.slice(i));
        break;
      }
      if (!isPy && ch === '/' && line[i + 1] === '*') {
        const endIdx = line.indexOf('*/', i + 2);
        if (endIdx === -1) {
          push(tokens, 'comment', line.slice(i));
          inBlockComment = true;
          break;
        }
        push(tokens, 'comment', line.slice(i, endIdx + 2));
        i = endIdx + 2;
        continue;
      }

      // Python triple quotes
      if (isPy && (line.startsWith('"""', i) || line.startsWith("'''", i))) {
        const quote = line.startsWith('"""', i) ? '"""' : "'''";
        const endIdx = line.indexOf(quote, i + 3);
        if (endIdx === -1) {
          push(tokens, 'string', line.slice(i));
          pyTripleQuote = quote;
          break;
        }
        push(tokens, 'string', line.slice(i, endIdx + 3));
        i = endIdx + 3;
        continue;
      }

      // Strings
      if (ch === "'" || ch === '"' || (!isPy && ch === '`')) {
        let j = i + 1;
        while (j < len) {
          if (line[j] === '\\' && j + 1 < len) {
            j += 2;
            continue;
          }
          if (line[j] === ch) {
            j++;
            break;
          }
          j++;
        }
        if (ch === '`' && (j >= len && line[len - 1] !== '`')) {
          inTemplate = true;
        }
        push(tokens, 'string', line.slice(i, j));
        i = j;
        continue;
      }

      // Python string prefixes f"...", r"...", b"..."
      if (isPy && /[frbuFRBU]/.test(ch) && (line[i + 1] === '"' || line[i + 1] === "'")) {
        const quote = line[i + 1];
        if (line.startsWith(quote.repeat(3), i + 1)) {
          const triple = quote.repeat(3) as "'''" | '"""';
          const endIdx = line.indexOf(triple, i + 4);
          if (endIdx === -1) {
            push(tokens, 'string', line.slice(i));
            pyTripleQuote = triple;
            break;
          }
          push(tokens, 'string', line.slice(i, endIdx + 3));
          i = endIdx + 3;
          continue;
        }
        let j = i + 2;
        while (j < len) {
          if (line[j] === '\\' && j + 1 < len) {
            j += 2;
            continue;
          }
          if (line[j] === quote) {
            j++;
            break;
          }
          j++;
        }
        push(tokens, 'string', line.slice(i, j));
        i = j;
        continue;
      }

      // Decorators
      if (ch === '@' && /[A-Za-z_]/.test(line[i + 1] || '')) {
        let j = i + 1;
        while (j < len && /[\w.]/.test(line[j])) j++;
        push(tokens, 'decorator', line.slice(i, j));
        i = j;
        continue;
      }

      // JSX opening/closing tags (only for JS/TS/JSX/TSX)
      if (!isPy && ch === '<') {
        const tagMatch = line.slice(i).match(/^<\/?([A-Za-z][A-Za-z0-9_.-]*)/);
        if (tagMatch) {
          const prevChar = i > 0 ? line[i - 1] : '';
          const looksLikeTag =
            line[i + 1] === '/' ||
            prevChar === '' ||
            /[\s(=,?:;{[!&|>]/.test(prevChar);
          if (looksLikeTag) {
            push(tokens, 'punct', line.slice(i, line[i + 1] === '/' ? i + 2 : i + 1));
            const nameStart = line[i + 1] === '/' ? i + 2 : i + 1;
            const name = tagMatch[1];
            push(tokens, /^[A-Z]/.test(name) ? 'type' : 'tag', name);
            i = nameStart + name.length;
            continue;
          }
        }
      }

      // Numbers
      if (/[0-9]/.test(ch)) {
        let j = i + 1;
        while (j < len && /[0-9a-fA-FxXoObB._]/.test(line[j])) j++;
        push(tokens, 'number', line.slice(i, j));
        i = j;
        continue;
      }

      // Identifiers / keywords / functions / types
      if (/[A-Za-z_$]/.test(ch)) {
        let j = i + 1;
        while (j < len && /[\w$]/.test(line[j])) j++;
        const word = line.slice(i, j);
        const nextNonSpace = (() => {
          let k = j;
          while (k < len && line[k] === ' ') k++;
          return line[k] || '';
        })();

        if (keywords.has(word)) {
          push(tokens, 'keyword', word);
        } else if (literals.has(word)) {
          push(tokens, 'literal', word);
        } else if (nextNonSpace === '(') {
          push(tokens, /^[A-Z]/.test(word) ? 'type' : 'func', word);
        } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
          push(tokens, 'type', word);
        } else {
          push(tokens, 'plain', word);
        }
        i = j;
        continue;
      }

      // Punctuation / operators
      push(tokens, 'punct', ch);
      i++;
    }

    result.push(tokens);
  }

  return result;
}

function stripStringsAndComments(line: string, isPy: boolean): string {
  if (isPy) {
    return line
      .replace(/(["'])(?:\\.|(?!\1).)*\1/g, '')
      .replace(/#.*$/, '');
  }
  return line
    .replace(/\/\*.*?\*\//g, '')
    .replace(/\/\/.*$/, '')
    .replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '');
}

function detectFoldRegions(lines: string[], lang: LanguageType): FoldRegion[] {
  const regions: FoldRegion[] = [];
  const usedStarts = new Set<number>();

  if (lang === 'py') {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\s*)(async\s+)?(def|class)\s+[A-Za-z_][\w]*/);
      if (!m) continue;
      const baseIndent = m[1].replace(/\t/g, '    ').length;
      const kind: 'function' | 'class' = m[3] === 'class' ? 'class' : 'function';

      // Wait until header line ending with ':' (handles multi-line signatures)
      let headerEnd = i;
      for (let h = i; h < Math.min(lines.length, i + 10); h++) {
        if (stripStringsAndComments(lines[h], true).trimEnd().endsWith(':')) {
          headerEnd = h;
          break;
        }
      }

      let lastContentLine = headerEnd;
      for (let j = headerEnd + 1; j < lines.length; j++) {
        const trimmed = lines[j].trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const indent = lines[j].match(/^\s*/)?.[0].replace(/\t/g, '    ').length ?? 0;
        if (indent <= baseIndent) break;
        lastContentLine = j;
      }

      if (lastContentLine > i) {
        regions.push({ startLine: i, endLine: lastContentLine, kind });
        usedStarts.add(i);
      }
    }
    return regions.sort((a, b) => a.startLine - b.startLine);
  }

  // JS / TS / JSX / TSX
  const reserved = new Set([
    'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'catch', 'try', 'finally', 'return', 'new',
  ]);
  const headerPatterns: Array<{ re: RegExp; kind: 'function' | 'class' }> = [
    { re: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b/, kind: 'function' },
    { re: /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\b/, kind: 'class' },
    { re: /^\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>\s*\{/, kind: 'function' },
    { re: /^\s*(?:public|private|protected|static|async|override|\s)*([A-Za-z_$][\w$]*)\s*(?:<[^>]+>)?\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/, kind: 'function' },
  ];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    let matchedKind: 'function' | 'class' | null = null;

    for (const p of headerPatterns) {
      const m = raw.match(p.re);
      if (!m) continue;
      if (p.kind === 'function' && m[1] && reserved.has(m[1])) continue;
      matchedKind = p.kind;
      break;
    }
    if (!matchedKind || usedStarts.has(i)) continue;

    // Find opening '{' and matching closing '}'
    let balance = 0;
    let started = false;
    let endLine = -1;
    for (let j = i; j < lines.length; j++) {
      const cleaned = stripStringsAndComments(lines[j], false);
      for (const ch of cleaned) {
        if (ch === '{') {
          balance++;
          started = true;
        } else if (ch === '}') {
          if (started) {
            balance--;
            if (balance === 0) {
              endLine = j;
              break;
            }
          }
        }
      }
      if (endLine !== -1) break;
    }

    if (endLine > i) {
      regions.push({ startLine: i, endLine, kind: matchedKind });
      usedStarts.add(i);
    }
  }

  return regions.sort((a, b) => a.startLine - b.startLine);
}

export function CodePreview({ code, language, fileKey, highlightRange = null, onClearHighlight }: CodePreviewProps) {
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [copied, setCopied] = useState(false);
  const firstHighlightRowRef = useRef<HTMLDivElement | null>(null);

  // Reset folds when switching files
  useEffect(() => {
    setCollapsed(new Set());
    setCopied(false);
  }, [fileKey]);

  const lines = useMemo(() => code.split(/\r?\n/), [code]);
  const tokenized = useMemo(() => tokenizeLines(lines, language), [lines, language]);
  const foldRegions = useMemo(() => detectFoldRegions(lines, language), [lines, language]);

  const regionByStart = useMemo(() => {
    const map = new Map<number, FoldRegion>();
    for (const r of foldRegions) map.set(r.startLine, r);
    return map;
  }, [foldRegions]);

  const normalizedHighlight = useMemo(() => {
    if (!highlightRange || highlightRange.startLine <= 0) return null;
    const start = Math.max(1, highlightRange.startLine);
    const end = Math.max(start, highlightRange.endLine || start);
    const tone: CodeHighlightTone = highlightRange.tone || 'warning';
    const outOfRange = start > lines.length;
    return {
      start,
      end,
      clampedStart: Math.min(start, lines.length),
      clampedEnd: Math.min(end, lines.length),
      tone,
      label: highlightRange.label,
      nonce: highlightRange.nonce,
      outOfRange,
    };
  }, [highlightRange, lines.length]);

  const scrollToHighlight = useCallback(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        firstHighlightRowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
  }, []);

  // Automatically unfold any region enclosing the highlighted range and scroll it into view
  useEffect(() => {
    if (!normalizedHighlight || normalizedHighlight.outOfRange) return;
    const sIdx = normalizedHighlight.clampedStart - 1;
    const eIdx = normalizedHighlight.clampedEnd - 1;
    setCollapsed((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const r of foldRegions) {
        if (next.has(r.startLine) && r.startLine < sIdx && r.endLine >= sIdx) {
          next.delete(r.startLine);
          changed = true;
        }
        if (next.has(r.startLine) && r.startLine >= sIdx && r.startLine <= eIdx) {
          next.delete(r.startLine);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    scrollToHighlight();
  }, [normalizedHighlight?.nonce, normalizedHighlight?.clampedStart, normalizedHighlight?.clampedEnd, normalizedHighlight?.outOfRange, foldRegions, fileKey, code, scrollToHighlight]);

  // Compute hidden lines caused by collapsed regions (outermost wins cleanly)
  const visibleRows = useMemo(() => {
    const rows: Array<{ lineIdx: number; foldedCount?: number; region?: FoldRegion }> = [];
    let i = 0;
    while (i < lines.length) {
      const region = regionByStart.get(i);
      if (region && collapsed.has(i)) {
        rows.push({ lineIdx: i, foldedCount: region.endLine - region.startLine, region });
        i = region.endLine + 1;
      } else {
        rows.push({ lineIdx: i, region });
        i++;
      }
    }
    return rows;
  }, [lines.length, regionByStart, collapsed]);

  const toggleFold = (startLine: number) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(startLine)) next.delete(startLine);
      else next.add(startLine);
      return next;
    });
  };

  const handleFoldAll = () => {
    setCollapsed(new Set(foldRegions.map((r) => r.startLine)));
  };

  const handleExpandAll = () => {
    setCollapsed(new Set());
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const gutterWidthCh = Math.max(2, String(lines.length).length);

  return (
    <div className="flex flex-col overflow-hidden rounded-md border border-slate-200 bg-white">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
        <div className="flex items-center gap-2 font-mono">
          <span className="font-medium text-slate-700">{LANGUAGE_LABELS[language]}</span>
          <span className="text-slate-300">·</span>
          <span className="tabular-nums">{lines.length} 行</span>
          {foldRegions.length > 0 && (
            <>
              <span className="text-slate-300">·</span>
              <span className="tabular-nums">{foldRegions.length} 个可折叠块</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1">
          {foldRegions.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleFoldAll}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
                title="折叠所有函数/类"
              >
                <ChevronsDownUp className="h-3 w-3" />
                <span>折叠</span>
              </button>
              <button
                type="button"
                onClick={handleExpandAll}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
                title="展开所有函数/类"
              >
                <ChevronsUpDown className="h-3 w-3" />
                <span>展开</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
            title="复制代码"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        </div>
      </div>

      {/* Highlight Location Banner */}
      {normalizedHighlight && (() => {
        const hs = HIGHLIGHT_STYLES[normalizedHighlight.tone];
        const rangeText =
          normalizedHighlight.start === normalizedHighlight.end
            ? `第 ${normalizedHighlight.start} 行`
            : `第 ${normalizedHighlight.start}–${normalizedHighlight.end} 行`;
        return (
          <div className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px] ${hs.banner}`}>
            <div className="flex items-center gap-1.5 min-w-0">
              <span className={`h-2 w-2 shrink-0 rounded-full ${hs.dot}`} />
              <span className="font-semibold shrink-0 tabular-nums">已定位 {rangeText}</span>
              {normalizedHighlight.label && (
                <span className="truncate opacity-90">· {normalizedHighlight.label}</span>
              )}
              {normalizedHighlight.outOfRange && (
                <span className="shrink-0 opacity-80">（超出当前预览范围，共 {lines.length} 行）</span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {!normalizedHighlight.outOfRange && (
                <button
                  type="button"
                  onClick={scrollToHighlight}
                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium hover:bg-black/5"
                >
                  <Crosshair className="h-3 w-3" />
                  <span>定位</span>
                </button>
              )}
              {onClearHighlight && (
                <button
                  type="button"
                  onClick={onClearHighlight}
                  className="inline-flex items-center rounded p-0.5 hover:bg-black/5"
                  title="清除高亮"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Code Viewport */}
      <div className="overflow-x-auto bg-white py-2 font-mono text-[11.5px] leading-5">
        <div className="min-w-max">
          {visibleRows.map(({ lineIdx, foldedCount, region }) => {
            const isFolded = Boolean(foldedCount);
            const tokens = tokenized[lineIdx] || [];
            const lineNo = lineIdx + 1;
            const isHighlighted =
              Boolean(normalizedHighlight) &&
              !normalizedHighlight!.outOfRange &&
              lineNo >= normalizedHighlight!.clampedStart &&
              lineNo <= normalizedHighlight!.clampedEnd;
            const isFirstHighlighted =
              isHighlighted && lineNo === normalizedHighlight!.clampedStart;
            const hlStyle =
              isHighlighted && normalizedHighlight
                ? HIGHLIGHT_STYLES[normalizedHighlight.tone]
                : null;
            return (
              <div
                key={lineIdx}
                ref={isFirstHighlighted ? firstHighlightRowRef : undefined}
                className={`group flex items-baseline pr-4 scroll-my-16 ${
                  hlStyle
                    ? hlStyle.row
                    : isFolded
                    ? 'bg-blue-50/40'
                    : 'border-l-[3px] border-transparent hover:bg-slate-50/80'
                }`}
              >
                {/* Gutter: Line Number + Fold Toggle */}
                <div
                  className={`sticky left-0 z-10 flex shrink-0 select-none items-center border-r pr-1.5 pl-1.5 ${
                    hlStyle
                      ? hlStyle.gutter
                      : 'border-slate-100 bg-slate-50/95 text-slate-400'
                  }`}
                >
                  <span
                    className="text-right tabular-nums"
                    style={{ width: `${gutterWidthCh}ch` }}
                  >
                    {lineNo}
                  </span>
                  <span className="ml-1 flex w-4 items-center justify-center">
                    {region ? (
                      <button
                        type="button"
                        onClick={() => toggleFold(region.startLine)}
                        aria-label={isFolded ? `展开第 ${lineNo} 行代码块` : `折叠第 ${lineNo} 行代码块`}
                        title={
                          isFolded
                            ? `展开 (${region.startLine + 1}–${region.endLine + 1} 行)`
                            : `折叠 (${region.startLine + 1}–${region.endLine + 1} 行)`
                        }
                        className={`rounded p-0.5 transition-colors ${
                          isFolded
                            ? 'text-blue-600 hover:bg-blue-100'
                            : 'text-slate-400 opacity-70 hover:bg-slate-200 hover:text-slate-700 hover:opacity-100'
                        }`}
                      >
                        {isFolded ? (
                          <ChevronRight className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    ) : null}
                  </span>
                </div>

                {/* Highlighted Line Content */}
                <div className="whitespace-pre pl-3">
                  {tokens.length === 0 ? (
                    <span>&nbsp;</span>
                  ) : (
                    tokens.map((tok, tIdx) => (
                      <span key={tIdx} className={TOKEN_CLASSES[tok.kind]}>
                        {tok.text}
                      </span>
                    ))
                  )}
                  {isFolded && region && (
                    <button
                      type="button"
                      onClick={() => toggleFold(region.startLine)}
                      className="ml-2 inline-flex items-center rounded border border-blue-200 bg-blue-50 px-1.5 py-0 text-[10px] font-medium leading-4 text-blue-700 transition-colors hover:bg-blue-100"
                    >
                      ⋯ 已折叠 {foldedCount} 行
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
