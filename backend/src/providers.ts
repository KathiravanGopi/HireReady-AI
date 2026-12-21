export interface ProviderModel {
  id: string;
  label: string;
}

export interface Provider {
  id: string;
  label: string;
  description: string;
  baseUrl: string;
  apiKey?: string;
  configured: boolean;
  models: ProviderModel[];
  extraHeaders?: Record<string, string>;
}

/** One concrete model the backend may call, in hierarchy order. */
export interface ModelTarget {
  provider: Provider;
  model: string;
  label: string;
}

function modelList(envValue: string | undefined, defaults: ProviderModel[]): ProviderModel[] {
  if (!envValue?.trim()) return defaults;
  return envValue
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .map((id) => ({ id, label: id }));
}

/**
 * Providers and their model slots. Users never choose a model — the
 * backend walks a fixed hierarchy (see analysisTargets/chatTargets).
 *
 * Model order inside each provider is meaningful because the hierarchy
 * picks by slot, so the *_MODELS env overrides keep working:
 *   GROQ_MODELS       = "<analysis primary>,<fast fallback>"
 *   NVIDIA_MODELS     = "<nemotron fallback>[,...]" (first entry is used)
 *   OPENROUTER_MODELS = "<first free model>,<second free model>"
 *
 * NVIDIA Nemotron 3 Ultra is deliberately NOT in the default list: its
 * free endpoint was degraded/slow in testing, and reliability beats
 * peak quality for a fallback. It can still be restored via
 * NVIDIA_MODELS if it ever becomes dependable.
 */
export function getProviders(): Provider[] {
  const groqKey = process.env.GROQ_API_KEY?.trim() || undefined;
  const nvidiaKey = process.env.NVIDIA_API_KEY?.trim() || undefined;
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim() || undefined;

  return [
    {
      id: 'groq',
      label: 'Groq',
      description: 'Open models on Groq’s free tier — very fast inference.',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: groqKey,
      configured: Boolean(groqKey),
      models: modelList(process.env.GROQ_MODELS, [
        { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B' },
        { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B' },
      ]),
    },
    {
      id: 'nvidia',
      label: 'NVIDIA',
      description: 'Nemotron open models on NVIDIA NIM free endpoints (prototyping tier).',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      apiKey: nvidiaKey,
      configured: Boolean(nvidiaKey),
      models: modelList(process.env.NVIDIA_MODELS, [
        { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B' },
      ]),
    },
    {
      id: 'openrouter',
      label: 'OpenRouter',
      description: 'Free open-weight models routed through OpenRouter.',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: openRouterKey,
      configured: Boolean(openRouterKey),
      models: modelList(process.env.OPENROUTER_MODELS, [
        { id: 'z-ai/glm-5.3:free', label: 'GLM 5.3 (free)' },
        { id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B (free)' },
      ]),
      extraHeaders: {
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': 'HireReady AI',
      },
    },
    {
      id: 'demo',
      label: 'Demo mode',
      description: 'Built-in local demo responder. Not a real model — add a free model API key for live answers.',
      baseUrl: '',
      configured: true,
      models: [{ id: 'demo-responder', label: 'Demo responder (not a real model)' }],
    },
  ];
}

export function findProvider(id: string): Provider | undefined {
  return getProviders().find((p) => p.id === id);
}

function target(providers: Provider[], providerId: string, slot: number): ModelTarget | null {
  const provider = providers.find((p) => p.id === providerId);
  if (!provider || !provider.configured) return null;
  const model = provider.models[slot] ?? provider.models[0];
  if (!model) return null;
  return { provider, model: model.id, label: model.label };
}

function dedupe(targets: Array<ModelTarget | null>): ModelTarget[] {
  const seen = new Set<string>();
  const out: ModelTarget[] = [];
  for (const t of targets) {
    if (!t) continue;
    const key = `${t.provider.id}:${t.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/**
 * Analysis hierarchy — quality first, then reliability across providers:
 *   1. Groq GPT-OSS 120B        (best balance of quality/speed/reliability)
 *   2. Groq GPT-OSS 20B         (fast same-provider fallback)
 *   3. NVIDIA Nemotron 3.5 Lightning 30B (proven working; Ultra dropped)
 *   4. OpenRouter GLM 5.3 (free)
 *   5. OpenRouter Gemma 4 31B (free)
 *   6. Demo template (handled by the caller when this list is exhausted)
 * Unconfigured providers are skipped.
 */
export function analysisTargets(providers: Provider[] = getProviders()): ModelTarget[] {
  return dedupe([
    target(providers, 'groq', 0),
    target(providers, 'groq', 1),
    target(providers, 'nvidia', 0),
    target(providers, 'openrouter', 0),
    target(providers, 'openrouter', 1),
  ]);
}

/**
 * Chat hierarchy — speed first, still falling back across providers:
 *   1. Groq GPT-OSS 20B
 *   2. Groq GPT-OSS 120B
 *   3. NVIDIA Nemotron 3.5 Lightning 30B
 *   4. OpenRouter GLM 5.3 (free)
 *   5. Demo responder (handled by the caller when this list is exhausted)
 */
export function chatTargets(providers: Provider[] = getProviders()): ModelTarget[] {
  return dedupe([
    target(providers, 'groq', 1),
    target(providers, 'groq', 0),
    target(providers, 'nvidia', 0),
    target(providers, 'openrouter', 0),
  ]);
}

/** True when no live provider key is configured (demo templates only). */
export function isDemoMode(providers: Provider[] = getProviders()): boolean {
  return !providers.some((p) => p.id !== 'demo' && p.configured);
}
