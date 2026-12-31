import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Search, Sparkles } from 'lucide-react';
import type { FileNode, FunctionSymbol, LanguageType, ProjectSnapshot } from '../types/analysis';
import {
  formatBytes, FUNCTION_KIND_LABELS, getComplexityColor, getComplexityLabel, getComplexityLevel, LANGUAGE_LABELS,
} from '../utils/metrics';

interface FilesTableViewProps {
  snapshot: ProjectSnapshot;
  onSelectFile: (fileId: string) => void;
  onExplainFunction: (fn: FunctionSymbol) => void;
}

type TableTab = 'files' | 'functions';
type FileSortKey = 'name' | 'sizeBytes' | 'codeLines' | 'functions' | 'complexity' | 'fanIn' | 'maintainability';
type FnSortKey = 'name' | 'lines' | 'paramsCount' | 'complexity' | 'nestingDepth';

export function FilesTableView({ snapshot, onSelectFile, onExplainFunction }: FilesTableViewProps) {
  const [tab, setTab] = useState<TableTab>('files');
  const [query, setQuery] = useState('');
  const [langFilter, setLangFilter] = useState<'all' | LanguageType>('all');
  const [riskFilter, setRiskFilter] = useState<'all' | 'high' | 'medium' | 'low'>('all');
  const [fileSort, setFileSort] = useState<{ key: FileSortKey; desc: boolean }>({ key: 'complexity', desc: true });
  const [fnSort, setFnSort] = useState<{ key: FnSortKey; desc: boolean }>({ key: 'complexity', desc: true });

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snapshot.files
      .filter((f) => {
        if (langFilter !== 'all' && f.language !== langFilter) return false;
        if (riskFilter !== 'all' && getComplexityLevel(f.complexity) !== riskFilter) return false;
        if (q && !f.id.toLowerCase().includes(q) && !f.dir.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        const dir = fileSort.desc ? -1 : 1;
        if (fileSort.key === 'name') return a.id.localeCompare(b.id) * dir;
        if (fileSort.key === 'functions') return (a.functions.length - b.functions.length) * dir;
        return ((a[fileSort.key] as number) - (b[fileSort.key] as number)) * dir;
      });
  }, [snapshot.files, query, langFilter, riskFilter, fileSort]);

  const allFunctions = useMemo(() => {
    const fileMap = new Map<string, FileNode>(snapshot.files.map((f) => [f.id, f]));
    const q = query.trim().toLowerCase();
    const list: Array<{ fn: FunctionSymbol; file: FileNode }> = [];
    for (const file of snapshot.files) {
      if (langFilter !== 'all' && file.language !== langFilter) continue;
      for (const fn of file.functions) {
        if (riskFilter !== 'all' && getComplexityLevel(fn.complexity) !== riskFilter) continue;
        if (q && !fn.name.toLowerCase().includes(q) && !file.id.toLowerCase().includes(q)) continue;
        list.push({ fn, file: fileMap.get(fn.fileId)! });
      }
    }
    return list.sort((a, b) => {
      const dir = fnSort.desc ? -1 : 1;
      if (fnSort.key === 'name') return a.fn.name.localeCompare(b.fn.name) * dir;
      if (fnSort.key === 'lines') return (a.fn.endLine - a.fn.startLine - (b.fn.endLine - b.fn.startLine)) * dir;
      return ((a.fn[fnSort.key] as number) - (b.fn[fnSort.key] as number)) * dir;
    });
  }, [snapshot.files, query, langFilter, riskFilter, fnSort]);

  const toggleFileSort = (key: FileSortKey) => setFileSort((p) => ({ key, desc: p.key === key ? !p.desc : key !== 'name' }));
  const toggleFnSort = (key: FnSortKey) => setFnSort((p) => ({ key, desc: p.key === key ? !p.desc : key !== 'name' }));
  const renderSortIcon = (active: boolean, desc: boolean) =>
    !active ? null : desc ? <ArrowDown className="ml-1 inline h-3 w-3 text-blue-600" /> : <ArrowUp className="ml-1 inline h-3 w-3 text-blue-600" />;

  const availableLangs = (Object.keys(snapshot.summary.languageCounts) as LanguageType[]).filter((l) => snapshot.summary.languageCounts[l] > 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center rounded-md bg-slate-100 p-0.5">
            <button onClick={() => setTab('files')} className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${tab === 'files' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>文件明细 ({snapshot.files.length})</button>
            <button onClick={() => setTab('functions')} className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${tab === 'functions' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>函数明细 ({snapshot.summary.totalFunctions})</button>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tab === 'files' ? '搜索路径或文件名...' : '搜索函数名或文件路径...'} className="w-56 rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={langFilter} onChange={(e) => setLangFilter(e.target.value as 'all' | LanguageType)} className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none">
            <option value="all">全部语言</option>
            {availableLangs.map((lang) => <option key={lang} value={lang}>{LANGUAGE_LABELS[lang]}</option>)}
          </select>
          <select value={riskFilter} onChange={(e) => setRiskFilter(e.target.value as 'all' | 'high' | 'medium' | 'low')} className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none">
            <option value="all">全部风险等级</option>
            <option value="high">高复杂度 (20+)</option>
            <option value="medium">中等复杂度 (10–19)</option>
            <option value="low">低复杂度 (1–9)</option>
          </select>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        {tab === 'files' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th onClick={() => toggleFileSort('name')} className="cursor-pointer select-none px-4 py-3 font-medium hover:text-slate-900">文件路径{renderSortIcon(fileSort.key === 'name', fileSort.desc)}</th>
                  <th className="px-3 py-3 font-medium">语言</th>
                  <th onClick={() => toggleFileSort('sizeBytes')} className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-slate-900 whitespace-nowrap">体积{renderSortIcon(fileSort.key === 'sizeBytes', fileSort.desc)}</th>
                  <th onClick={() => toggleFileSort('codeLines')} className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-slate-900 whitespace-nowrap">代码行{renderSortIcon(fileSort.key === 'codeLines', fileSort.desc)}</th>
                  <th onClick={() => toggleFileSort('functions')} className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-slate-900 whitespace-nowrap">函数数{renderSortIcon(fileSort.key === 'functions', fileSort.desc)}</th>
                  <th onClick={() => toggleFileSort('fanIn')} className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-slate-900 whitespace-nowrap">扇入/扇出{renderSortIcon(fileSort.key === 'fanIn', fileSort.desc)}</th>
                  <th onClick={() => toggleFileSort('complexity')} className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-slate-900 whitespace-nowrap">圈复杂度{renderSortIcon(fileSort.key === 'complexity', fileSort.desc)}</th>
                  <th onClick={() => toggleFileSort('maintainability')} className="cursor-pointer select-none px-4 py-3 text-right font-medium hover:text-slate-900 whitespace-nowrap">维护性{renderSortIcon(fileSort.key === 'maintainability', fileSort.desc)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredFiles.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-500">未找到符合筛选条件的文件。</td></tr>
                ) : (
                  filteredFiles.map((file) => (
                    <tr key={file.id} onClick={() => onSelectFile(file.id)} className="cursor-pointer transition-colors hover:bg-slate-50">
                      <td className="px-4 py-2.5"><div className="font-mono font-medium text-slate-900">{file.name}</div><div className="text-[11px] text-slate-500">{file.dir}</div></td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{LANGUAGE_LABELS[file.language]}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">{formatBytes(file.sizeBytes)}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">{file.codeLines}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">{file.functions.length}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums">{file.fanIn} / {file.fanOut}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <span className="font-mono font-semibold tabular-nums" style={{ color: getComplexityColor(file.complexity) }}>{file.complexity}</span>
                        <span className="ml-1.5 text-[11px] text-slate-500">{getComplexityLabel(getComplexityLevel(file.complexity))}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-700 tabular-nums">{file.maintainability}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th onClick={() => toggleFnSort('name')} className="cursor-pointer select-none px-4 py-3 font-medium hover:text-slate-900">函数名与所属文件{renderSortIcon(fnSort.key === 'name', fnSort.desc)}</th>
                  <th className="px-3 py-3 font-medium">类型</th>
                  <th onClick={() => toggleFnSort('lines')} className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-slate-900 whitespace-nowrap">跨度行{renderSortIcon(fnSort.key === 'lines', fnSort.desc)}</th>
                  <th onClick={() => toggleFnSort('paramsCount')} className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-slate-900 whitespace-nowrap">参数数{renderSortIcon(fnSort.key === 'paramsCount', fnSort.desc)}</th>
                  <th onClick={() => toggleFnSort('nestingDepth')} className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-slate-900 whitespace-nowrap">嵌套深度{renderSortIcon(fnSort.key === 'nestingDepth', fnSort.desc)}</th>
                  <th onClick={() => toggleFnSort('complexity')} className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-slate-900 whitespace-nowrap">圈复杂度{renderSortIcon(fnSort.key === 'complexity', fnSort.desc)}</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {allFunctions.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">未找到符合筛选条件的函数。</td></tr>
                ) : (
                  allFunctions.map(({ fn, file }) => (
                    <tr key={fn.id} onClick={() => onSelectFile(file.id)} className="cursor-pointer transition-colors hover:bg-slate-50">
                      <td className="px-4 py-2.5"><div className="font-mono font-medium text-slate-900">{fn.name}</div><div className="font-mono text-[11px] text-slate-500">{file.id} · L{fn.startLine}-L{fn.endLine}</div></td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{FUNCTION_KIND_LABELS[fn.kind]}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">{Math.max(1, fn.endLine - fn.startLine + 1)}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">{fn.paramsCount}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">{fn.nestingDepth}</td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums" style={{ color: getComplexityColor(fn.complexity) }}>{fn.complexity}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <button onClick={(e) => { e.stopPropagation(); onExplainFunction(fn); }} className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 transition-colors hover:bg-blue-50">
                          <Sparkles className="h-3 w-3" />AI 解释
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
