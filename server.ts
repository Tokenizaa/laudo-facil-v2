import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  createAiAuthMiddleware,
  createSlidingWindowRateLimiter,
  safeParseJsonObject,
  type AiAuthContext,
} from './src/server/aiSecurity';
import { lookupAndGeocodeBrazilianAddress } from './src/server/geocodeService';
import {
  executeMarketSearch,
  executeMarketSearch,
  getBackgroundMarketSearch,
  listMarketProviderStatuses,
  startBackgroundMarketSearch,
} from './src/server/marketResearch';
import type { MarketSearchCriteria } from './src/types/domain';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const NVIDIA_CHAT_COMPLETIONS_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const NVIDIA_PRIMARY_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';

async function callNvidiaChatCompletion(params: {
  systemInstruction: string;
  input: string;
  jsonMode?: boolean;
}): Promise<string> {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) throw new Error('NVIDIA_API_KEY não configurada no ambiente do servidor.');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55_000);
  try {
    const response = await fetch(NVIDIA_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: NVIDIA_PRIMARY_MODEL,
        messages: [
          { role: 'system', content: params.systemInstruction },
          { role: 'user', content: params.input },
        ],
        temperature: 0.2,
        top_p: 0.95,
        max_tokens: 8192,
        stream: false,
        ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        chat_template_kwargs: { enable_thinking: false },
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 1000);
      throw new Error(`NVIDIA NIM HTTP ${response.status}: ${detail}`);
    }
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    const output = typeof content === 'string'
      ? content.trim()
      : Array.isArray(content)
        ? content.map((part) => part.text || '').join('').trim()
        : '';
    if (!output) throw new Error('NVIDIA NIM retornou resposta vazia.');
    return output;
  } finally {
    clearTimeout(timeout);
  }
}

const ENGINEERING_SYSTEM_INSTRUCTION = `
Você é o Assistente Técnico da plataforma BaseTécnica, especializado em apoio à organização documental e redação técnica para engenharia de avaliações (ABNT NBR 14653-1, 14653-2, 14653-3) e vistorias/perícias de engenharia (ABNT NBR 13752).

REGRAS INEGOCIÁVEIS:
1. Trabalhe EXCLUSIVAMENTE com os dados fornecidos pelo usuário nesta requisição.
2. NUNCA invente amostras de mercado, preços, coordenadas, áreas, medições, idades aparentes, datas ou resultados estatísticos.
3. NUNCA fabrique referências normativas, números de itens ou textos literais de normas ABNT. Se precisar citar norma, indique que o profissional deve conferir a edição vigente diretamente na fonte oficial.
4. NUNCA transforme hipóteses em constatações ou conclusões definitivas. Separe explicitamente "Constatação (fato informado)" de "Hipótese técnica (a verificar)".
5. NUNCA aprove laudos, declare conformidade normativa integral ou assuma responsabilidade técnica.
6. Responda sempre em português brasileiro técnico, objetivo, claro e revisável pelo profissional habilitado (CREA/CAU).
7. Ao final de qualquer sugestão de redação ou análise, lembre brevemente em uma linha que o texto requer revisão e validação do responsável técnico.
`.trim();

const aiAssistAuth = createAiAuthMiddleware({
  allowedRoles: ['admin', 'revisor', 'profissional', 'avaliador', 'perito'],
  limiter: createSlidingWindowRateLimiter({ maxRequests: 20, windowMs: 60_000 }),
});

const aiTemplateAuth = createAiAuthMiddleware({
  allowedRoles: ['admin'],
  limiter: createSlidingWindowRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
});

const marketSearchAuth = createAiAuthMiddleware({
  allowedRoles: ['admin', 'revisor', 'profissional', 'avaliador'],
  limiter: createSlidingWindowRateLimiter({ maxRequests: 15, windowMs: 60_000 }),
});

