import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { GoogleGenAI } from '@google/genai';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

app.use(express.json({ limit: '2mb' }));

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

type AiProviderType = 'gemini' | 'ollama' | 'openai_compatible';

interface SanitizedAiConfig {
  provider: AiProviderType;
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
  stream: boolean;
  customSystemPrompt: string;
}

function sanitizeBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('请填写有效的模型服务地址（例如 http://127.0.0.1:11434）。');
  }
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('模型服务地址格式不正确，请输入包含 http:// 或 https:// 的完整地址。');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 协议的模型服务地址。');
  }
  return trimmed;
}

function sanitizeAiConfig(raw: any): SanitizedAiConfig {
  const provider: AiProviderType =
    raw?.provider === 'ollama' || raw?.provider === 'openai_compatible' || raw?.provider === 'gemini'
      ? raw.provider
      : 'gemini';

  const defaultModel =
    provider === 'gemini'
      ? 'gemini-helium'
      : provider === 'ollama'
      ? 'qwen2.5-coder:7b'
      : 'local-model';

  const defaultBaseUrl =
    provider === 'ollama'
      ? 'http://127.0.0.1:11434'
      : provider === 'openai_compatible'
      ? 'http://127.0.0.1:1234/v1'
      : '';

  const temperature =
    typeof raw?.temperature === 'number' && Number.isFinite(raw.temperature)
      ? Math.max(0, Math.min(1.5, raw.temperature))
      : 0.2;

  const maxTokens =
    typeof raw?.maxTokens === 'number' && Number.isFinite(raw.maxTokens)
      ? Math.max(128, Math.min(4096, Math.round(raw.maxTokens)))
      : 1200;

  return {
    provider,
    baseUrl: provider === 'gemini' ? '' : (typeof raw?.baseUrl === 'string' && raw.baseUrl.trim() ? raw.baseUrl.trim().replace(/\/+$/, '') : defaultBaseUrl),
    model: typeof raw?.model === 'string' && raw.model.trim() ? raw.model.trim().slice(0, 128) : defaultModel,
    temperature,
    maxTokens,
    stream: typeof raw?.stream === 'boolean' ? raw.stream : true,
    customSystemPrompt: typeof raw?.customSystemPrompt === 'string' ? raw.customSystemPrompt.trim().slice(0, 1500) : '',
  };
}

function buildOpenAiEndpoint(baseUrl: string, suffix: '/models' | '/chat/completions'): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (suffix === '/chat/completions') {
    if (clean.endsWith('/chat/completions')) return clean;
    if (clean.endsWith('/v1')) return `${clean}/chat/completions`;
    return `${clean}/v1/chat/completions`;
  }
  const withoutChat = clean.replace(/\/chat\/completions$/, '');
  if (withoutChat.endsWith('/models')) return withoutChat;
  if (withoutChat.endsWith('/v1')) return `${withoutChat}/models`;
  return `${withoutChat}/v1/models`;
}

function getLocalAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (process.env.LOCAL_AI_API_KEY) {
    headers.Authorization = `Bearer ${process.env.LOCAL_AI_API_KEY}`;
  }
  return headers;
}

function explainLocalFetchError(err: unknown, targetUrl: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('abort') || msg.includes('timeout') || msg.includes('TimeoutError')) {
    return `连接模型服务超时（${targetUrl}），请检查服务是否启动或网络是否可达。`;
  }
  if (msg.includes('ECONNREFUSED') || msg.includes('fetch failed')) {
    return `无法连接到本地模型服务（${targetUrl}）。请确认服务已启动（如 ollama serve 或开启 LM Studio Local Server），且端口正确。`;
  }
  return `调用模型服务失败：${msg}`;
}

