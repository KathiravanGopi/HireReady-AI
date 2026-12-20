import 'dotenv/config';
import cors from 'cors';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { extractText, getDocumentProxy } from 'unpdf';
import { chunkText, demoReply } from './demo.js';
import { runLlmAnalysis } from './analysis.js';
import { analyzeDeterministic, extractSkills } from './skills.js';
import { findProvider, getProviders } from './providers.js';

const app = express();
const port = Number(process.env.PORT || 8787);

const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error('Origin not allowed by CORS'));
    },
  }),
);
app.use(express.json({ limit: '2mb' }));

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ChatRequestBody {
  provider?: string;
  model?: string;
  messages?: ChatMessage[];
  systemPrompt?: string;
  temperature?: number;
}

app.get('/api/health', (_req, res) => {
  const providers = getProviders();
  res.json({
    ok: true,
    service: 'hireready-ai-backend',
    providers: providers.map((p) => ({ id: p.id, configured: p.configured })),
    demoMode: !providers.some((p) => p.id !== 'demo' && p.configured),
  });
});

app.get('/api/models', async (_req, res) => {
  const providers = getProviders();
  const result = providers.map((p) => ({
    id: p.id,
    label: p.label,
    description: p.description,
    configured: p.configured,
    models: p.models,
    chatDefaultModelId: p.chatDefaultModelId,
  }));
  res.json({ providers: result });
});



const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) cb(null, true);
    else cb(new Error('Only PDF resumes are supported.'));
  },
});

/** Parse a resume PDF in memory. The file is never written to disk or stored. */
app.post('/api/parse-resume', upload.single('resume'), async (req: Request, res: Response) => {
  if (!req.file) {
    return res.status(400).json({ error: { code: 'no_file', message: 'Attach a PDF resume file.' } });
  }
  try {
    const pdf = await getDocumentProxy(new Uint8Array(req.file.buffer));
    const { text, totalPages } = await extractText(pdf, { mergePages: true });
    const rawText = text as unknown as string | string[];
    const cleaned = (typeof rawText === 'string' ? rawText : rawText.join('\n')).replace(/\n{3,}/g, '\n\n').trim();
    if (cleaned.length < 80) {
      return res.status(422).json({
        error: {
          code: 'pdf_no_text',
          message: 'Could not extract readable text from that PDF (it may be a scanned image). Paste your resume text instead.',
        },
      });
    }
    return res.json({ text: cleaned.slice(0, 30000), pages: totalPages, characters: cleaned.length });
  } catch (err) {
    console.error('[parse-resume] error', err);
    return res.status(422).json({
      error: { code: 'pdf_parse_failed', message: 'That PDF could not be read. Try another file, or paste your resume text.' },
    });
  }
});

interface AnalyzeRequestBody {
  resumeText?: string;
  jobDescription?: string;
  provider?: string;
  model?: string;
}

