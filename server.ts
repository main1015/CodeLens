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

function buildExplainPrompt(body: Record<string, any>): { system: string; prompt: string } {
  const system = [
    '你是一位资深的软件架构师与代码静态分析专家。',
    '请始终使用简体中文，以清晰、克制、工程化的语气回答，不要寒暄。',
    '输出使用简洁的 Markdown（### 小标题、无序列表、少量行内代码 `name`），严禁编造输入中不存在的文件名或函数名。',
    '结构尽量控制在 300~550 字以内，直击要点并给出可落地的重构建议。',
  ].join('\n');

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

  return {
    system,
    prompt: `请用中文简要介绍项目「${projectName}」的代码分析视角与关注重点。`,
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', hasGeminiKey: Boolean(process.env.GEMINI_API_KEY) });
});

app.post('/api/explain', async (req, res) => {
  const { system, prompt } = buildExplainPrompt(req.body || {});

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (data: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const ai = getGeminiClient();
    const stream = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: system,
      generation_config: { thinking_level: 'low' },
      stream: true,
      store: false,
    });

    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
        sendEvent({ type: 'delta', text: event.delta.text });
      }
    }
    sendEvent({ type: 'done' });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '调用 AI 分析服务失败，请稍后重试。';
    const friendly = message.includes('GEMINI_API_KEY')
      ? '服务端尚未配置 GEMINI_API_KEY，请在 Settings > Secrets 面板中添加后重试。'
      : message;
    sendEvent({ type: 'error', message: friendly });
  } finally {
    res.end();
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