function buildExplainPrompt(body: Record<string, any>): { system: string; prompt: string } {
  const baseSystem = [
    '你是一位资深的软件架构师与代码静态分析专家。',
    '请始终使用简体中文，以清晰、克制、工程化的语气回答，不要寒暄。',
    '输出使用简洁的 Markdown（### 小标题、无序列表、少量行内代码 `name`），严禁编造输入中不存在的文件名或函数名。',
    '结构尽量控制在 300~550 字以内，直击要点并给出可落地的重构建议。',
  ];
  const extraPrompt = typeof body?.aiConfig?.customSystemPrompt === 'string'
    ? body.aiConfig.customSystemPrompt.trim().slice(0, 1500)
    : '';
  if (extraPrompt) {
    baseSystem.push(`补充要求：\n${extraPrompt}`);
  }
  const system = baseSystem.join('\n');

  const mode = body.mode;
  const projectName = body.projectName || '当前项目';

  if (mode === 'file' && body.file) {
    const f = body.file;
    const prompt = `请分析项目「${projectName}」中的以下文件：
- 路径：${f.id}
- 语言：${f.language}
- 体积：${f.sizeBytes} Bytes，有效代码行：${f.codeLines}
- 圈复杂度：${f.complexity}，最大嵌套深度：${f.nestingDepth}，维护性指数：${f.maintainability}
- 扇入（被引用数）：${f.fanIn}，扇出（引用内部文件数）：${f.fanOut}
- 导出符号：${(f.exports || []).join(', ') || '无'}
- 外部依赖：${(f.externalImports || []).join(', ') || '无'}
- 上游引用者：${(f.upstream || []).join(', ') || '无'}
- 下游依赖：${(f.downstream || []).join(', ') || '无'}
- 函数列表：
${(f.functions || [])
  .map(
    (fn: any) =>
      `  * ${fn.name} (${fn.kind}, L${fn.startLine}-L${fn.endLine}, 参数${fn.paramsCount}, 复杂度${fn.complexity})`
  )
  .join('\n') || '  （未检测到显式函数）'}
${f.snippet ? `\n代码片段：\n\`\`\`${f.language}\n${String(f.snippet).slice(0, 6000)}\n\`\`\`` : ''}

请按以下结构输出：
### 核心职责
### 依赖与影响面
### 复杂度与风险点
### 改进建议`;
    return { system, prompt };
  }

  if (mode === 'function' && body.func) {
    const fn = body.func;
    const prompt = `请分析项目「${projectName}」中的以下函数/组件：
- 名称：${fn.name}
- 所属文件：${fn.fileId}
- 类型：${fn.kind}，行号：L${fn.startLine}-L${fn.endLine}
- 参数数量：${fn.paramsCount}
- 圈复杂度：${fn.complexity}，最大嵌套深度：${fn.nestingDepth}
- 调用关系：${(fn.calls || []).join(', ') || '未提取'}
${fn.snippet ? `\n所属文件代码参考：\n\`\`\`\n${String(fn.snippet).slice(0, 5000)}\n\`\`\`` : ''}