app.post('/api/analyze', async (req: Request, res: Response) => {
  const body = req.body as AnalyzeRequestBody;
  const resumeText = typeof body.resumeText === 'string' ? body.resumeText.trim() : '';
  const jobDescription = typeof body.jobDescription === 'string' ? body.jobDescription.trim() : '';
  if (resumeText.length < 120) {
    return res.status(400).json({ error: { code: 'resume_too_short', message: 'Add your full resume text (or upload a PDF) before analysing.' } });
  }
  if (jobDescription.length < 80) {
    return res.status(400).json({ error: { code: 'jd_too_short', message: 'Paste the full job description before analysing.' } });
  }
  // Plain JSON for API clients; SSE progress when the web UI asks for it
  // (Accept: text/event-stream) so each analysis stage reports real counts
  // as it completes instead of the frontend guessing with a timer.
  const wantsStream = (req.headers.accept ?? '').includes('text/event-stream');
  if (!wantsStream) {
    try {
      const deterministic = analyzeDeterministic(resumeText, jobDescription);
      const { analysis, meta } = await runLlmAnalysis(resumeText, jobDescription, deterministic, body.provider, body.model);
      return res.json({ deterministic, analysis, meta, analyzedAt: new Date().toISOString() });
    } catch (err) {
      console.error('[analyze] error', err);
      return res.status(500).json({ error: { code: 'analyze_failed', message: 'Analysis failed. Please try again.' } });
    }
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  let closed = false;
  res.on('close', () => { closed = true; });

  const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
  // Brief pacing so each completed stage is readable in the UI; the work
  // itself is real and the final stage waits for the model/demo analysis.
  const pace = () => sleep(430);
  let step = 0;
  const progress = (status: 'active' | 'done', detail?: string) => {
    if (!closed) sendEvent(res, 'progress', { step, status, detail });
  };

  try {
    step = 0; progress('active');
    await pace();
    progress('done', `${words(resumeText)} words read`);

    step = 1; progress('active');
    const resumeSkills = extractSkills(resumeText);
    await pace();
    progress('done', `${resumeSkills.length} skills found, with evidence`);

    step = 2; progress('active');
    await pace();
    progress('done', `${words(jobDescription)} words read`);

    step = 3; progress('active');
    const deterministic = analyzeDeterministic(resumeText, jobDescription);
    await pace();
    progress('done', `${deterministic.matched.length} matched · ${deterministic.missing.length} missing of ${deterministic.jdSkillCount} asked for`);

    step = 4; progress('active');
    await pace();
    progress('done', deterministic.score === null ? 'No score — no JD skills detected' : `Score ${deterministic.score}% · computed in code`);

    step = 5; progress('active');
    const { analysis, meta } = await runLlmAnalysis(resumeText, jobDescription, deterministic, body.provider, body.model);
    progress('done', meta.mode === 'demo' ? 'Demo analysis written' : `Written by ${meta.model}`);
    if (!closed) {
      sendEvent(res, 'result', { deterministic, analysis, meta, analyzedAt: new Date().toISOString() });
      res.end();
    }
  } catch (err) {
    console.error('[analyze] error', err);
    if (!closed) {
      sendEvent(res, 'error', { code: 'analyze_failed', message: 'Analysis failed at this step. Please try again.', step });
      res.end();
    }
  }
});

function sendEvent(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

app.post('/api/chat', async (req: Request, res: Response) => {
  const body = req.body as ChatRequestBody;
  const providerId = body.provider || 'demo';
  const provider = findProvider(providerId);

  if (!provider) {
    return res.status(400).json({ error: { code: 'unknown_provider', message: `Unknown provider "${providerId}".` } });
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return res.status(400).json({ error: { code: 'invalid_messages', message: 'Send at least one message.' } });
  }
  const messages = body.messages
    .filter((m) => m && ['user', 'assistant', 'system'].includes(m.role) && typeof m.content === 'string')
    .slice(-40);
  if (!messages.some((m) => m.role === 'user')) {
    return res.status(400).json({ error: { code: 'invalid_messages', message: 'Send at least one user message.' } });
  }
  const model = body.model || provider.chatDefaultModelId || provider.models[0]?.id;
  if (!model || !provider.models.some((m) => m.id === model)) {
    return res.status(400).json({ error: { code: 'unknown_model', message: `Model "${model}" is not available for ${provider.label}.` } });
  }
  if (!provider.configured) {
    return res.status(503).json({
      error: {
        code: 'provider_not_configured',
        message: `${provider.label} is not configured yet. Add its API key to backend/.env and restart the backend, or use Demo mode.`,
      },
    });
  }

  const temperature = clampTemperature(body.temperature);
  const systemPrompt = typeof body.systemPrompt === 'string' ? body.systemPrompt.slice(0, 14000) : undefined;
  const upstreamMessages: ChatMessage[] = [
    ...(systemPrompt ? [{ role: 'system' as const, content: systemPrompt }] : []),
    ...messages.filter((m) => m.role !== 'system'),
  ];

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let closed = false;
  // NB: req 'close' fires as soon as the request body is consumed in
  // Express/Node — listen on the response instead to detect disconnects.
  res.on('close', () => {
    closed = true;
  });

  try {
    if (provider.id === 'demo') {
      const text = demoReply(upstreamMessages, systemPrompt);
      for (const chunk of chunkText(text)) {
        if (closed) return;
        sendEvent(res, 'delta', { content: chunk });
        await sleep(18);
      }
      sendEvent(res, 'done', { provider: provider.id, model });
      return res.end();
    }

    const controller = new AbortController();
    res.on('close', () => controller.abort());

    const upstream = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
        ...provider.extraHeaders,
      },
      body: JSON.stringify({ model, messages: upstreamMessages, temperature, stream: true }),
    });

    if (!upstream.ok || !upstream.body) {
      const detail = await upstream.text().catch(() => '');
      const friendly = friendlyUpstreamError(upstream.status, provider.label);
      console.error(`[chat] ${provider.id} upstream ${upstream.status}: ${detail.slice(0, 300)}`);
      sendEvent(res, 'error', { code: friendly.code, message: friendly.message });
      return res.end();
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done || closed) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const content = parsed.choices?.[0]?.delta?.content;
          if (content) sendEvent(res, 'delta', { content });
        } catch {
          // Ignore keep-alive / partial frames from upstream.
        }
      }
    }
    if (!closed) {
      sendEvent(res, 'done', { provider: provider.id, model });
      res.end();
    }
  } catch (err) {
    if (closed) return;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    if (!isAbort) console.error('[chat] error', err);
    sendEvent(res, 'error', {
      code: 'network_error',
      message: `Could not reach ${provider.label}. Check your connection, then try again.`,
    });
    res.end();
  }
});

function friendlyUpstreamError(status: number, label: string): { code: string; message: string } {
  if (status === 401 || status === 403)
    return { code: 'invalid_key', message: `${label} rejected the API key. Check the key in backend/.env and restart the backend.` };
  if (status === 429)
    return { code: 'rate_limited', message: `${label} rate limit reached. Wait a moment, or switch to a smaller model.` };
  if (status === 404)
    return { code: 'model_not_found', message: `That model was not found on ${label}. Pick another model from the list.` };
  return { code: 'upstream_error', message: `${label} returned an error (${status}). Please try again.` };
}

function clampTemperature(value: unknown): number {
  const n = typeof value === 'number' ? value : 0.7;
  return Math.min(2, Math.max(0, n));
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

app.use((_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Not found.' } }));

export default app;

// Local / Render: run as a normal server. On Vercel the exported app is
// invoked as a serverless function instead (see backend/vercel.json).
if (!process.env.VERCEL) {
  app.listen(port, () => {
  const configured = getProviders()
    .filter((p) => p.configured)
    .map((p) => p.id)
    .join(', ');
  console.log(`HireReady AI backend listening on http://localhost:${port}`);
    console.log(`Configured providers: ${configured || 'demo only'}`);
  });
}
