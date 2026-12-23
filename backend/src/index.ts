import 'dotenv/config';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { extractText, getDocumentProxy } from 'unpdf';
import { chunkText, demoReply } from './demo.js';
import { runLlmAnalysis } from './analysis.js';
import { analyzeDeterministic, extractSkills } from './skills.js';
import { analysisTargets, chatTargets, getProviders, isDemoMode } from './providers.js';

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

/**
 * Per-IP rate limit for the unauthenticated endpoints that spend LLM
 * quota (or parse uploads). In-memory and per-instance: on Vercel each
 * warm instance counts separately, so this stops casual abuse and
 * runaway scripts, not a distributed attack. Move to a shared store
 * (e.g. Upstash) if real abuse shows up. No new dependency on purpose.
 */
function rateLimit(maxPerHour: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.socket.remoteAddress ||
      'unknown';
    const now = Date.now();
    const windowStart = now - 60 * 60 * 1000;
    const recent = (hits.get(ip) ?? []).filter((t) => t > windowStart);
    if (recent.length >= maxPerHour) {
      const retryAfterSec = Math.max(1, Math.ceil(((recent[0] ?? now) + 60 * 60 * 1000 - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: {
          code: 'rate_limited',
          message: 'Too many requests from this connection. Please wait a while and try again.',
        },
      });
    }
    recent.push(now);
    hits.set(ip, recent);
    // Opportunistic cleanup so the map cannot grow without bound.
    if (hits.size > 5000) {
      for (const [key, times] of hits) {
        if (times.every((t) => t <= windowStart)) hits.delete(key);
      }
    }
    return next();
  };
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ChatRequestBody {
  /** @deprecated Ignored — the backend decides the model hierarchy. Kept
   *  in the type so older clients sending these fields don't break. */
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
    demoMode: isDemoMode(providers),
  });
});

/**
 * Read-only view of the backend-decided model hierarchy (never exposes
 * keys). There is no user model choice: analysis and chat walk these
 * lists in order and fall back to the demo responder/template.
 */
app.get('/api/models', async (_req, res) => {
  const providers = getProviders();
  const describe = (targets: ReturnType<typeof analysisTargets>) =>
    targets.map((t) => ({ provider: t.provider.id, model: t.model, label: t.label }));
  res.json({
    demoMode: isDemoMode(providers),
    analysis: describe(analysisTargets(providers)),
    chat: describe(chatTargets(providers)),
    fallback: 'demo',
  });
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
app.post('/api/parse-resume', rateLimit(20), upload.single('resume'), async (req: Request, res: Response) => {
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
  /** @deprecated Ignored — the backend decides the model hierarchy. */
  provider?: string;
  model?: string;
}

app.post('/api/analyze', rateLimit(10), async (req: Request, res: Response) => {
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
      const { analysis, meta } = await runLlmAnalysis(resumeText, jobDescription, deterministic);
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
    const { analysis, meta } = await runLlmAnalysis(resumeText, jobDescription, deterministic);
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

app.post('/api/chat', rateLimit(30), async (req: Request, res: Response) => {
  const body = req.body as ChatRequestBody;
  // body.provider / body.model are intentionally ignored: users don't
  // choose models, the backend walks its chat hierarchy (providers.ts).
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return res.status(400).json({ error: { code: 'invalid_messages', message: 'Send at least one message.' } });
  }
  const messages = body.messages
    .filter((m) => m && ['user', 'assistant', 'system'].includes(m.role) && typeof m.content === 'string')
    .slice(-40);
  if (!messages.some((m) => m.role === 'user')) {
    return res.status(400).json({ error: { code: 'invalid_messages', message: 'Send at least one user message.' } });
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

  // Chat hierarchy: GPT-OSS 20B → 120B → Nemotron Lightning → GLM → demo.
  // Fallback only happens before any text reaches the client; once a
  // model has started answering, switching would duplicate content.
  for (const target of chatTargets()) {
    if (closed) return;
    const { provider, model } = target;
    const controller = new AbortController();
    const onClose = () => controller.abort();
    res.on('close', onClose);
    // Bound the wait for the upstream to start responding; streaming
    // itself is not timed out once tokens are flowing.
    const headerTimer = setTimeout(() => controller.abort(), CHAT_HEADER_TIMEOUT_MS);
    let emitted = false;
    try {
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
      clearTimeout(headerTimer);

      if (!upstream.ok || !upstream.body) {
        const detail = await upstream.text().catch(() => '');
        console.error(`[chat] ${provider.id}/${model} upstream ${upstream.status}: ${detail.slice(0, 300)}`);
        continue; // try the next model in the hierarchy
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
            if (content) {
              emitted = true;
              sendEvent(res, 'delta', { content });
            }
          } catch {
            // Ignore keep-alive / partial frames from upstream.
          }
        }
      }
      if (closed) return;
      if (emitted) {
        sendEvent(res, 'done', { provider: provider.id, model: target.label });
        return res.end();
      }
      console.error(`[chat] ${provider.id}/${model} returned an empty stream; falling back`);
      // empty stream — fall through to the next model
    } catch (err) {
      clearTimeout(headerTimer);
      if (closed) return;
      console.error(`[chat] ${provider.id}/${model} failed${emitted ? ' mid-stream' : ''}`, err);
      if (emitted) {
        sendEvent(res, 'error', {
          code: 'network_error',
          message: 'The connection dropped mid-answer. Please try again.',
        });
        return res.end();
      }
      // nothing sent yet — try the next model in the hierarchy
    } finally {
      res.off('close', onClose);
    }
  }

  // Every live model failed (or none is configured): demo responder.
  if (closed) return;
  const text = demoReply(upstreamMessages, systemPrompt);
  for (const chunk of chunkText(text)) {
    if (closed) return;
    sendEvent(res, 'delta', { content: chunk });
    await sleep(18);
  }
  sendEvent(res, 'done', { provider: 'demo', model: 'Demo responder (not a real model)' });
  return res.end();
});

const CHAT_HEADER_TIMEOUT_MS = 30_000;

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
