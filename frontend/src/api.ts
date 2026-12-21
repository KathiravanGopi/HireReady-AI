import type { AnalysisProgress, AnalysisResult } from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

/** Backend status only — users don't choose a model; the backend decides. */
export async function fetchStatus(): Promise<{ demoMode: boolean }> {
  const res = await fetch(`${API_BASE}/api/health`);
  if (!res.ok) throw new Error(`Backend returned ${res.status}`);
  const data = (await res.json()) as { demoMode?: boolean };
  return { demoMode: Boolean(data.demoMode) };
}

export interface StreamChatOptions {
  systemPrompt: string;
  temperature: number;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal: AbortSignal;
  onDelta: (chunk: string) => void;
}

export class ChatError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Streams a chat reply; resolves with the model that actually answered. */
export async function streamChat(options: StreamChatOptions): Promise<{ provider?: string; model?: string }> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: options.signal,
      body: JSON.stringify({
        systemPrompt: options.systemPrompt,
        temperature: options.temperature,
        messages: options.messages,
      }),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ChatError(
      'backend_unreachable',
      'Could not reach the backend. Make sure it is running (npm run dev in the backend folder), then try again.',
    );
  }

  if (!res.ok) {
    let message = `Request failed (${res.status}). Please try again.`;
    let code = 'request_failed';
    try {
      const data = (await res.json()) as { error?: { code?: string; message?: string } };
      if (data.error?.message) message = data.error.message;
      if (data.error?.code) code = data.error.code;
    } catch {
      // keep friendly default
    }
    throw new ChatError(code, message);
  }

  if (!res.body) throw new ChatError('no_stream', 'The server did not return a stream. Please try again.');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let answeredBy: { provider?: string; model?: string } = {};

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      let event = 'message';
      let data = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      try {
        const parsed = JSON.parse(data) as { content?: string; code?: string; message?: string; provider?: string; model?: string };
        if (event === 'delta' && parsed.content) options.onDelta(parsed.content);
        if (event === 'done') answeredBy = { provider: parsed.provider, model: parsed.model };
        if (event === 'error') throw new ChatError(parsed.code || 'stream_error', parsed.message || 'Something went wrong.');
      } catch (err) {
        if (err instanceof ChatError) throw err;
        // ignore malformed frames
      }
    }
  }
  return answeredBy;
}

async function errorFromResponse(res: Response, fallback: string): Promise<ChatError> {
  let message = fallback;
  let code = 'request_failed';
  try {
    const data = (await res.json()) as { error?: { code?: string; message?: string } };
    if (data.error?.message) message = data.error.message;
    if (data.error?.code) code = data.error.code;
  } catch { /* keep fallback */ }
  return new ChatError(code, message);
}

export async function parseResumePdf(file: File): Promise<{ text: string; pages: number }> {
  const form = new FormData();
  form.append('resume', file);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/parse-resume`, { method: 'POST', body: form });
  } catch {
    throw new ChatError('backend_unreachable', 'Could not reach the backend. Make sure it is running, then try again.');
  }
  if (!res.ok) throw await errorFromResponse(res, 'That PDF could not be read. Paste your resume text instead.');
  return (await res.json()) as { text: string; pages: number };
}

export class AnalysisError extends ChatError {
  step: number;
  constructor(code: string, message: string, step: number) {
    super(code, message);
    this.step = step;
  }
}

/**
 * Analyse with real stage progress: the backend streams SSE `progress`
 * events (with actual word/skill counts) as each stage completes, then a
 * final `result` event. Resolves only when the result arrives.
 */
export async function analyzeResume(
  input: { resumeText: string; jobDescription: string },
  onProgress?: (p: AnalysisProgress) => void,
): Promise<AnalysisResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(input),
    });
  } catch {
    throw new AnalysisError('backend_unreachable', 'Could not reach the backend. Make sure it is running, then try again.', 0);
  }
  if (!res.ok) {
    const err = await errorFromResponse(res, 'Analysis failed. Please try again.');
    throw new AnalysisError(err.code, err.message, 0);
  }
  if (!res.body) throw new AnalysisError('no_stream', 'The server did not return a stream. Please try again.', 0);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result: AnalysisResult | null = null;

  const handleFrame = (frame: string) => {
    let event = 'message';
    let data = '';
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) return;
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(data) as Record<string, unknown>; } catch { return; }
    if (event === 'progress') onProgress?.(parsed as unknown as AnalysisProgress);
    else if (event === 'result') result = parsed as unknown as AnalysisResult;
    else if (event === 'error') {
      throw new AnalysisError(
        String(parsed.code || 'analyze_failed'),
        String(parsed.message || 'Analysis failed. Please try again.'),
        typeof parsed.step === 'number' ? parsed.step : 0,
      );
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) handleFrame(frame);
  }
  if (buffer.trim()) handleFrame(buffer); // final frame without trailing blank line
  if (!result) throw new AnalysisError('no_result', 'The analysis ended without a result. Please try again.', 5);
  return result;
}
