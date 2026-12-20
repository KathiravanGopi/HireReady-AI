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
        { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B' },
        { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant' },
        { id: 'qwen/qwen3-32b', label: 'Qwen3 32B' },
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
        { id: 'meta-llama/llama-3.3-70b-instruct:free', label: 'Llama 3.3 70B (free)' },
        { id: 'qwen/qwen3-coder:free', label: 'Qwen3 Coder (free)' },
        { id: 'deepseek/deepseek-chat-v3-0324:free', label: 'DeepSeek V3 (free)' },
      ]),
      extraHeaders: {
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': 'HireReady AI',
      },
    },
    {
      id: 'demo',
      label: 'Demo mode',
      description: 'Built-in local demo responder. Not a real model — add a free Groq key for live answers.',
      baseUrl: '',
      configured: true,
      models: [{ id: 'demo-responder', label: 'Demo responder (not a real model)' }],
    },
  ];
}

export function findProvider(id: string): Provider | undefined {
  return getProviders().find((p) => p.id === id);
}