请按以下结构输出：
### 逻辑职责推测
### 复杂度成因
### 拆分与优化建议`;
    return { system, prompt };
  }

  if (mode === 'cycle' && body.cycle) {
    const c = body.cycle;
    const prompt = `请分析项目「${projectName}」中检测到的一组循环依赖环路：
- 涉及文件：${(c.files || []).join(' → ')} → ${(c.files || [])[0] || ''}
- 引用边明细：
${(c.edgeDetails || [])
  .map((e: any) => `  * ${e.source} -> ${e.target} (引入: ${(e.symbols || []).join(', ') || '默认/整体'})`)
  .join('\n')}

请按以下结构输出：
### 循环成因
### 潜在风险（构建/初始化/维护）
### 推荐解耦方案（给出 2 种具体可落地策略）`;
    return { system, prompt };
  }

  if (mode === 'architecture' && body.architecture) {
    const arch = body.architecture;
    const s = arch.summary || {};
    const prompt = `请基于以下静态分析汇总数据，解读项目「${projectName}」的整体架构健康度：
- 文件总数：${s.fileCount}，总代码行：${s.totalCodeLines}，总函数数：${s.totalFunctions}
- 平均圈复杂度：${s.avgComplexity}，峰值圈复杂度：${s.maxComplexity}
- 高风险文件数：${s.highRiskCount}，中等：${s.mediumRiskCount}，低风险：${s.lowRiskCount}
- 循环依赖环路数：${s.circularCount}
- 目录分布：
${(arch.directories || [])
  .map((d: any) => `  * ${d.dir}: ${d.files} 文件, ${d.codeLines} 行, 平均复杂度 ${d.avgComplexity}`)
  .join('\n')}
- Top 热点文件：
${(arch.topHotspots || [])
  .map(
    (h: any) =>
      `  * ${h.id} (${h.language}, ${h.codeLines}行, 复杂度${h.complexity}, 扇入${h.fanIn}/扇出${h.fanOut})`
  )
  .join('\n')}
- 循环依赖组：
${(arch.circularGroups || []).map((g: string[]) => `  * ${g.join(' <-> ')}`).join('\n') || '  无'}

请按以下结构输出：
### 架构分层概览
### 关键风险与热点
### 优先重构路线图`;
    return { system, prompt };
  }

  if (mode === 'duplicate' && body.duplicate) {
    const dup = body.duplicate;
    const occText = (dup.occurrences || [])
      .map(
        (o: any, i: number) =>
          `片段 ${i + 1}：${o.fileId} (L${o.startLine}-L${o.endLine})\n\`\`\`\n${String(o.preview || '').slice(0, 1500)}\n\`\`\``
      )
      .join('\n\n');
    const prompt = `请针对项目「${projectName}」中检测到的一组高度相似代码片段，给出可落地的抽离与重构方案：
- 相似度：${dup.similarity}%
- 约 ${dup.lineCount} 行

${occText}

请按以下结构输出：
### 重复核心逻辑
### 公共抽象方案（函数签名 / 参数化设计 / 建议放置路径）
### 迁移步骤与注意事项`;
    return { system, prompt };
  }

  if (mode === 'health' && body.health) {
    const h = body.health;
    const shishanLines = (h.shishanTop || [])
      .map((s: any, i: number) => `  ${i + 1}. ${s.id} (屎山指数 ${s.score}, 等级 ${s.grade}) — ${(s.reasons || []).join('、')}`)
      .join('\n');
    const findingLines = (h.findingsSummary || [])
      .map((f: any) => `  * ${f.category}: ${f.count} 项${f.topSample ? `（示例：${f.topSample}）` : ''}`)
      .join('\n');
    const prompt = `请基于以下静态体检数据，为项目「${projectName}」制定一份克制、可落地的代码整改优先级计划：
- 综合健康评分：${h.healthScore} / 100
- 相似代码片段组数：${h.duplicateCount}
- 孤立文件数：${h.orphanCount}
- 越层/反向依赖数：${h.violationCount}
- 循环依赖环路数：${h.circularCount}
- 屎山代码 Top 文件：
${shishanLines || '  无显著高风险文件'}
- 硬编码与坏味道分类汇总：
${findingLines || '  未检测到明显问题'}

请按以下结构输出：
### 整体健康评估
### 优先整改清单（按 P0 安全/阻断、P1 高维护成本、P2 清理优化分档）
### 风险与防回退建议`;
    return { system, prompt };
  }

  return {
    system,
    prompt: `请用中文简要介绍项目「${projectName}」的代码分析视角与关注重点。`,
  };
}

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    hasLocalAiKey: Boolean(process.env.LOCAL_AI_API_KEY),
  });
});

async function fetchLocalModels(provider: AiProviderType, rawBaseUrl: string): Promise<{ models: string[]; latencyMs: number; endpoint: string }> {
  if (provider === 'gemini') {
    return { models: ['gemini-helium'], latencyMs: 0, endpoint: 'server:gemini' };
  }
  const baseUrl = sanitizeBaseUrl(rawBaseUrl);
  const endpoint =
    provider === 'ollama'
      ? `${baseUrl.replace(/\/api\/tags$/, '').replace(/\/v1$/, '')}/api/tags`
      : buildOpenAiEndpoint(baseUrl, '/models');

  const startedAt = Date.now();
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: getLocalAuthHeaders(),
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    throw new Error(`模型服务返回 HTTP ${response.status}（${endpoint}）`);
  }

  const data = (await response.json()) as any;
  const latencyMs = Date.now() - startedAt;

  let models: string[] = [];
  if (provider === 'ollama' && Array.isArray(data?.models)) {
    models = data.models
      .map((m: any) => (typeof m?.name === 'string' ? m.name : typeof m?.model === 'string' ? m.model : ''))
      .filter(Boolean);
  } else if (Array.isArray(data?.data)) {
    models = data.data
      .map((m: any) => (typeof m?.id === 'string' ? m.id : ''))
      .filter(Boolean);
  } else if (Array.isArray(data?.models)) {
    models = data.models
      .map((m: any) => (typeof m === 'string' ? m : typeof m?.id === 'string' ? m.id : typeof m?.name === 'string' ? m.name : ''))
      .filter(Boolean);
  }

  return { models: Array.from(new Set(models)), latencyMs, endpoint };
}

