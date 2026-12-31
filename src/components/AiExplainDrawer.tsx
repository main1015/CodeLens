import { AlertCircle, RefreshCw, Settings2, Sparkles, X } from 'lucide-react';

interface AiExplainDrawerProps {
  open: boolean;
  title: string;
  subtitle: string;
  modelLabel?: string;
  content: string;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
  onOpenSettings?: () => void;
}

function renderInlineCode(text: string) {
  return text.split(/(`[^`]+`)/g).map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return <code key={idx} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800">{part.slice(1, -1)}</code>;
    }
    return part.split(/(\*\*[^*]+\*\*)/g).map((b, bi) => {
      if (b.startsWith('**') && b.endsWith('**') && b.length >= 4) {
        return <strong key={`${idx}-${bi}`} className="font-semibold text-slate-900">{b.slice(2, -2)}</strong>;
      }
      return <span key={`${idx}-${bi}`}>{b}</span>;
    });
  });
}

function SafeMarkdown({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];
  const flushList = (key: string) => {
    if (listItems.length > 0) {
      blocks.push(<ul key={key} className="my-2 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-slate-700">{listItems.map((it, i) => <li key={i}>{renderInlineCode(it)}</li>)}</ul>);
      listItems = [];
    }
  };
  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.trim();
    if (!line) { flushList(`ul-${idx}`); return; }
    if (line.startsWith('### ')) { flushList(`ul-${idx}`); blocks.push(<h4 key={`h-${idx}`} className="mt-4 border-b border-slate-100 pb-1 text-xs font-semibold text-slate-900 first:mt-0">{line.slice(4)}</h4>); return; }
    if (line.startsWith('## ')) { flushList(`ul-${idx}`); blocks.push(<h3 key={`h2-${idx}`} className="mt-4 text-sm font-semibold text-slate-900 first:mt-0">{line.slice(3)}</h3>); return; }
    if (line.startsWith('- ') || line.startsWith('* ')) { listItems.push(line.slice(2)); return; }
    flushList(`ul-${idx}`);
    blocks.push(<p key={`p-${idx}`} className="my-2 text-xs leading-relaxed text-slate-700">{renderInlineCode(line)}</p>);
  });
  flushList('ul-end');
  return <div>{blocks}</div>;
}

export function AiExplainDrawer({
  open,
  title,
  subtitle,
  modelLabel,
  content,
  loading,
  error,
  onClose,
  onRetry,
  onOpenSettings,
}: AiExplainDrawerProps) {
  if (!open) return null;
  return (
    <aside className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl no-print">
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-blue-600"><Sparkles className="h-3.5 w-3.5" />AI 智能解读</div>
          <h3 className="mt-0.5 truncate text-sm font-semibold text-slate-900">{title}</h3>
          <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">{subtitle}</p>
        </div>
        <div className="flex items-center gap-1">
          {onOpenSettings && (
            <button
              onClick={onOpenSettings}
              title="配置 AI / 本地模型"
              aria-label="配置 AI 模型"
              className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            >
              <Settings2 className="h-4 w-4" />
            </button>
          )}
          <button onClick={onClose} aria-label="关闭 AI 解读面板" className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {error ? (
          <div className="rounded-md border border-red-200 bg-red-50 p-4">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div className="space-y-2 text-xs text-red-800">
                <p className="font-medium">分析请求未完成</p>
                <p className="leading-relaxed text-red-700">{error}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button onClick={onRetry} className="inline-flex items-center gap-1.5 rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"><RefreshCw className="h-3 w-3" />重试</button>
                  {onOpenSettings && (
                    <button onClick={onOpenSettings} className="inline-flex items-center gap-1.5 rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"><Settings2 className="h-3 w-3" />配置模型</button>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            {content ? (
              <SafeMarkdown text={content} />
            ) : loading ? (
              <div className="space-y-3 py-4">
                <div className="h-3.5 w-1/3 animate-pulse rounded bg-slate-200" />
                <div className="h-3 w-full animate-pulse rounded bg-slate-100" />
                <div className="h-3 w-5/6 animate-pulse rounded bg-slate-100" />
                <div className="h-3.5 w-2/5 animate-pulse rounded bg-slate-200 pt-2" />
                <div className="h-3 w-full animate-pulse rounded bg-slate-100" />
                <div className="h-3 w-4/6 animate-pulse rounded bg-slate-100" />
              </div>
            ) : (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                <p className="font-medium text-slate-800">未收到模型输出内容</p>
                <p className="mt-1.5 leading-relaxed text-slate-500">
                  本次请求已结束，但没有返回正文。请查看终端中的 <code className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[11px]">[AI]</code> 日志，或检查当前模型配置。
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    onClick={onRetry}
                    className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <RefreshCw className="h-3 w-3" />重试
                  </button>
                  {onOpenSettings && (
                    <button
                      onClick={onOpenSettings}
                      className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Settings2 className="h-3 w-3" />检查模型配置
                    </button>
                  )}
                </div>
              </div>
            )}
            {loading && content && <p className="mt-3 text-[11px] text-slate-400">正在生成分析内容...</p>}
          </>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3 text-[11px] text-slate-500">
        <span className="truncate font-mono">{modelLabel || '当前模型实时生成'}</span>
        {!loading && content && <button onClick={onRetry} className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-blue-600 whitespace-nowrap shrink-0"><RefreshCw className="h-3 w-3" />重新分析</button>}
      </div>
    </aside>
  );
}
