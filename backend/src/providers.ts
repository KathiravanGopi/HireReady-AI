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
  /** Preferred model for chat when the analysis-default model is selected
   *  (e.g. a large reasoning model is great for analysis, slow for chat). */
  chatDefaultModelId?: string;
  extraHeaders?: Record<string, string>;
}

function modelList(envValue: string | undefined, defaults: ProviderModel[]): ProviderModel[] {
  if (!envValue?.trim()) return defaults;
  return envValue
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .map((id) => ({ id, label: id }));
}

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
        { id: 'qwen/qwen3.8-27b', label: 'Qwen3.8 27B' },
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
        { id: 'nvidia/nemotron-3-ultra-550b-a55b', label: 'Nemotron 3 Ultra 550B' },
        { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B' },
      ]),
      // Ultra (large reasoning model) for analysis quality; Lightning for chat speed.
      chatDefaultModelId: 'nvidia/nemotron-3.5-lightning-30b-a3b',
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
        { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super (free)' },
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