function formatLogTime(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

app.post('/api/ai/models', async (req, res) => {
  const provider: AiProviderType =
    req.body?.provider === 'ollama' || req.body?.provider === 'openai_compatible' || req.body?.provider === 'gemini'
      ? req.body.provider
      : 'gemini';

  try {
    const result = await fetchLocalModels(provider, req.body?.baseUrl || '');
    console.log(`[${formatLogTime()}] [AI] models provider=${provider} endpoint=${result.endpoint} count=${result.models.length} latency=${result.latencyMs}ms`);
    res.json({
      ok: true,
      provider,
      models: result.models,
      latencyMs: result.latencyMs,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  } catch (err) {
    const endpoint = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : '';
    const message = explainLocalFetchError(err, endpoint);
    console.warn(`[${formatLogTime()}] [AI] models failed provider=${provider} endpoint=${endpoint}: ${message}`);
    res.status(400).json({
      ok: false,
      message,
      models: [],
    });
  }
});

app.post('/api/ai/test', async (req, res) => {
  const config = sanitizeAiConfig(req.body || {});
  try {
    if (config.provider === 'gemini') {
      if (!process.env.GEMINI_API_KEY) {
        res.status(400).json({
          ok: false,
          message: '服务端尚未检测到 GEMINI_API_KEY，请在 .env 或环境变量中配置后重启服务；也可切换为本地 Ollama / OpenAI 兼容模型。',
        });
        return;
      }
      res.json({
        ok: true,
        latencyMs: 0,
        modelsCount: 1,
        sampleModel: config.model || 'gemini-helium',
        message: '服务端已检测到 GEMINI_API_KEY，Gemini 默认分析通道就绪。',
      });
      return;
    }

    const result = await fetchLocalModels(config.provider, config.baseUrl);
    const hasConfigured = result.models.includes(config.model);
    console.log(`[${formatLogTime()}] [AI] test ok provider=${config.provider} endpoint=${result.endpoint} model=${config.model} found=${hasConfigured} latency=${result.latencyMs}ms`);
    res.json({
      ok: true,
      latencyMs: result.latencyMs,
      modelsCount: result.models.length,
      models: result.models,
      sampleModel: result.models[0] || config.model,
      message:
        result.models.length === 0
          ? `连接成功（${result.latencyMs}ms），但未返回模型列表，请确认已在本地服务中加载模型。`
          : hasConfigured
          ? `连接成功（${result.latencyMs}ms），已找到 ${result.models.length} 个模型，当前模型「${config.model}」可用。`
          : `连接成功（${result.latencyMs}ms），找到 ${result.models.length} 个模型，但未匹配到「${config.model}」，可点击上方列表切换。`,
    });
  } catch (err) {
    const message = explainLocalFetchError(err, config.baseUrl);
    console.warn(`[${formatLogTime()}] [AI] test failed provider=${config.provider} baseUrl=${config.baseUrl}: ${message}`);
    res.status(400).json({
      ok: false,
      message,
    });
  }
});

app.post('/api/explain', async (req, res) => {
  const config = sanitizeAiConfig(req.body?.aiConfig);
  const mode = typeof req.body?.mode === 'string' ? req.body.mode : 'default';
  const { system, prompt } = buildExplainPrompt(req.body || {});
  const startedAt = Date.now();

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  // NOTE: Listen on `res.on('close')`, NOT `req.on('close')`.
  // In Node 18+/Express, `req.on('close')` fires as soon as express.json() consumes the POST body.
  const upstreamAbort = new AbortController();
  let clientClosed = false;
  let timedOut = false;

  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      upstreamAbort.abort();
    }
  });

  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    upstreamAbort.abort();
  }, 120000);

  const sendEvent = (data: Record<string, unknown>) => {
    if (!res.writableEnded && !res.destroyed) {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    }
  };

  let targetEndpoint = 'server:gemini';
  let outputChars = 0;
  let thinkingChars = 0;

  const emitDelta = (text: string) => {
    if (text) {
      outputChars += text.length;
      sendEvent({ type: 'delta', text });
    }
  };

  sendEvent({ type: 'meta', provider: config.provider, model: config.model });

  const finalizeStream = () => {
    if (clientClosed) {
      console.log(`[${formatLogTime()}] [AI] aborted by client provider=${config.provider} model=${config.model} chars=${outputChars} elapsed=${Date.now() - startedAt}ms`);
      return;
    }
    if (timedOut) {
      const msg = explainLocalFetchError(new Error('timeout'), targetEndpoint);
      console.warn(`[${formatLogTime()}] [AI] timeout provider=${config.provider} model=${config.model} endpoint=${targetEndpoint} elapsed=${Date.now() - startedAt}ms`);
      sendEvent({ type: 'error', message: msg });
      return;
    }
    if (outputChars === 0) {
      const msg =
        thinkingChars > 0
          ? '模型仅输出了思考过程（thinking），未生成最终正文。请调大「最大输出 Token」或切换为非思考/代码模型（如 qwen2.5-coder）。'
          : `模型（${config.model}）已完成响应但未返回任何正文内容，请检查模型名称、本地服务日志或最大 Token 设置。`;
      console.warn(`[${formatLogTime()}] [AI] empty output provider=${config.provider} model=${config.model} endpoint=${targetEndpoint} thinkingChars=${thinkingChars} elapsed=${Date.now() - startedAt}ms`);
      sendEvent({ type: 'error', message: msg });
      return;
    }
    console.log(`[${formatLogTime()}] [AI] done provider=${config.provider} model=${config.model} chars=${outputChars} elapsed=${Date.now() - startedAt}ms`);
    sendEvent({ type: 'done' });
  };

  const handleOllamaLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line) return;
    let parsed: any;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (parsed?.error) {
      throw new Error(`Ollama 返回错误：${String(parsed.error)}`);
    }
    const text = parsed?.message?.content;
    if (typeof text === 'string' && text) {
      emitDelta(text);
    }
    const thinking = parsed?.message?.thinking;
    if (typeof thinking === 'string' && thinking) {
      thinkingChars += thinking.length;
    }
  };

  const handleOpenAiLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let parsed: any;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    if (parsed?.error) {
      const errMsg = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message || JSON.stringify(parsed.error);
      throw new Error(`模型服务返回错误：${errMsg}`);
    }
    const delta = parsed?.choices?.[0]?.delta?.content;
    if (typeof delta === 'string' && delta) {
      emitDelta(delta);
    }
    const reasoning = parsed?.choices?.[0]?.delta?.reasoning_content;
    if (typeof reasoning === 'string' && reasoning) {
      thinkingChars += reasoning.length;
    }
  };

  try {
    if (config.provider === 'gemini') {
      console.log(`[${formatLogTime()}] [AI] explain start provider=gemini model=${config.model} mode=${mode} stream=true`);
      const ai = getGeminiClient();
      const stream = await ai.interactions.create({
        model: config.model || 'gemini-helium',
        input: prompt,
        system_instruction: system,
        generation_config: { thinking_level: 'low' },
        stream: true,
        store: false,
      });

      for await (const event of stream) {
        if (upstreamAbort.signal.aborted) break;
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          emitDelta(event.delta.text);
        }
      }
      finalizeStream();
      return;
    }

    if (config.provider === 'ollama') {
      const baseUrl = sanitizeBaseUrl(config.baseUrl)
        .replace(/\/api\/chat$/, '')
        .replace(/\/api$/, '')
        .replace(/\/v1$/, '');
      targetEndpoint = `${baseUrl}/api/chat`;
      console.log(`[${formatLogTime()}] [AI] explain start provider=ollama model=${config.model} endpoint=${targetEndpoint} mode=${mode} stream=${config.stream}`);

      const response = await fetch(targetEndpoint, {
        method: 'POST',
        headers: getLocalAuthHeaders(),
        body: JSON.stringify({
          model: config.model,
          stream: config.stream,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: prompt },
          ],
          options: {
            temperature: config.temperature,
            num_predict: config.maxTokens,
          },
        }),
        signal: upstreamAbort.signal,
      });

      if (!response.ok || !response.body) {
        const errText = await response.text().catch(() => '');
        throw new Error(`Ollama 返回 HTTP ${response.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`);
      }

      if (!config.stream) {
        const json = (await response.json()) as any;
        if (json?.error) {
          throw new Error(`Ollama 返回错误：${String(json.error)}`);
        }
        const text = typeof json?.message?.content === 'string' ? json.message.content : '';
        const thinking = typeof json?.message?.thinking === 'string' ? json.message.thinking : '';
        if (thinking) thinkingChars += thinking.length;
        if (text) emitDelta(text);
        finalizeStream();
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const rawLine of lines) {
          handleOllamaLine(rawLine);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        handleOllamaLine(buffer);
      }
      finalizeStream();
      return;
    }

    // OpenAI-compatible local / self-hosted endpoint
    const baseUrl = sanitizeBaseUrl(config.baseUrl);
    targetEndpoint = buildOpenAiEndpoint(baseUrl, '/chat/completions');
    console.log(`[${formatLogTime()}] [AI] explain start provider=openai_compatible model=${config.model} endpoint=${targetEndpoint} mode=${mode} stream=${config.stream}`);

    const response = await fetch(targetEndpoint, {
      method: 'POST',
      headers: getLocalAuthHeaders(),
      body: JSON.stringify({
        model: config.model,
        stream: config.stream,
        temperature: config.temperature,
        max_tokens: config.maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      }),
      signal: upstreamAbort.signal,
    });

    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => '');
      throw new Error(`模型服务返回 HTTP ${response.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`);
    }

    if (!config.stream) {
      const json = (await response.json()) as any;
      if (json?.error) {
        const errMsg = typeof json.error === 'string' ? json.error : json.error?.message || JSON.stringify(json.error);
        throw new Error(`模型服务返回错误：${errMsg}`);
      }
      const text = typeof json?.choices?.[0]?.message?.content === 'string' ? json.choices[0].message.content : '';
      const reasoning = typeof json?.choices?.[0]?.message?.reasoning_content === 'string' ? json.choices[0].message.reasoning_content : '';
      if (reasoning) thinkingChars += reasoning.length;
      if (text) emitDelta(text);
      finalizeStream();
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n');
      buffer = parts.pop() || '';
      for (const rawLine of parts) {
        handleOpenAiLine(rawLine);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      handleOpenAiLine(buffer);
    }
    finalizeStream();
  } catch (err: unknown) {
    if (clientClosed) {
      console.log(`[${formatLogTime()}] [AI] request cancelled by client provider=${config.provider} model=${config.model} elapsed=${Date.now() - startedAt}ms`);
      return;
    }
    const rawMsg = err instanceof Error ? err.message : '调用 AI 分析服务失败，请稍后重试。';
    const friendly = timedOut
      ? explainLocalFetchError(new Error('timeout'), targetEndpoint)
      : config.provider === 'gemini' && rawMsg.includes('GEMINI_API_KEY')
      ? '服务端尚未配置 GEMINI_API_KEY。可在 .env 中配置后重启服务，或前往「AI 模型配置」切换为本地 Ollama / OpenAI 兼容模型。'
      : config.provider !== 'gemini'
      ? explainLocalFetchError(err, targetEndpoint)
      : rawMsg;
    console.warn(`[${formatLogTime()}] [AI] explain error provider=${config.provider} model=${config.model} endpoint=${targetEndpoint} elapsed=${Date.now() - startedAt}ms: ${friendly}`);
    sendEvent({ type: 'error', message: friendly });
  } finally {
    clearTimeout(timeoutTimer);
    if (!res.writableEnded) {
      res.end();
    }
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });

    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* vite HMR websocket disabled in preview environment */'
          )
          .replace(
            'wsTransport.send(data);',
            '/* vite HMR websocket send disabled */'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch {
        next();
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CodeLens server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