export async function createApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Health endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'basetecnica', timestamp: new Date().toISOString() });
  });

  // Technical AI assistant (strictly server-side, authenticated, org/RBAC-checked & rate-limited)
  app.post('/api/ai/assist', aiAssistAuth, async (req: Request, res: Response) => {
    try {
      const authCtx = res.locals.aiAuth as AiAuthContext | undefined;
      if (!authCtx) {
        res.status(401).json({ error: 'Contexto de autenticação ausente.' });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const task = typeof body.task === 'string' ? body.task : undefined;
      const context =
        body.context && typeof body.context === 'object' && !Array.isArray(body.context)
          ? (body.context as Record<string, unknown>)
          : undefined;
      const prompt = typeof body.prompt === 'string' ? body.prompt : undefined;

      if (!prompt || prompt.trim().length === 0) {
        res.status(400).json({ error: 'Informe uma solicitação para o assistente.' });
        return;
      }

      if (prompt.length > 6000) {
        res.status(400).json({ error: 'A solicitação excede o limite de 6.000 caracteres.' });
        return;
      }

      const allowedTasks: Record<string, string> = {
        redigir_descricao: 'Apoio à redação técnica da descrição do imóvel com base apenas nos dados informados.',
        organizar_amostras: 'Organização e verificação de inconsistências nos dados de mercado fornecidos (sem inventar amostras).',
        classificar_ocorrencia: 'Sugestão revisável de classificação de ocorrência/patologia mantendo distinção entre constatação e hipótese.',
        verificar_lacunas: 'Auditoria de informações ausentes e potenciais inconsistências documentais no trabalho informado.',
        rascunhar_conclusao: 'Apoio à estruturação de minuta de conclusão técnica sem emitir veredito definitivo.',
        livre: 'Apoio técnico contextualizado exclusivamente nos dados enviados.',
      };

      const taskLabel = allowedTasks[task ?? 'livre'] ?? allowedTasks.livre;
      const safeContext = context ? JSON.stringify(context).slice(0, 12000) : '{}';

      const output = await callNvidiaChatCompletion({
        systemInstruction: ENGINEERING_SYSTEM_INSTRUCTION,
        input: [
          `Tarefa solicitada: ${taskLabel}`,
          `Dados fornecidos pelo profissional (fonte exclusiva):\\n${safeContext}`,
          `Instrução do profissional:\\n${prompt.trim()}`,
        ].join('\\n\\n'),
      });
      if (!output) {
        res.status(502).json({ error: 'O assistente não retornou texto para a solicitação.' });
        return;
      }

      res.json({
        text: output,
        disclaimer: 'Sugestão gerada exclusivamente a partir dos dados informados. Revisão obrigatória do responsável técnico (CREA/CAU).',
      });
    } catch (error: unknown) {
      console.error('Erro em /api/ai/assist:', error);
      const message = error instanceof Error ? error.message : 'Erro ao processar solicitação de IA.';
      if (message.includes('API_KEY') || message.includes('NVIDIA_API_KEY') || message.includes('PERMISSION_DENIED')) {
        res.status(502).json({ error: 'Serviço de assistência indisponível. Verifique a configuração de credenciais no servidor.' });
        return;
      }
      res.status(500).json({ error: 'Não foi possível concluir a assistência técnica no momento.' });
    }
  });

  // Custom Template Blueprint Analyzer (admin-only, authenticated, org/RBAC-checked & rate-limited)
  app.post('/api/ai/analyze-template', aiTemplateAuth, async (req: Request, res: Response) => {
    try {
      const authCtx = res.locals.aiAuth as AiAuthContext | undefined;
      if (!authCtx) {
        res.status(401).json({ error: 'Contexto de autenticação ausente.' });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const rawText = typeof body.rawText === 'string' ? body.rawText : undefined;
      const documentName = typeof body.documentName === 'string' ? body.documentName : undefined;
      const targetModality = typeof body.targetModality === 'string' ? body.targetModality : undefined;

      if (!rawText || rawText.trim().length < 20) {
        res.status(400).json({ error: 'Cole ao menos 20 caracteres de texto extraído do documento para análise estrutural.' });
        return;
      }

      if (rawText.length > 24000) {
        res.status(400).json({ error: 'O texto enviado excede o limite de 24.000 caracteres.' });
        return;
      }

      const ai = getGeminiClient();
      const rawJson = await callNvidiaChatCompletion({
        systemInstruction:
          'Extraia a estrutura de capítulos e campos de um documento técnico enviado pelo usuário. NÃO invente cláusulas normativas nem altere o conteúdo técnico. Retorne somente um objeto JSON com suggestedName (string), sections (array de objetos com number, title, content e required opcional) e notes (string).',
        input: `Documento: ${String(documentName || 'Sem nome').slice(0, 120)}\\nModalidade alvo: ${String(targetModality || 'avaliacao_urbana').slice(0, 60)}\\n\\nTexto extraído:\\n${rawText.slice(0, 12000)}`,
        jsonMode: true,
      });
      const parsed = safeParseJsonObject(rawJson);
      if (!parsed || !Array.isArray(parsed.sections)) {
        res.status(502).json({ error: 'O serviço de IA retornou uma estrutura inválida. Tente novamente.' });
        return;
      }
      res.json({ proposal: parsed });
    } catch (error: unknown) {
      console.error('Erro em /api/ai/analyze-template:', error);
      const message = error instanceof Error ? error.message : '';
      if (message.includes('API_KEY') || message.includes('NVIDIA_API_KEY') || message.includes('PERMISSION_DENIED')) {
        res.status(502).json({ error: 'Serviço de análise indisponível. Verifique a configuração de credenciais no servidor.' });
        return;
      }
      res.status(500).json({ error: 'Falha ao analisar estrutura do documento.' });
    }
  });

  // Automated Market Research — provider status (authenticated, never exposes API keys)
  app.post('/api/market/providers', marketSearchAuth, async (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const city = typeof body.city === 'string' ? body.city.slice(0, 100) : undefined;
    const state = typeof body.state === 'string' ? body.state.slice(0, 10) : undefined;
    res.json({ providers: listMarketProviderStatuses(city, state) });
  });

  // Automated Market Research — real provider execution (no fake data, no unauthorized scraping)
  app.post('/api/market/search', marketSearchAuth, async (req: Request, res: Response) => {
    try {
      const authCtx = res.locals.aiAuth as AiAuthContext | undefined;
      if (!authCtx) {
        res.status(401).json({ error: 'Contexto de autenticação ausente.' });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const rawCrit =
        body.criteria && typeof body.criteria === 'object' && !Array.isArray(body.criteria)
          ? (body.criteria as Record<string, unknown>)
          : null;

      if (!rawCrit) {
        res.status(400).json({ error: 'Informe os critérios de pesquisa (criteria).' });
        return;
      }

      const city = typeof rawCrit.city === 'string' ? rawCrit.city.trim().slice(0, 100) : '';
      const state = typeof rawCrit.state === 'string' ? rawCrit.state.trim().toUpperCase().slice(0, 10) : '';
      const propertyType = typeof rawCrit.propertyType === 'string' ? rawCrit.propertyType.trim().slice(0, 80) : '';
      if (!city || !propertyType) {
        res.status(400).json({ error: 'Município e tipologia do imóvel são obrigatórios para pesquisa de mercado.' });
        return;
      }

      const numOpt = (v: unknown): number | undefined => {
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        return undefined;
      };

      const criteria: MarketSearchCriteria = {
        propertyCategory: rawCrit.propertyCategory === 'rural' ? 'rural' : 'urbano',
        propertyType,
        city,
        state,
        neighborhood: typeof rawCrit.neighborhood === 'string' ? rawCrit.neighborhood.trim().slice(0, 120) : undefined,
        latitude: numOpt(rawCrit.latitude),
        longitude: numOpt(rawCrit.longitude),
        radiusKm: Math.max(0.5, Math.min(200, numOpt(rawCrit.radiusKm) ?? 2)),
        targetArea: numOpt(rawCrit.targetArea),
        minArea: numOpt(rawCrit.minArea),
        maxArea: numOpt(rawCrit.maxArea),
        bedrooms: numOpt(rawCrit.bedrooms),
        bathrooms: numOpt(rawCrit.bathrooms),
        parkingSpaces: numOpt(rawCrit.parkingSpaces),
        constructiveStandard:
          typeof rawCrit.constructiveStandard === 'string' ? rawCrit.constructiveStandard.slice(0, 60) : undefined,
        maxAgeMonths: Math.max(1, Math.min(60, Math.round(numOpt(rawCrit.maxAgeMonths) ?? 12))),
        minSamples: Math.max(3, Math.min(50, Math.round(numOpt(rawCrit.minSamples) ?? 6))),
        transactionFilter:
          rawCrit.transactionFilter === 'oferta' || rawCrit.transactionFilter === 'transacao'
            ? rawCrit.transactionFilter
            : 'todos',
        allowControlledRelaxation: rawCrit.allowControlledRelaxation !== false,
      };

      const result = await executeMarketSearch(criteria);
      res.json(result);
    } catch (error: unknown) {
      console.error('Erro em /api/market/search:', error);
      res.status(500).json({ error: 'Não foi possível executar a pesquisa automatizada de mercado.' });
    }
  });

  // Free Brazilian address normalization & geocoding (ViaCEP, BrasilAPI, IBGE, Nominatim)
  app.post('/api/geocode/lookup', marketSearchAuth, async (req: Request, res: Response) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const result = await lookupAndGeocodeBrazilianAddress({
        zipCode: typeof body.zipCode === 'string' ? body.zipCode.slice(0, 20) : undefined,
        street: typeof body.street === 'string' ? body.street.slice(0, 180) : undefined,
        streetNumber: typeof body.streetNumber === 'string' ? body.streetNumber.slice(0, 30) : undefined,
        neighborhood: typeof body.neighborhood === 'string' ? body.neighborhood.slice(0, 120) : undefined,
        city: typeof body.city === 'string' ? body.city.slice(0, 100) : undefined,
        state: typeof body.state === 'string' ? body.state.slice(0, 10) : undefined,
      });
      res.json(result);
    } catch (error: unknown) {
      console.error('Erro em /api/geocode/lookup:', error);
      res.status(500).json({ error: 'Não foi possível normalizar ou localizar o endereço neste momento.' });
    }
  });

  // Asynchronous background market research triggered automatically after property save (202 Accepted)
  app.post('/api/market/auto-search', marketSearchAuth, async (req: Request, res: Response) => {
    try {
      const authCtx = res.locals.aiAuth as AiAuthContext | undefined;
      if (!authCtx) {
        res.status(401).json({ error: 'Contexto de autenticação ausente.' });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const propertyId = typeof body.propertyId === 'string' ? body.propertyId.trim().slice(0, 128) : '';
      const rawCrit =
        body.criteria && typeof body.criteria === 'object' && !Array.isArray(body.criteria)
          ? (body.criteria as Record<string, unknown>)
          : null;
      if (!propertyId || !rawCrit) {
        res.status(400).json({ error: 'propertyId e criteria são obrigatórios.' });
        return;
      }
      const city = typeof rawCrit.city === 'string' ? rawCrit.city.trim().slice(0, 100) : '';
      const state = typeof rawCrit.state === 'string' ? rawCrit.state.trim().toUpperCase().slice(0, 10) : '';
      const propertyType = typeof rawCrit.propertyType === 'string' ? rawCrit.propertyType.trim().slice(0, 80) : 'Apartamento';
      if (!city) {
        res.status(400).json({ error: 'Município é obrigatório para iniciar a pesquisa automática.' });
        return;
      }
      const numOpt = (v: unknown): number | undefined =>
        typeof v === 'number' && Number.isFinite(v) ? v : undefined;

      const criteria: MarketSearchCriteria = {
        propertyCategory: rawCrit.propertyCategory === 'rural' ? 'rural' : 'urbano',
        propertyType,
        city,
        state,
        neighborhood: typeof rawCrit.neighborhood === 'string' ? rawCrit.neighborhood.trim().slice(0, 120) : undefined,
        latitude: numOpt(rawCrit.latitude),
        longitude: numOpt(rawCrit.longitude),
        radiusKm: Math.max(0.5, Math.min(200, numOpt(rawCrit.radiusKm) ?? 2)),
        targetArea: numOpt(rawCrit.targetArea),
        minArea: numOpt(rawCrit.minArea),
        maxArea: numOpt(rawCrit.maxArea),
        bedrooms: numOpt(rawCrit.bedrooms),
        bathrooms: numOpt(rawCrit.bathrooms),
        parkingSpaces: numOpt(rawCrit.parkingSpaces),
        constructiveStandard:
          typeof rawCrit.constructiveStandard === 'string' ? rawCrit.constructiveStandard.slice(0, 60) : undefined,
        maxAgeMonths: Math.max(1, Math.min(60, Math.round(numOpt(rawCrit.maxAgeMonths) ?? 12))),
        minSamples: Math.max(3, Math.min(50, Math.round(numOpt(rawCrit.minSamples) ?? 6))),
        transactionFilter:
          rawCrit.transactionFilter === 'oferta' || rawCrit.transactionFilter === 'transacao'
            ? rawCrit.transactionFilter
            : 'todos',
        allowControlledRelaxation: rawCrit.allowControlledRelaxation !== false,
      };

      const triggerReason =
        body.triggerReason === 'atualizacao_cadastral' ||
        body.triggerReason === 'manual' ||
        body.triggerReason === 'retomada'
          ? body.triggerReason
          : 'cadastro_inicial';

      // Vercel Functions are request-scoped: do not launch fire-and-forget work in process memory.
      // Complete the bounded research within this request and return its result for client-side Firestore persistence.
      const startedAtIso = new Date().toISOString();
      const result = await executeMarketSearch(criteria);
      const finishedAtIso = new Date().toISOString();
      res.status(200).json({
        runId: `prun_${result.searchId}`,
        propertyId,
        status: result.lifecycleStatus,
        startedAtIso,
        finishedAtIso,
        result,
      });
    } catch (error: unknown) {
      console.error('Erro em /api/market/auto-search:', error);
      res.status(500).json({ error: 'Falha ao iniciar pesquisa automática em segundo plano.' });
    }
  });

  app.post('/api/market/auto-search/status', marketSearchAuth, async (req: Request, res: Response) => {
    const authCtx = res.locals.aiAuth as AiAuthContext | undefined;
    if (!authCtx) {
      res.status(401).json({ error: 'Contexto de autenticação ausente.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const runId = typeof body.runId === 'string' ? body.runId.trim().slice(0, 128) : '';
    if (!runId) {
      res.status(400).json({ error: 'Informe runId.' });
      return;
    }
    const state = getBackgroundMarketSearch(runId, authCtx.orgId);
    if (!state) {
      res.status(404).json({ error: 'Execução de pesquisa não encontrada ou sem acesso.' });
      return;
    }
    res.json({
      runId: state.runId,
      propertyId: state.propertyId,
      status: state.status,
      startedAtIso: state.startedAtIso,
      finishedAtIso: state.finishedAtIso,
      result: state.result,
      errorMessage: state.errorMessage,
    });
  });

  if (!isProduction) {
    process.env.DISABLE_HMR = 'true';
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

    // Vite 8 middlewareMode still emits /@vite/client that tries ws://host:24678 even when hmr/ws are false.
    // Serve a WebSocket-free client shim preserving style injection and HMR context APIs.
    const viteClientShim = `
const sheetsMap = new Map();

export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}

export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}

export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const search = (url.match(/\\?([^#]*)/) || [])[1] || '';
  const hash = (url.match(/(#.*)$/) || [])[1] || '';
  return \`\${pathname}?\${queryToInject}\${search ? '&' + search : ''}\${hash}\`;
}

export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}

export class ErrorOverlay {}
`.trim();

    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(viteClientShim);
    });

    app.use(vite.middlewares);
  } else if (!process.env.VERCEL) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((req: Request, res: Response, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  return app;
}

// Local development / standalone Node server. Vercel imports createApp through api/[...path].ts.
const isDirectExecution =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;

if (isDirectExecution && process.env.VERCEL !== '1') {
  createApp()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`BaseTécnica server listening on http://0.0.0.0:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
