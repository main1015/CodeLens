import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Globe,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type { AiConfig, AiProviderType } from '../types/analysis';
import {
  DEFAULT_AI_CONFIG,
  LOCAL_MODEL_PRESETS,
  PROVIDER_META,
} from '../utils/aiConfig';

interface AiSettingsViewProps {
  config: AiConfig;
  onSave: (config: AiConfig) => void;
  onTestExplain: () => void;
}

interface TestState {
  status: 'idle' | 'testing' | 'ok' | 'error';
  message?: string;
  latencyMs?: number;
}

export function AiSettingsView({ config, onSave, onTestExplain }: AiSettingsViewProps) {
  const [draft, setDraft] = useState<AiConfig>(config);
  const [savedNotice, setSavedNotice] = useState(false);
  const [hasGeminiKey, setHasGeminiKey] = useState<boolean | null>(null);
  const [hasLocalAiKey, setHasLocalAiKey] = useState<boolean | null>(null);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [testState, setTestState] = useState<TestState>({ status: 'idle' });

  useEffect(() => {
    setDraft(config);
  }, [config]);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((data) => {
        setHasGeminiKey(Boolean(data?.hasGeminiKey));
        setHasLocalAiKey(Boolean(data?.hasLocalAiKey));
      })
      .catch(() => {
        setHasGeminiKey(null);
        setHasLocalAiKey(null);
      });
  }, []);

  const isDirty = JSON.stringify(draft) !== JSON.stringify(config);

  const handleSelectProvider = (provider: AiProviderType) => {
    setAvailableModels([]);
    setModelsError(null);
    setTestState({ status: 'idle' });
    setDraft((prev) => ({
      ...prev,
      provider,
      baseUrl: PROVIDER_META[provider].defaultBaseUrl || prev.baseUrl,
      model: PROVIDER_META[provider].defaultModel,
    }));
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = LOCAL_MODEL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setAvailableModels([]);
    setModelsError(null);
    setTestState({ status: 'idle' });
    setDraft((prev) => ({
      ...prev,
      provider: preset.provider,
      baseUrl: preset.baseUrl,
      model: preset.model,
    }));
  };

  const handleFetchModels = async () => {
    if (draft.provider === 'gemini') return;
    setLoadingModels(true);
    setModelsError(null);
    try {
      const resp = await fetch('/api/ai/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: draft.provider, baseUrl: draft.baseUrl }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setAvailableModels([]);
        setModelsError(data.message || '获取模型列表失败。');
        return;
      }
      const list = Array.isArray(data.models) ? data.models : [];
      setAvailableModels(list);
      if (list.length > 0 && !list.includes(draft.model)) {
        setDraft((prev) => ({ ...prev, model: list[0] }));
      }
      setTestState({
        status: 'ok',
        latencyMs: data.latencyMs,
        message:
          list.length > 0
            ? `已拉取 ${list.length} 个本地模型（耗时 ${data.latencyMs}ms）。`
            : `服务连通正常（${data.latencyMs}ms），但暂未检测到已加载模型。`,
      });
    } catch {
      setModelsError('请求服务端代理失败，请确认 CodeLens Web 服务正在运行。');
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTestConnection = async () => {
    setTestState({ status: 'testing' });
    setModelsError(null);
    try {
      const resp = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setTestState({ status: 'error', message: data.message || '连接测试失败。' });
        return;
      }
      if (Array.isArray(data.models)) {
        setAvailableModels(data.models);
      }
      setTestState({
        status: 'ok',
        latencyMs: data.latencyMs,
        message: data.message || '连接测试成功。',
      });
    } catch {
      setTestState({
        status: 'error',
        message: '请求服务端测试接口失败，请检查 CodeLens 服务状态。',
      });
    }
  };

  const handleSave = () => {
    const cleaned: AiConfig = {
      ...draft,
      baseUrl: draft.baseUrl.trim().replace(/\/+$/, ''),
      model: draft.model.trim() || PROVIDER_META[draft.provider].defaultModel,
      customSystemPrompt: draft.customSystemPrompt.trim(),
    };
    onSave(cleaned);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleReset = () => {
    setDraft(DEFAULT_AI_CONFIG);
    setAvailableModels([]);
    setModelsError(null);
    setTestState({ status: 'idle' });
  };

  const providerIcons: Record<AiProviderType, typeof Globe> = {
    gemini: Globe,
    ollama: Cpu,
    openai_compatible: Server,
  };

  return (
    <div className="space-y-5">
      {/* Summary Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900">AI 代码分析模型配置</h2>
            {isDirty && (
              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 border border-amber-200">
                未保存修改
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            支持切换服务端默认 Gemini 或接入本机 Ollama / LM Studio / vLLM / llama.cpp 等本地模型，所有请求经由本地服务端代理转发。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleTestConnection}
            disabled={testState.status === 'testing'}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
          >
            {testState.status === 'testing' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            测试连接
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            恢复默认
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            {savedNotice ? '已保存' : '保存配置'}
          </button>
        </div>
      </div>

      {/* Test Feedback Banner */}
      {testState.status !== 'idle' && testState.status !== 'testing' && (
        <div
          className={`flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs ${
            testState.status === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {testState.status === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          )}
          <div className="flex-1 leading-relaxed">{testState.message}</div>
          {testState.status === 'ok' && !isDirty && (
            <button
              type="button"
              onClick={onTestExplain}
              className="rounded border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 whitespace-nowrap shrink-0"
            >
              试跑一次架构解读
            </button>
          )}
        </div>
      )}

      {/* Provider Selection */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <h3 className="text-xs font-semibold text-slate-900">1. 选择模型后端</h3>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {(['gemini', 'ollama', 'openai_compatible'] as AiProviderType[]).map((key) => {
            const meta = PROVIDER_META[key];
            const Icon = providerIcons[key];
            const active = draft.provider === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => handleSelectProvider(key)}
                className={`flex flex-col items-start rounded-lg border p-4 text-left transition-colors ${
                  active
                    ? 'border-blue-500 bg-blue-50/50 ring-1 ring-blue-500/20'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon className={`h-4 w-4 ${active ? 'text-blue-600' : 'text-slate-500'}`} />
                    <span className="text-xs font-semibold text-slate-900">{meta.label}</span>
                  </div>
                  {active && (
                    <span className="inline-block h-2 w-2 rounded-full bg-blue-600" />
                  )}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{meta.description}</p>
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-3">
        {/* Main Connection & Parameters Form */}
        <div className="space-y-5 lg:col-span-2">
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-xs font-semibold text-slate-900">2. 连接与模型参数</h3>

            {draft.provider === 'gemini' ? (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      hasGeminiKey ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <span className="font-medium text-slate-900">
                    服务端 GEMINI_API_KEY 状态：
                    {hasGeminiKey === null ? '检测中...' : hasGeminiKey ? '已配置' : '未检测到'}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Gemini 调用由服务端 <code className="rounded bg-white px-1 py-0.5 font-mono text-slate-700">server.ts</code> 读取环境变量完成，页面不存储任何 API 密钥。默认模型：
                  <code className="ml-1 rounded bg-white px-1 py-0.5 font-mono text-slate-700">gemini-helium</code>。
                </p>
              </div>
            ) : (
              <>
                {/* Local Presets */}
                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-slate-500">本地服务快捷预设</div>
                  <div className="flex flex-wrap gap-2">
                    {LOCAL_MODEL_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleApplyPreset(preset.id)}
                        className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                      >
                        {preset.name}
                        <span className="ml-1 font-normal text-slate-400">({preset.hint})</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Base URL */}
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    服务地址（Base URL）
                  </label>
                  <input
                    type="text"
                    value={draft.baseUrl}
                    onChange={(e) => setDraft((prev) => ({ ...prev, baseUrl: e.target.value }))}
                    placeholder={
                      draft.provider === 'ollama'
                        ? 'http://127.0.0.1:11434'
                        : 'http://127.0.0.1:1234/v1'
                    }
                    className="w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    {draft.provider === 'ollama'
                      ? '填写 Ollama 服务根地址（默认 http://127.0.0.1:11434），系统会自动请求 /api/tags 与 /api/chat。'
                      : '支持填到根地址或 /v1（如 http://127.0.0.1:1234/v1），系统会自动补全 /models 与 /chat/completions。'}
                  </p>
                </div>

                {/* Model Name + Fetch button */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className="text-xs font-medium text-slate-700">模型名称</label>
                    <button
                      type="button"
                      onClick={handleFetchModels}
                      disabled={loadingModels || !draft.baseUrl.trim()}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
                    >
                      {loadingModels ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      从本地服务拉取模型列表
                    </button>
                  </div>
                  <input
                    type="text"
                    value={draft.model}
                    onChange={(e) => setDraft((prev) => ({ ...prev, model: e.target.value }))}
                    placeholder="例如 qwen2.5-coder:7b"
                    className="w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                  />

                  {modelsError && (
                    <p className="mt-1.5 text-[11px] text-red-600">{modelsError}</p>
                  )}

                  {availableModels.length > 0 && (
                    <div className="mt-2">
                      <div className="mb-1 text-[11px] text-slate-500">已发现的可用模型（点击选中）：</div>
                      <div className="flex flex-wrap gap-1.5">
                        {availableModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setDraft((prev) => ({ ...prev, model: m }))}
                            className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                              draft.model === m
                                ? 'border-blue-500 bg-blue-50 text-blue-700'
                                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Generation Options */}
            <div className="grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <label className="font-medium text-slate-700">温度（Temperature）</label>
                  <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                    {draft.temperature.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.1}
                  value={draft.temperature}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, temperature: Number(e.target.value) }))
                  }
                  disabled={draft.provider === 'gemini'}
                  className="w-full accent-blue-600 disabled:opacity-40"
                />
                <div className="mt-0.5 flex justify-between text-[10px] text-slate-400">
                  <span>严谨确定 (0.0)</span>
                  <span>更有发散 (1.2)</span>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  最大输出 Token 数
                </label>
                <input
                  type="number"
                  min={256}
                  max={4096}
                  step={128}
                  value={draft.maxTokens}
                  disabled={draft.provider === 'gemini'}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      maxTokens: Math.max(256, Math.min(4096, Number(e.target.value) || 1200)),
                    }))
                  }
                  className="w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-50"
                />
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-4">
              <div>
                <div className="text-xs font-medium text-slate-700">流式输出</div>
                <div className="text-[11px] text-slate-400">
                  开启后分析结果逐字显示；部分本地服务不支持 SSE 时可关闭。
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draft.stream}
                disabled={draft.provider === 'gemini'}
                onClick={() => setDraft((prev) => ({ ...prev, stream: !prev.stream }))}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                  draft.stream ? 'bg-blue-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    draft.stream ? 'translate-x-5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {/* Custom System Prompt */}
            <div className="border-t border-slate-100 pt-4">
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                自定义补充提示词（可选）
              </label>
              <textarea
                rows={3}
                value={draft.customSystemPrompt}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, customSystemPrompt: e.target.value.slice(0, 1500) }))
                }
                placeholder="例如：重点关注 Python 异步性能、循环依赖解耦和可测试性，尽量给出简洁的重构步骤。"
                className="w-full resize-y rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
          </section>
        </div>

        {/* Right Side Help & Security Cards */}
        <div className="space-y-5">
          <section className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              安全与密钥说明
            </div>
            <ul className="mt-3 space-y-2 text-[11px] leading-relaxed text-slate-600">
              <li>• 本页面<strong>不会保存任何 API 密钥</strong>，所有模型请求均通过本地 <code className="font-mono text-slate-800">server.ts</code> 代理发起。</li>
              <li>• 使用服务端 Gemini 时，请在项目根目录 <code className="font-mono text-slate-800">.env</code> 中配置 <code className="font-mono text-slate-800">GEMINI_API_KEY</code>。</li>
              <li>• 若自建 OpenAI 兼容服务需要 Bearer 鉴权，请在 <code className="font-mono text-slate-800">.env</code> 中配置 <code className="font-mono text-slate-800">LOCAL_AI_API_KEY</code>（当前状态：{hasLocalAiKey === null ? '检测中' : hasLocalAiKey ? '已配置' : '未配置'}）。</li>
              <li>• 切换到本地模型（Ollama / LM Studio / vLLM）后，代码片段仅在你本机网络中流转，完全离线隐私可控。</li>
            </ul>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Terminal className="h-4 w-4 text-slate-600" />
              Ollama 快速启动参考
            </div>
            <pre className="mt-3 overflow-x-auto rounded-md border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-slate-100">
              <code>{`# 1. 拉取代码分析推荐模型
ollama pull qwen2.5-coder:7b

# 2. 确认服务运行在 11434 端口
ollama serve

# 3. 回到上方选择「Ollama」并点击「拉取模型列表」`}</code>
            </pre>
            <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500">
              注意：如果 CodeLens 运行在远程服务器或容器中，请填写服务端可访问的本机局域网地址或内网代理地址，而不是 <code className="font-mono text-slate-700">127.0.0.1</code>。
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
