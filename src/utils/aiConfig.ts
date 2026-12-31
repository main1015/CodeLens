import type { AiConfig, AiProviderType } from '../types/analysis';

export const AI_CONFIG_STORAGE_KEY = 'codelens_ai_config';

export const DEFAULT_AI_CONFIG: AiConfig = {
  provider: 'gemini',
  baseUrl: 'http://127.0.0.1:11434',
  model: 'gemini-helium',
  temperature: 0.2,
  maxTokens: 1200,
  stream: true,
  customSystemPrompt: '',
};

export const PROVIDER_META: Record<
  AiProviderType,
  {
    label: string;
    shortLabel: string;
    description: string;
    defaultBaseUrl: string;
    defaultModel: string;
  }
> = {
  gemini: {
    label: '服务端 Gemini（默认）',
    shortLabel: 'Gemini',
    description: '使用服务端 .env 中的 GEMINI_API_KEY，开箱即用，无需本地显卡资源。',
    defaultBaseUrl: '',
    defaultModel: 'gemini-helium',
  },
  ollama: {
    label: 'Ollama（本地原生）',
    shortLabel: 'Ollama',
    description: '直连本机 Ollama 原生接口（/api/tags 与 /api/chat），代码完全不出本机。',
    defaultBaseUrl: 'http://127.0.0.1:11434',
    defaultModel: 'qwen2.5-coder:7b',
  },
  openai_compatible: {
    label: 'OpenAI 兼容（本地 / 自建）',
    shortLabel: 'OpenAI 兼容',
    description: '适配 LM Studio、vLLM、llama.cpp、LocalAI 或内网兼容 /v1/chat/completions 的服务。',
    defaultBaseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
  },
};

export interface LocalPreset {
  id: string;
  name: string;
  provider: AiProviderType;
  baseUrl: string;
  model: string;
  hint: string;
}

export const LOCAL_MODEL_PRESETS: LocalPreset[] = [
  {
    id: 'ollama-native',
    name: 'Ollama 原生',
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:11434',
    model: 'qwen2.5-coder:7b',
    hint: '默认端口 11434',
  },
  {
    id: 'ollama-openai',
    name: 'Ollama (OpenAI 兼容)',
    provider: 'openai_compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5-coder:7b',
    hint: '端口 11434/v1',
  },
  {
    id: 'lm-studio',
    name: 'LM Studio',
    provider: 'openai_compatible',
    baseUrl: 'http://127.0.0.1:1234/v1',
    model: 'local-model',
    hint: '默认端口 1234/v1',
  },
  {
    id: 'vllm',
    name: 'vLLM 服务',
    provider: 'openai_compatible',
    baseUrl: 'http://127.0.0.1:8000/v1',
    model: 'Qwen/Qwen2.5-Coder-7B-Instruct',
    hint: '默认端口 8000/v1',
  },
  {
    id: 'llama-cpp',
    name: 'llama.cpp server',
    provider: 'openai_compatible',
    baseUrl: 'http://127.0.0.1:8080/v1',
    model: 'local-model',
    hint: '默认端口 8080/v1',
  },
];

export function loadAiConfig(): AiConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_AI_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AiConfig>;
    const provider: AiProviderType =
      parsed.provider === 'ollama' ||
      parsed.provider === 'openai_compatible' ||
      parsed.provider === 'gemini'
        ? parsed.provider
        : 'gemini';
    return {
      provider,
      baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
        ? parsed.baseUrl.trim()
        : PROVIDER_META[provider].defaultBaseUrl || DEFAULT_AI_CONFIG.baseUrl,
      model: typeof parsed.model === 'string' && parsed.model.trim()
        ? parsed.model.trim()
        : PROVIDER_META[provider].defaultModel,
      temperature:
        typeof parsed.temperature === 'number' && Number.isFinite(parsed.temperature)
          ? Math.max(0, Math.min(1.5, parsed.temperature))
          : DEFAULT_AI_CONFIG.temperature,
      maxTokens:
        typeof parsed.maxTokens === 'number' && Number.isFinite(parsed.maxTokens)
          ? Math.max(128, Math.min(4096, Math.round(parsed.maxTokens)))
          : DEFAULT_AI_CONFIG.maxTokens,
      stream: typeof parsed.stream === 'boolean' ? parsed.stream : true,
      customSystemPrompt:
        typeof parsed.customSystemPrompt === 'string' ? parsed.customSystemPrompt.slice(0, 1500) : '',
    };
  } catch {
    return DEFAULT_AI_CONFIG;
  }
}

export function saveAiConfig(config: AiConfig): void {
  try {
    localStorage.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage failures
  }
}

export function formatActiveModelLabel(config: AiConfig): string {
  const providerLabel = PROVIDER_META[config.provider].shortLabel;
  return `${providerLabel} · ${config.model || PROVIDER_META[config.provider].defaultModel}`;
}
