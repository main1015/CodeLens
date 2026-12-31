export const AGENT_FILENAME = 'codelens-agent.mjs';

export function buildAgentScript(): string {
  return `#!/usr/bin/env node
/**
 * CodeLens Local Analysis Agent (Zero-Dependency Standalone Node.js Script)
 * Supports: JS / TS / JSX / TSX / MJS / CJS and Python (.py)
 *
 * Usage:
 *   node codelens-agent.mjs --dir ./my-project --port 4789
 *   node codelens-agent.mjs --dir ./my-project --port 4789 --token my-secret
 *   node codelens-agent.mjs --dir ./my-project --export report.json
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { URL } from 'node:url';

const args = parseArgs(process.argv.slice(2));
const TARGET_DIR = path.resolve(args.dir || process.cwd());
const PORT = Number(args.port || 4789);
const HOST = args.host || '127.0.0.1';
const TOKEN = args.token || '';
const EXPORT_PATH = args.export || '';
const ALLOW_READ = args['no-read'] ? false : true;

const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.vite',
  '__pycache__', '.venv', 'venv', '.mypy_cache', '.pytest_cache',
  'coverage', '.turbo', '.cache',
]);

const EXT_LANG = {
  '.ts': 'ts', '.tsx': 'tsx', '.js': 'js', '.jsx': 'jsx',
  '.mjs': 'js', '.cjs': 'js', '.py': 'py',
};
const RESOLVE_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py'];

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    }
  }
  return out;
}

function toPosix(p) { return p.split(path.sep).join('/'); }

function nowTime() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return \`\${pad(d.getHours())}:\${pad(d.getMinutes())}:\${pad(d.getSeconds())}\`;
}

function log(level, message) {
  console.log(\`[\${nowTime()}] [\${level}] \${message}\`);
}

function formatBytes(bytes) {
  if (bytes < 1024) return \`\${bytes} B\`;
  if (bytes < 1024 * 1024) return \`\${(bytes / 1024).toFixed(1)} KB\`;
  return \`\${(bytes / (1024 * 1024)).toFixed(2)} MB\`;
}

function formatDelta(n, unit = '') {
  if (!n) return \`0\${unit}\`;
  return \`\${n > 0 ? '+' : ''}\${n}\${unit}\`;
}

function formatLangBreakdown(counts) {
  return Object.entries(counts)
    .filter(([, count]) => count > 0)
    .map(([lang, count]) => \`\${lang}: \${count}\`)
    .join(', ') || '无匹配文件';
}

let lastScanMs = 0;

function walkFiles(dir, list = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return list; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) walkFiles(full, list);
    } else if (entry.isFile()) {
      if (EXT_LANG[path.extname(entry.name).toLowerCase()]) list.push(full);
    }
  }
  return list;
}

function countLines(content, lang) {
  const lines = content.split(/\\r?\\n/);
  let codeLines = 0, commentLines = 0, inBlock = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (lang === 'py') { if (line.startsWith('#')) commentLines++; else codeLines++; }
    else {
      if (inBlock) { commentLines++; if (line.includes('*/')) inBlock = false; }
      else if (line.startsWith('//')) commentLines++;
      else if (line.startsWith('/*')) { commentLines++; if (!line.includes('*/')) inBlock = true; }
      else codeLines++;
    }
  }
  return { totalLines: lines.length, codeLines, commentLines };
}

function calcComplexity(text, lang) {
  let c = 1;
  if (lang === 'py') {
    const m = text.match(/\\b(if|elif|for|while|except|with|and|or)\\b/g);
    c += m ? m.length : 0;
  } else {
    const s = text.replace(/\\/\\*[\\s\\S]*?\\*\\//g, '').replace(/\\/\\/.*$/gm, '').replace(/(['"\`])(?:\\\\.|(?!\\1).)*\\1/g, '');
    const m = s.match(/\\b(if|else\\s+if|for|while|case|catch)\\b|&&|\\|\\||\\?\\?|\\?(?![.:])/g);
    c += m ? m.length : 0;
  }
  return Math.max(1, c);
}

function calcMaxNesting(text, lang) {
  let maxDepth = 0;
  if (lang === 'py') {
    for (const raw of text.split(/\\r?\\n/)) {
      if (!raw.trim() || raw.trim().startsWith('#')) continue;
      const d = Math.floor(raw.match(/^\\s*/)[0].replace(/\\t/g, '    ').length / 4);
      if (d > maxDepth) maxDepth = d;
    }
  } else {
    let depth = 0;
    for (const ch of text) {
      if (ch === '{') { depth++; if (depth > maxDepth) maxDepth = depth; }
      else if (ch === '}') depth = Math.max(0, depth - 1);
    }
  }
  return Math.min(maxDepth, 12);
}

function analyzeJsTs(fileId, content, lang) {
  const lines = content.split(/\\r?\\n/);
  const functions = [];
  const exportsList = new Set();
  const internalImports = [];
  const externalImports = new Set();
  const reserved = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'constructor', 'function']);
  const patterns = [
    { re: /^\\s*(export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s+([A-Za-z_$][\\w$]*)\\s*\\(([^)]*)\\)/, kind: 'function' },
    { re: /^\\s*(export\\s+)?(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*(?::[^=]+)?=\\s*(?:async\\s+)?\\(([^)]*)\\)\\s*(?::[^=]+)?=>/, kind: 'arrow' },
    { re: /^\\s*(?:public|private|protected|static|async|\\s)*([A-Za-z_$][\\w$]*)\\s*\\(([^)]*)\\)\\s*(?::\\s*[^{]+)?\\{\\s*$/, kind: 'method' },
  ];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const p of patterns) {
      const m = line.match(p.re);
      if (!m) continue;
      const isExported = Boolean(m[1]);
      const name = p.kind === 'method' ? m[1] : m[2];
      const rawParams = (p.kind === 'method' ? m[2] : m[3] || '').trim();
      if (!name || reserved.has(name)) continue;
      if (functions.some((f) => f.name === name && Math.abs(f.startLine - (i + 1)) <= 1)) continue;
      const paramsCount = rawParams ? rawParams.split(',').filter(Boolean).length : 0;
      let endLine = Math.min(lines.length, i + 12), balance = 0, started = false;
      for (let j = i; j < Math.min(lines.length, i + 260); j++) {
        for (const ch of lines[j]) { if (ch === '{') { balance++; started = true; } else if (ch === '}') balance--; }
        if (started && balance <= 0) { endLine = j + 1; break; }
      }
      const body = lines.slice(i, endLine).join('\\n');
      const isComponent = /^[A-Z]/.test(name) && (lang === 'tsx' || lang === 'jsx' || /<[A-Za-z]/.test(body));
      functions.push({
        id: \`\${fileId}::\${name}\`, name, fileId, kind: isComponent ? 'component' : p.kind,
        startLine: i + 1, endLine, paramsCount, complexity: calcComplexity(body, lang),
        nestingDepth: calcMaxNesting(body, lang), calls: [], exported: isExported,
      });
      if (isExported) exportsList.add(name);
      break;
    }
    const expMatch = line.match(/^\\s*export\\s+(?:class|const|let|type|interface)\\s+([A-Za-z_$][\\w$]*)/);
    if (expMatch) exportsList.add(expMatch[1]);
  }

  const importRe = /import\\s+(?:([\\s\\S]*?)\\s+from\\s+)?['"]([^'"]+)['"]/g;
  let im;
  while ((im = importRe.exec(content)) !== null) {
    const spec = im[2], clause = (im[1] || '').trim(), symbols = [];
    const named = clause.match(/\\{([^}]+)\\}/);
    if (named) named[1].split(',').forEach((s) => { const c = s.trim().split(/\\s+as\\s+/)[0].trim(); if (c) symbols.push(c); });
    else if (clause) symbols.push(clause.replace(/\\*\\s+as\\s+/, '').trim());
    if (spec.startsWith('.') || spec.startsWith('/')) internalImports.push({ spec, kind: 'esm', symbols });
    else externalImports.add(spec);
  }
  const reqRe = /require\\(['"]([^'"]+)['"]\\)/g;
  let rm;
  while ((rm = reqRe.exec(content)) !== null) {
    if (rm[1].startsWith('.') || rm[1].startsWith('/')) internalImports.push({ spec: rm[1], kind: 'cjs', symbols: [] });
    else externalImports.add(rm[1]);
  }
  return { functions, exports: Array.from(exportsList), internalImports, externalImports: Array.from(externalImports) };
}

function analyzePython(fileId, content) {
  const lines = content.split(/\\r?\\n/);
  const functions = [];
  const exportsList = new Set();
  const internalImports = [];
  const externalImports = new Set();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const defMatch = line.match(/^(\\s*)(async\\s+)?def\\s+([A-Za-z_][\\w]*)\\s*\\(([^)]*)\\)/);
    if (defMatch) {
      const indent = defMatch[1].length, isAsync = Boolean(defMatch[2]), name = defMatch[3];
      const rawParams = defMatch[4].trim();
      const paramsCount = rawParams ? rawParams.split(',').map((s) => s.trim()).filter((s) => s && s !== 'self' && s !== 'cls').length : 0;
      let endLine = lines.length;
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j];
        if (!l.trim() || l.trim().startsWith('#')) continue;
        if (l.match(/^\\s*/)[0].length <= indent) { endLine = j; break; }
      }
      const body = lines.slice(i, endLine).join('\\n');
      functions.push({
        id: \`\${fileId}::\${name}\`, name, fileId, kind: isAsync ? 'python_async_def' : 'python_def',
        startLine: i + 1, endLine, paramsCount, complexity: calcComplexity(body, 'py'),
        nestingDepth: calcMaxNesting(body, 'py'), calls: [], exported: indent === 0 && !name.startsWith('_'),
      });
      if (indent === 0 && !name.startsWith('_')) exportsList.add(name);
    }
    const fromMatch = line.match(/^\\s*from\\s+([\\w.]+)\\s+import\\s+([^#]+)/);
    if (fromMatch) {
      const symbols = fromMatch[2].split(',').map((s) => s.trim().split(/\\s+as\\s+/)[0].trim()).filter(Boolean);
      internalImports.push({ spec: fromMatch[1], kind: 'python', symbols });
      externalImports.add(fromMatch[1].split('.')[0]);
      continue;
    }
    const impMatch = line.match(/^\\s*import\\s+([\\w.,\\s]+)/);
    if (impMatch) {
      impMatch[1].split(',').forEach((part) => {
        const mod = part.trim().split(/\\s+as\\s+/)[0].trim();
        if (mod) { internalImports.push({ spec: mod, kind: 'python', symbols: [] }); externalImports.add(mod.split('.')[0]); }
      });
    }
  }
  return { functions, exports: Array.from(exportsList), internalImports, externalImports: Array.from(externalImports) };
}

function resolveImportPath(sourceFileId, spec, kind, allIds) {
  if (kind === 'python') {
    const asPath = spec.startsWith('.')
      ? (() => {
          const dots = spec.match(/^\\.+/)[0].length;
          const rest = spec.slice(dots).replace(/\\./g, '/');
          let baseDir = path.posix.dirname(sourceFileId);
          for (let i = 1; i < dots; i++) baseDir = path.posix.dirname(baseDir);
          return path.posix.normalize(path.posix.join(baseDir, rest));
        })()
      : spec.replace(/\\./g, '/');
    if (allIds.has(asPath + '.py')) return asPath + '.py';
    if (allIds.has(asPath + '/__init__.py')) return asPath + '/__init__.py';
    return null;
  }
  const raw = path.posix.normalize(path.posix.join(path.posix.dirname(sourceFileId), spec));
  if (allIds.has(raw)) return raw;
  for (const ext of RESOLVE_EXTS) if (allIds.has(raw + ext)) return raw + ext;
  for (const ext of RESOLVE_EXTS) if (allIds.has(raw + '/index' + ext)) return raw + '/index' + ext;
  return null;
}

function detectCircular(files, edges) {
  const adj = new Map(); files.forEach((f) => adj.set(f.id, []));
  edges.forEach((e) => { if (adj.has(e.source) && adj.has(e.target) && e.source !== e.target) adj.get(e.source).push(e.target); });
  let idx = 0; const indices = new Map(), low = new Map(), stack = [], onStack = new Set(), groups = [];
  function sc(v) {
    indices.set(v, idx); low.set(v, idx); idx++; stack.push(v); onStack.add(v);
    for (const w of adj.get(v) || []) {
      if (!indices.has(w)) { sc(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), indices.get(w)));
    }
    if (low.get(v) === indices.get(v)) {
      const scc = []; let w;
      do { w = stack.pop(); onStack.delete(w); scc.push(w); } while (w !== v);
      if (scc.length > 1) groups.push({ id: \`cycle-\${groups.length + 1}\`, cycle: scc.reverse() });
    }
  }
  for (const f of files) if (!indices.has(f.id)) sc(f.id);
  const circularIds = new Set();
  for (const g of groups) {
    const s = new Set(g.cycle);
    edges.forEach((e) => { if (s.has(e.source) && s.has(e.target)) circularIds.add(e.id); });
  }
  return { groups, circularIds };
}

function scanSourceIssues(fileId, content, lang) {
  const lines = content.split(/\\r?\\n/);
  const findings = [];
  const push = (category, severity, line, rule, message, snippet, suggestion) => {
    if (findings.length >= 25) return;
    findings.push({
      id: \`\${fileId}:\${line}:\${rule}:\${findings.length}\`,
      category, severity, fileId, line, rule, message,
      snippet: String(snippet || '').trim().slice(0, 140),
      suggestion,
    });
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (/AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}/.test(raw)) {
      push('secret', 'critical', i + 1, 'hardcoded-token', '疑似硬编码密钥或私钥凭证', raw, '立即吊销并迁移至环境变量或密钥管理服务。');
      continue;
    }
    if (/(?:password|passwd|secret|api_?key|access_?token|private_?key)\\s*[:=]\\s*['"\`][^'"\`\\s]{6,}['"\`]/i.test(raw) && !/process\\.env|os\\.environ|getenv|example|placeholder|your[_-]/i.test(raw)) {
      push('secret', 'critical', i + 1, 'hardcoded-secret', '疑似硬编码密码 / Token / API Key', raw, '改用环境变量（.env）并在运行时注入。');
      continue;
    }
    const urlMatch = raw.match(/https?:\\/\\/(?!(?:localhost|127\\.0\\.0\\.1|example\\.com|w3\\.org))[^\\s'"\`)]+/i);
    if (urlMatch && !trimmed.startsWith('//') && !trimmed.startsWith('#') && !trimmed.startsWith('*')) {
      push('hardcode', 'medium', i + 1, 'hardcoded-url', \`硬编码外部地址：\${urlMatch[0].slice(0, 48)}\`, raw, '抽离到统一配置文件或环境变量中，便于多环境切换。');
    } else if (/\\b(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d{2,5})?\\b/.test(raw) && !/127\\.0\\.0\\.1|0\\.0\\.0\\.0/.test(raw) && !trimmed.startsWith('//') && !trimmed.startsWith('#')) {
      push('hardcode', 'high', i + 1, 'hardcoded-ip', '硬编码 IP 地址（或端口）', raw, '移入配置文件或服务发现环境变量。');
    } else if (!trimmed.startsWith('//') && !trimmed.startsWith('#') && /['"\`]\\s*(?:SELECT|INSERT|UPDATE|DELETE)\\s+.+(?:FROM|INTO|SET)\\s+/i.test(raw)) {
      push('hardcode', 'medium', i + 1, 'raw-sql', '代码中内联拼接原始 SQL', raw, '使用参数化查询 / ORM，避免硬编码与 SQL 注入风险。');
    }
    if (!trimmed.startsWith('//') && !trimmed.startsWith('#') && !trimmed.startsWith('import ') && !trimmed.startsWith('export ') && !/^(?:const|let|var|[A-Z_]{3,})/.test(trimmed)) {
      const magic = raw.match(/(?:===|!==|==|!=|>=|<=|>|<|\\*)\\s*(\\d+(?:\\.\\d+)?)\\b/);
      if (magic) {
        const val = Number(magic[1]);
        if (![0, 1, 2, 10, 100, 1000].includes(val) && (val >= 3 || !Number.isInteger(val))) {
          push('hardcode', 'low', i + 1, 'magic-number', \`疑似魔法数字 \${magic[1]}\`, raw, '提取为具名常量（如 TAX_RATE、MAX_RETRY）。');
        }
      }
    }
    const todoMatch = raw.match(/\\b(TODO|FIXME|HACK|XXX)\\b[:\\s-]*(.*)/);
    if (todoMatch) {
      const sev = (todoMatch[1] === 'FIXME' || todoMatch[1] === 'HACK') ? 'medium' : 'low';
      push('todo', sev, i + 1, todoMatch[1].toLowerCase(), \`\${todoMatch[1]}：\${todoMatch[2].trim().slice(0, 60) || '待处理技术债'}\`, raw, '评估是否需创建 Issue 跟进或在重构时一并清理。');
    }
    if (lang === 'py') {
      if (/^\\s*except\\b.*:\\s*pass\\b/.test(raw) || (/^\\s*except\\b.*:\\s*$/.test(raw) && /^\\s*pass\\s*$/.test(lines[i + 1] || ''))) {
        push('swallowed_error', 'high', i + 1, 'silent-except', '异常被 except ... pass 静默吞噬', raw, '至少记录错误日志或仅捕获特定异常并上抛。');
      }
      if (/^\\s*print\\s*\\(/.test(raw)) {
        push('debug', 'low', i + 1, 'print-leftover', '残留 print 调试输出', raw, '替换为结构化 logger（如 logging.info）。');
      }
      if (/#\\s*type:\\s*ignore/.test(raw)) {
        push('type_escape', 'low', i + 1, 'type-ignore', '使用 # type: ignore 跳过类型检查', raw, '补全准确的类型注解。');
      }
    } else {
      if (/catch\\s*(?:\\([^)]*\\))?\\s*\\{\\s*\\}/.test(raw) || (/catch\\s*(?:\\([^)]*\\))?\\s*\\{\\s*$/.test(raw) && /^\\s*\\}\\s*$/.test(lines[i + 1] || ''))) {
        push('swallowed_error', 'high', i + 1, 'empty-catch', '空 catch 块静默吞噬异常', raw, '记录异常信息或向调用方返回明确错误状态。');
      }
      if (/\\bconsole\\.(?:log|debug)\\s*\\(/.test(raw) && !trimmed.startsWith('//')) {
        push('debug', 'low', i + 1, 'console-log', '残留 console.log / debug 输出', raw, '移除或改用统一日志工具。');
      }
      if ((/:\\s*any\\b|\\bas\\s+any\\b/.test(raw) || /@ts-ignore|@ts-nocheck/.test(raw)) && !trimmed.startsWith('//')) {
        push('type_escape', 'medium', i + 1, 'ts-any', '使用 any / @ts-ignore 绕过类型检查', raw, '替换为具体接口类型或 unknown + 类型守卫。');
      }
    }
  }
  return findings;
}

function normalizeCodeLine(line, lang) {
  let s = line.trim();
  if (!s) return '';
  if (lang === 'py' && s.startsWith('#')) return '';
  if (lang !== 'py' && (s.startsWith('//') || s.startsWith('/*') || s.startsWith('*'))) return '';
  if (/^(?:import|from|export\\s+\\{)\\b/.test(s)) return '';
  s = s.replace(/(['"\`])(?:\\\\.|(?!\\1).)*\\1/g, '$STR').replace(/\\b\\d+(?:\\.\\d+)?\\b/g, '$NUM').replace(/\\s+/g, ' ');
  return s.length >= 6 ? s : '';
}

function detectDuplicates(analyzedItems) {
  const blocks = [];
  const WIN = 6;
  for (const item of analyzedItems) {
    const rawLines = item.content.split(/\\r?\\n/);
    if (rawLines.length > 2500) continue;
    const normPairs = [];
    for (let i = 0; i < rawLines.length; i++) {
      const norm = normalizeCodeLine(rawLines[i], item.node.language);
      if (norm) normPairs.push({ lineNo: i + 1, norm, raw: rawLines[i] });
    }
    if (normPairs.length < WIN) continue;
    for (let i = 0; i <= normPairs.length - WIN; i += 3) {
      const slice = normPairs.slice(i, i + Math.min(8, normPairs.length - i));
      const normLines = slice.map((x) => x.norm);
      const shingles = new Set();
      for (let k = 0; k < normLines.length - 1; k++) {
        shingles.add(\`\${normLines[k]}|\${normLines[k + 1]}\`);
      }
      if (shingles.size < 4) continue;
      blocks.push({
        fileId: item.node.id, name: item.node.name,
        startLine: slice[0].lineNo, endLine: slice[slice.length - 1].lineNo,
        normLines, rawLines: slice.map((x) => x.raw), shingles,
      });
      if (blocks.length >= 1600) break;
    }
    if (blocks.length >= 1600) break;
  }

  // Build inverted index on shingles to keep matching fast even on large repos
  const inv = new Map();
  blocks.forEach((b, idx) => {
    for (const sh of b.shingles) {
      let arr = inv.get(sh);
      if (!arr) { arr = []; inv.set(sh, arr); }
      if (arr.length < 40) arr.push(idx);
    }
  });

  const groups = [];
  const usedPairs = new Set();
  for (let i = 0; i < blocks.length && groups.length < 40; i++) {
    const a = blocks[i];
    const counts = new Map();
    for (const sh of a.shingles) {
      const list = inv.get(sh);
      if (!list) continue;
      for (const j of list) {
        if (j <= i) continue;
        counts.set(j, (counts.get(j) || 0) + 1);
      }
    }
    for (const [j, inter] of counts.entries()) {
      const b = blocks[j];
      if (a.fileId === b.fileId && Math.abs(a.startLine - b.startLine) < 8) continue;
      const pairKey = \`\${a.fileId}|\${b.fileId}\`;
      if (usedPairs.has(pairKey)) continue;
      const union = a.shingles.size + b.shingles.size - inter;
      const sim = union > 0 ? inter / union : 0;
      if (sim >= 0.58) {
        usedPairs.add(pairKey);
        groups.push({
          id: \`dup-\${groups.length + 1}\`,
          similarity: Math.round(sim * 100),
          lineCount: Math.max(a.endLine - a.startLine + 1, b.endLine - b.startLine + 1),
          tokenCount: a.normLines.join(' ').split(/\\s+/).length,
          occurrences: [
            { fileId: a.fileId, name: a.name, startLine: a.startLine, endLine: a.endLine, lineCount: a.endLine - a.startLine + 1, preview: a.rawLines.join('\\n').slice(0, 600) },
            { fileId: b.fileId, name: b.name, startLine: b.startLine, endLine: b.endLine, lineCount: b.endLine - b.startLine + 1, preview: b.rawLines.join('\\n').slice(0, 600) },
          ],
        });
        if (groups.length >= 40) break;
      }
    }
  }
  return groups.sort((x, y) => y.similarity - x.similarity).slice(0, 30);
}

let cachedGitStats = null;
let cachedGitAt = 0;

function collectGitStats(allIds) {
  if (cachedGitStats && Date.now() - cachedGitAt < 60000) return cachedGitStats;
  try {
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: TARGET_DIR, timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').trim();
    const rawLog = execFileSync(
      'git',
      ['log', '-n', '200', '--since=90 days ago', '--name-only', '--pretty=format:__CL__%ct|%an'],
      { cwd: TARGET_DIR, timeout: 5000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }
    ).toString('utf8');

    const fileMap = new Map();
    const coMap = new Map();
    let curTime = 0, curAuthor = '', curFiles = [];

    const flushCommit = () => {
      const uniq = Array.from(new Set(curFiles)).filter((f) => allIds.has(f));
      for (const f of uniq) {
        let stat = fileMap.get(f);
        if (!stat) { stat = { fileId: f, commits: 0, authors: new Set(), lastCommitAt: 0 }; fileMap.set(f, stat); }
        stat.commits++;
        if (curAuthor) stat.authors.add(curAuthor);
        if (curTime > stat.lastCommitAt) stat.lastCommitAt = curTime;
      }
      if (uniq.length >= 2 && uniq.length <= 15) {
        for (let i = 0; i < uniq.length; i++) {
          for (let j = i + 1; j < uniq.length; j++) {
            const pair = uniq[i] < uniq[j] ? [uniq[i], uniq[j]] : [uniq[j], uniq[i]];
            const key = \`\${pair[0]}|||\${pair[1]}\`;
            coMap.set(key, (coMap.get(key) || 0) + 1);
          }
        }
      }
    };

    for (const rawLine of rawLog.split(/\\r?\\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('__CL__')) {
        flushCommit();
        const meta = line.slice(6).split('|');
        curTime = Number(meta[0] || 0) * 1000;
        curAuthor = meta[1] || '';
        curFiles = [];
      } else {
        curFiles.push(toPosix(line));
      }
    }
    flushCommit();

    const hotspots = Array.from(fileMap.values())
      .map((s) => ({ fileId: s.fileId, commits: s.commits, authors: Array.from(s.authors).slice(0, 5), lastCommitAt: s.lastCommitAt }))
      .sort((a, b) => b.commits - a.commits)
      .slice(0, 30);

    const coChanges = Array.from(coMap.entries())
      .filter(([, count]) => count >= 2)
      .map(([key, count]) => { const [fileA, fileB] = key.split('|||'); return { fileA, fileB, count }; })
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);

    cachedGitStats = { available: true, branch, rangeLabel: '近 90 天（最多 200 次提交）', hotspots, coChanges };
    cachedGitAt = Date.now();
    return cachedGitStats;
  } catch {
    cachedGitStats = { available: false, hotspots: [], coChanges: [] };
    cachedGitAt = Date.now();
    return cachedGitStats;
  }
}

function buildSnapshot(churnMap) {
  const scanStartedAt = Date.now();
  const analyzed = walkFiles(TARGET_DIR).map((fp) => {
    const rel = toPosix(path.relative(TARGET_DIR, fp));
    const lang = EXT_LANG[path.extname(fp).toLowerCase()];
    const stat = fs.statSync(fp);
    const content = fs.readFileSync(fp, 'utf8');
    const { totalLines, codeLines, commentLines } = countLines(content, lang);
    const parsed = lang === 'py' ? analyzePython(rel, content) : analyzeJsTs(rel, content, lang);
    const complexity = parsed.functions.length ? parsed.functions.reduce((s, f) => s + f.complexity, 0) : calcComplexity(content, lang);
    const maxFunctionComplexity = parsed.functions.reduce((m, f) => Math.max(m, f.complexity), 1);
    const nestingDepth = calcMaxNesting(content, lang);
    const maintainability = Math.max(10, Math.min(100, Math.round(100 - complexity * 1.15 - Math.log(Math.max(1, codeLines)) * 3.8 - nestingDepth * 2.2)));
    const fileFindings = scanSourceIssues(rel, content, lang);
    return {
      node: {
        id: rel, name: path.basename(rel), dir: path.posix.dirname(rel) === '.' ? '(root)' : path.posix.dirname(rel),
        language: lang, sizeBytes: stat.size, totalLines, codeLines, commentLines, complexity, maxFunctionComplexity,
        nestingDepth, maintainability, fanIn: 0, fanOut: 0, churnCount: churnMap.get(rel) || 0,
        functions: parsed.functions, exports: parsed.exports, externalImports: parsed.externalImports.slice(0, 12), lastModified: stat.mtimeMs,
      },
      rawImports: parsed.internalImports,
      content,
      fileFindings,
    };
  });
  const files = analyzed.map((a) => a.node);
  const allIds = new Set(files.map((f) => f.id));
  const gitStats = collectGitStats(allIds);
  if (gitStats.available) {
    const gMap = new Map(gitStats.hotspots.map((h) => [h.fileId, h]));
    for (const f of files) {
      const gh = gMap.get(f.id);
      if (gh) {
        f.gitCommits = gh.commits;
        f.lastAuthor = gh.authors[0];
        f.churnCount = Math.max(f.churnCount, gh.commits);
      }
    }
  }
  const sevRank = { critical: 0, high: 1, medium: 2, low: 3 };
  const healthFindings = analyzed
    .flatMap((a) => a.fileFindings)
    .sort((a, b) => sevRank[a.severity] - sevRank[b.severity])
    .slice(0, 400);
  const duplicateGroups = detectDuplicates(analyzed);

  const edges = [], edgeKeys = new Set();
  for (const item of analyzed) {
    for (const imp of item.rawImports) {
      const target = resolveImportPath(item.node.id, imp.spec, imp.kind, allIds);
      if (target && target !== item.node.id && !edgeKeys.has(\`\${item.node.id}->\${target}\`)) {
        edgeKeys.add(\`\${item.node.id}->\${target}\`);
        edges.push({ id: \`e-\${edges.length + 1}\`, source: item.node.id, target, kind: imp.kind, symbols: imp.symbols, isCircular: false });
      }
    }
  }
  const fanIn = new Map(), fanOut = new Map();
  files.forEach((f) => { fanIn.set(f.id, 0); fanOut.set(f.id, 0); });
  edges.forEach((e) => { fanOut.set(e.source, (fanOut.get(e.source) || 0) + 1); fanIn.set(e.target, (fanIn.get(e.target) || 0) + 1); });
  const { groups, circularIds } = detectCircular(files, edges);
  files.forEach((f) => { f.fanIn = fanIn.get(f.id) || 0; f.fanOut = fanOut.get(f.id) || 0; });
  edges.forEach((e) => { e.isCircular = circularIds.has(e.id); });
  const languageCounts = { ts: 0, tsx: 0, js: 0, jsx: 0, py: 0 }, languageBytes = { ts: 0, tsx: 0, js: 0, jsx: 0, py: 0 };
  let totalBytes = 0, totalLines = 0, totalCodeLines = 0, totalFunctions = 0, complexitySum = 0, maxComplexity = 0, high = 0, med = 0, low = 0;
  for (const f of files) {
    languageCounts[f.language]++; languageBytes[f.language] += f.sizeBytes;
    totalBytes += f.sizeBytes; totalLines += f.totalLines; totalCodeLines += f.codeLines; totalFunctions += f.functions.length;
    complexitySum += f.complexity; if (f.complexity > maxComplexity) maxComplexity = f.complexity;
    if (f.complexity >= 20) high++; else if (f.complexity >= 10) med++; else low++;
  }
  lastScanMs = Date.now() - scanStartedAt;
  return {
    projectName: path.basename(TARGET_DIR), rootPath: TARGET_DIR, scannedAt: Date.now(), source: 'agent', files, edges, circularGroups: groups,
    healthFindings, duplicateGroups, gitStats, codeScanAvailable: true,
    summary: { fileCount: files.length, totalBytes, totalLines, totalCodeLines, totalFunctions, avgComplexity: files.length ? Number((complexitySum / files.length).toFixed(1)) : 0, maxComplexity, circularCount: groups.length, languageCounts, languageBytes, highRiskCount: high, mediumRiskCount: med, lowRiskCount: low },
  };
}

function encodeWsFrame(obj) {
  const data = Buffer.from(JSON.stringify(obj), 'utf8');
  const len = data.length;
  let header;
  if (len < 126) { header = Buffer.alloc(2); header[0] = 0x81; header[1] = len; }
  else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([header, data]);
}

function decodeWsFrames(buffer) {
  const messages = []; let offset = 0;
  while (offset + 2 <= buffer.length) {
    const opcode = buffer[offset] & 0x0f;
    const masked = (buffer[offset + 1] & 0x80) !== 0;
    let payloadLen = buffer[offset + 1] & 0x7f, cursor = offset + 2;
    if (payloadLen === 126) { if (cursor + 2 > buffer.length) break; payloadLen = buffer.readUInt16BE(cursor); cursor += 2; }
    else if (payloadLen === 127) { if (cursor + 8 > buffer.length) break; payloadLen = Number(buffer.readBigUInt64BE(cursor)); cursor += 8; }
    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buffer.length) break;
    let payload = buffer.subarray(cursor + maskLen, cursor + maskLen + payloadLen);
    if (masked) {
      const mask = buffer.subarray(cursor, cursor + 4), unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ mask[i % 4];
      payload = unmasked;
    }
    if (opcode === 0x08) messages.push({ close: true });
    else if (opcode === 0x01) messages.push({ text: payload.toString('utf8') });
    offset = cursor + maskLen + payloadLen;
  }
  return { messages, remaining: buffer.subarray(offset) };
}

const churnMap = new Map();
log('INFO', \`正在扫描目录: \${TARGET_DIR} ...\`);
let currentSnapshot = buildSnapshot(churnMap);

if (EXPORT_PATH) {
  const outPath = path.resolve(EXPORT_PATH);
  fs.writeFileSync(outPath, JSON.stringify(currentSnapshot, null, 2), 'utf8');
  const s = currentSnapshot.summary;
  log('EXPORT', \`已导出分析快照: \${outPath}\`);
  log('SCAN', \`统计: \${s.fileCount} 文件 (\${formatLangBreakdown(s.languageCounts)}) | \${s.totalCodeLines} 代码行 | \${s.totalFunctions} 个函数 | \${currentSnapshot.edges.length} 条依赖边 | \${s.circularCount} 组循环依赖 | 耗时 \${lastScanMs}ms\`);
  if (!args.serve) process.exit(0);
}

const clients = new Set();
const broadcast = (payload) => { const f = encodeWsFrame(payload); for (const s of clients) if (!s.destroyed) s.write(f); };

const server = http.createServer((req, res) => {
  const reqUrl = req.url || '/';
  const remoteAddr = req.socket.remoteAddress || 'unknown';
  if (reqUrl !== '/favicon.ico') {
    log('HTTP', \`\${req.method} \${reqUrl} <- \${remoteAddr} (状态检查)\`);
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({
    status: 'ok',
    service: 'codelens-agent',
    project: currentSnapshot.projectName,
    files: currentSnapshot.summary.fileCount,
    functions: currentSnapshot.summary.totalFunctions,
    edges: currentSnapshot.edges.length,
    circularGroups: currentSnapshot.summary.circularCount,
    healthFindings: (currentSnapshot.healthFindings || []).length,
    duplicateGroups: (currentSnapshot.duplicateGroups || []).length,
    gitAvailable: Boolean(currentSnapshot.gitStats?.available),
    websocket: \`ws://\${HOST}:\${PORT}\`,
    hint: '这是本地分析 Agent 的 WebSocket/健康检查端口，不是 Web 界面。请在另一个终端运行 bash start.sh，然后打开 http://localhost:3000 连接此地址。',
  }));
});

server.on('upgrade', (req, socket) => {
  const remoteAddr = req.socket.remoteAddress || 'unknown';
  const u = new URL(req.url || '/', \`http://\${HOST}:\${PORT}\`);
  if (TOKEN && u.searchParams.get('token') !== TOKEN) {
    log('AUTH', \`拒绝连接 (401 Token 不匹配) <- \${remoteAddr}\`);
    socket.write('HTTP/1.1 401 Unauthorized\\r\\n\\r\\n');
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    log('WS', \`忽略非法升级请求 <- \${remoteAddr}\`);
    socket.destroy();
    return;
  }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(\`HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: \${accept}\\r\\n\\r\\n\`);
  clients.add(socket);
  log('WS', \`客户端已连接 <- \${remoteAddr} (当前在线: \${clients.size}) | 已推送初始快照 (\${currentSnapshot.summary.fileCount} 文件, \${currentSnapshot.edges.length} 边)\`);
  socket.write(encodeWsFrame({ type: 'snapshot:init', payload: currentSnapshot }));

  let buf = Buffer.alloc(0);
  let closed = false;
  const markClosed = () => {
    if (closed) return;
    closed = true;
    clients.delete(socket);
    log('WS', \`客户端已断开 <- \${remoteAddr} (当前在线: \${clients.size})\`);
  };

  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    const { messages, remaining } = decodeWsFrames(buf); buf = remaining;
    for (const msg of messages) {
      if (msg.close) { socket.end(); return; }
      try {
        const cmd = JSON.parse(msg.text || '{}');
        if (cmd.type === 'snapshot:refresh') {
          currentSnapshot = buildSnapshot(churnMap);
          const s = currentSnapshot.summary;
          log('REFRESH', \`手动刷新完成 <- \${remoteAddr} | \${s.fileCount} 文件, \${s.totalFunctions} 函数, \${currentSnapshot.edges.length} 边, \${s.circularCount} 组循环依赖 | 耗时 \${lastScanMs}ms\`);
          socket.write(encodeWsFrame({ type: 'snapshot:init', payload: currentSnapshot }));
        } else if (cmd.type === 'file:read' && cmd.fileId) {
          if (!ALLOW_READ) {
            log('READ', \`已拒绝代码读取 (--no-read): \${cmd.fileId} <- \${remoteAddr}\`);
            continue;
          }
          const safe = path.resolve(TARGET_DIR, cmd.fileId);
          const insideRoot = safe === TARGET_DIR || safe.startsWith(TARGET_DIR + path.sep);
          if (insideRoot && fs.existsSync(safe)) {
            const snippet = fs.readFileSync(safe, 'utf8').slice(0, 16000);
            socket.write(encodeWsFrame({ type: 'file:content', fileId: cmd.fileId, snippet }));
            log('READ', \`已发送代码片段: \${cmd.fileId} (\${snippet.length} 字符) -> \${remoteAddr}\`);
          } else {
            log('READ', \`读取失败 (路径无效或不存在): \${cmd.fileId} <- \${remoteAddr}\`);
          }
        }
      } catch {
        log('WARN', \`收到无法解析的客户端消息 <- \${remoteAddr}\`);
      }
    }
  });
  socket.on('close', markClosed);
  socket.on('error', (err) => {
    log('WARN', \`客户端连接异常 <- \${remoteAddr}: \${err.message}\`);
    markClosed();
  });
});

let watchStatus = '未启用';
const timers = new Map();
try {
  fs.watch(TARGET_DIR, { recursive: true }, (_ev, filename) => {
    if (!filename) return;
    const rel = toPosix(filename);
    if (rel.split('/').some((p) => IGNORE_DIRS.has(p))) return;
    if (!EXT_LANG[path.extname(rel).toLowerCase()]) return;
    if (timers.has(rel)) clearTimeout(timers.get(rel));
    timers.set(rel, setTimeout(() => {
      timers.delete(rel);
      const full = path.join(TARGET_DIR, filename);
      const prev = currentSnapshot.files.find((f) => f.id === rel);
      if (!fs.existsSync(full) && prev) {
        const bytesDelta = -prev.sizeBytes;
        const linesDelta = -prev.totalLines;
        const complexityDelta = -prev.complexity;
        const functionsDelta = -prev.functions.length;
        currentSnapshot = buildSnapshot(churnMap);
        broadcast({ type: 'file:removed', event: { id: \`evt-\${Date.now()}-\${Math.random().toString(36).slice(2, 7)}\`, type: 'removed', fileId: rel, timestamp: Date.now(), bytesDelta, linesDelta, complexityDelta, functionsDelta, impactedFiles: [] }, snapshot: currentSnapshot });
        log('WATCH', \`REMOVED  \${rel} | 体积 \${formatDelta(bytesDelta, ' B')}, 行数 \${formatDelta(linesDelta)}, 函数 \${formatDelta(functionsDelta)}, 复杂度 \${formatDelta(complexityDelta)} | 重扫 \${lastScanMs}ms | 已通知 \${clients.size} 个客户端\`);
      } else if (fs.existsSync(full)) {
        churnMap.set(rel, (churnMap.get(rel) || 0) + 1);
        const nextSnap = buildSnapshot(churnMap);
        const next = nextSnap.files.find((f) => f.id === rel);
        currentSnapshot = nextSnap;
        if (next) {
          const bytesDelta = next.sizeBytes - (prev?.sizeBytes || 0);
          const linesDelta = next.totalLines - (prev?.totalLines || 0);
          const complexityDelta = next.complexity - (prev?.complexity || 0);
          const functionsDelta = next.functions.length - (prev?.functions.length || 0);
          const label = prev ? 'MODIFIED' : 'ADDED   ';
          broadcast({ type: prev ? 'file:changed' : 'file:added', event: { id: \`evt-\${Date.now()}-\${Math.random().toString(36).slice(2, 7)}\`, type: prev ? 'modified' : 'added', fileId: rel, timestamp: Date.now(), bytesDelta, linesDelta, complexityDelta, functionsDelta, impactedFiles: [] }, snapshot: currentSnapshot });
          log('WATCH', \`\${label} \${rel} | 体积 \${formatDelta(bytesDelta, ' B')}, 行数 \${formatDelta(linesDelta)}, 函数 \${formatDelta(functionsDelta)}, 复杂度 \${formatDelta(complexityDelta)} | 重扫 \${lastScanMs}ms | 已通知 \${clients.size} 个客户端\`);
        }
      }
    }, 280));
  });
  watchStatus = '监听中 (fs.watch recursive)';
} catch (err) {
  watchStatus = \`不可用 (\${err.message})\`;
  log('WARN', \`fs.watch 文件监控不可用: \${err.message}\`);
}

server.on('error', (err) => {
  log('ERROR', \`服务启动失败 (\${HOST}:\${PORT}): \${err.message}\`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const s = currentSnapshot.summary;
  const wsUrl = \`ws://\${HOST}:\${PORT}\${TOKEN ? '?token=' + TOKEN : ''}\`;
  console.log('');
  console.log('============================================================');
  console.log('  CodeLens Local Analysis Agent 已启动');
  console.log('============================================================');
  log('INFO', \`项目名称: \${currentSnapshot.projectName}\`);
  log('INFO', \`扫描目录: \${TARGET_DIR}\`);
  log('INFO', \`文件监控: \${watchStatus}\`);
  log('INFO', \`安全设置: Token \${TOKEN ? '已启用' : '未启用'} | 代码读取(file:read) \${ALLOW_READ ? '允许' : '已禁用 (--no-read)'}\`);
  log('SCAN', \`初始扫描完成 (耗时 \${lastScanMs}ms):\`);
  log('SCAN', \`  文件总数: \${s.fileCount} (\${formatLangBreakdown(s.languageCounts)})\`);
  log('SCAN', \`  代码规模: \${formatBytes(s.totalBytes)} | 总行数 \${s.totalLines} | 代码行 \${s.totalCodeLines}\`);
  log('SCAN', \`  结构指标: \${s.totalFunctions} 个函数 | \${currentSnapshot.edges.length} 条依赖边 | 平均复杂度 \${s.avgComplexity} (最高 \${s.maxComplexity})\`);
  log('SCAN', \`  风险分布: 高 \${s.highRiskCount} / 中 \${s.mediumRiskCount} / 低 \${s.lowRiskCount} | 循环依赖 \${s.circularCount} 组\`);
  log('HEALTH', \`体检扫描: 隐患 \${(currentSnapshot.healthFindings || []).length} 项 | 相似代码 \${(currentSnapshot.duplicateGroups || []).length} 组 | Git 热点 \${currentSnapshot.gitStats?.available ? currentSnapshot.gitStats.hotspots.length + ' 文件 (' + (currentSnapshot.gitStats.branch || 'HEAD') + ')' : '非 Git 仓库'}\`);
  console.log('------------------------------------------------------------');
  log('READY', \`WebSocket 地址: \${wsUrl}\`);
  log('READY', \`健康检查接口:   http://\${HOST}:\${PORT}\`);
  log('HINT', '此端口为 Agent 数据服务（非 Web 界面）。');
  log('HINT', '请在另一个终端运行: bash start.sh');
  log('HINT', \`然后打开 http://localhost:3000 ->「本地 Agent」-> 连接 \${wsUrl}\`);
  console.log('============================================================');
  console.log('');
});
`;
}

export function downloadAgentScript() {
  const blob = new Blob([buildAgentScript()], { type: 'text/javascript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = AGENT_FILENAME;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
