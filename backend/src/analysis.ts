import { findProvider, getProviders, type Provider } from './providers.js';
import { extractBullets, type DeterministicAnalysis } from './skills.js';

export interface LlmAnalysis {
  verdict: string;
  strengths: Array<{ title: string; evidence: string }>;
  gaps: Array<{ skill: string; whyItMatters: string; howToClose: string }>;
  bulletRewrites: Array<{ before: string; after: string; why: string }>;
  interviewQuestions: Array<{ question: string; pointer: string }>;
}

export interface AnalysisMeta {
  mode: 'live' | 'demo';
  provider: string;
  model: string;
  note?: string;
}

const SYSTEM_PROMPT = `You are HireReady AI, an expert resume reviewer for software roles.
You receive a resume, a job description, and a deterministic skill analysis computed in code.
Rules:
- Never invent skills, employers, numbers or experience that are not in the resume.
- Strengths must cite evidence from the resume text.
- The match score is already computed; do not output your own score.
- Be specific and practical. No generic filler.
- Respond with ONLY valid JSON matching the requested schema. No markdown fences.`;

function buildUserPrompt(resume: string, jd: string, det: DeterministicAnalysis): string {
  return [
    'RESUME:',
    resume.slice(0, 9000),
    '',
    'JOB DESCRIPTION:',
    jd.slice(0, 6000),
    '',
    `DETERMINISTIC ANALYSIS (computed in code, trust this): score=${det.score ?? 'n/a'}, matched skills=[${det.matched.map((m) => m.name).join(', ')}], missing skills=[${det.missing.map((m) => m.name).join(', ')}].`,
    '',
    'Return JSON with exactly this shape:',
    JSON.stringify(
      {
        verdict: '2-3 sentence overall assessment for this specific role',
        strengths: [{ title: 'short strength', evidence: 'quoted or closely paraphrased resume evidence' }],
        gaps: [{ skill: 'missing skill name', whyItMatters: 'why this JD needs it', howToClose: 'concrete way to close or present around the gap' }],
        bulletRewrites: [{ before: 'exact weak bullet from resume', after: 'stronger rewrite using only facts in the resume, with [metric] placeholders where a number is missing', why: 'what improved' }],
        interviewQuestions: [{ question: 'likely interview question for this JD + resume', pointer: 'brief pointer on how this candidate should answer' }],
      },
      null,
      2,
    ),
    'Counts: strengths 3-5, gaps up to 5 (only from the missing list), bulletRewrites 3-5 (before must be copied from the resume), interviewQuestions 5.',
  ].join('\n');
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

/** Validate + normalise the model's JSON. Returns null when unusable. */
export function validateLlmAnalysis(raw: unknown): LlmAnalysis | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.verdict !== 'string' || o.verdict.trim().length < 10) return null;

  const mapArr = <T,>(v: unknown, fn: (item: Record<string, unknown>) => T | null, max: number): T[] => {
    if (!Array.isArray(v)) return [];
    const out: T[] = [];
    for (const item of v) {
      if (!item || typeof item !== 'object') continue;
      const mapped = fn(item as Record<string, unknown>);
      if (mapped) out.push(mapped);
      if (out.length >= max) break;
    }
    return out;
  };
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

  const strengths = mapArr(o.strengths, (i) => {
    const title = str(i.title);
    const evidence = str(i.evidence);
    return title && evidence ? { title, evidence } : null;
  }, 5);
  const gaps = mapArr(o.gaps, (i) => {
    const skill = str(i.skill);
    return skill
      ? { skill, whyItMatters: str(i.whyItMatters), howToClose: str(i.howToClose) }
      : null;
  }, 5);
  const bulletRewrites = mapArr(o.bulletRewrites, (i) => {
    const before = str(i.before);
    const after = str(i.after);
    return before && after ? { before, after, why: str(i.why) } : null;
  }, 5);
  const interviewQuestions = mapArr(o.interviewQuestions, (i) => {
    const question = str(i.question);
    return question ? { question, pointer: str(i.pointer) } : null;
  }, 6);

  if (strengths.length === 0 || bulletRewrites.length === 0 || interviewQuestions.length === 0) return null;
  void isStringArray;
  return { verdict: o.verdict.trim(), strengths, gaps, bulletRewrites, interviewQuestions };
}

function parseJsonLoose(text: string): unknown {
  const cleaned = text.replace(/^```(?:json)?/m, '').replace(/```$/m, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callModel(provider: Provider, model: string, resume: string, jd: string, det: DeterministicAnalysis): Promise<LlmAnalysis | null> {
  const res = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
      ...provider.extraHeaders,
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: buildUserPrompt(resume, jd, det) },
      ],
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error(`[analyze] ${provider.id} upstream ${res.status}: ${detail.slice(0, 300)}`);
    throw new Error(`upstream ${res.status}`);
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = data.choices?.[0]?.message?.content ?? '';
  return validateLlmAnalysis(parseJsonLoose(content));
}

/**
 * Try the requested provider (twice: initial + one retry on bad JSON),
 * then fall back to any other configured provider, then to demo analysis.
 */
export async function runLlmAnalysis(
  resume: string,
  jd: string,
  det: DeterministicAnalysis,
  requestedProvider?: string,
  requestedModel?: string,
): Promise<{ analysis: LlmAnalysis; meta: AnalysisMeta }> {
  const providers = getProviders().filter((p) => p.id !== 'demo' && p.configured);
  const ordered: Provider[] = [];
  const requested = requestedProvider ? findProvider(requestedProvider) : undefined;
  if (requested && requested.id !== 'demo' && requested.configured) ordered.push(requested);
  for (const p of providers) if (!ordered.includes(p)) ordered.push(p);

  for (const provider of ordered) {
    // Requested model first, then the provider's other models — free-tier
    // model IDs get retired/rate-limited often, so one dead ID must not
    // sink the whole provider.
    const modelIds = provider.models.map((m) => m.id);
    if (provider === requested && requestedModel && modelIds.includes(requestedModel)) {
      modelIds.sort((a, b) => (a === requestedModel ? -1 : b === requestedModel ? 1 : 0));
    }
    for (const model of modelIds) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const analysis = await callModel(provider, model, resume, jd, det);
          if (analysis) {
            return { analysis, meta: { mode: 'live', provider: provider.id, model } };
          }
          // null = unusable JSON; loop retries once, then next model
        } catch (err) {
          console.error(`[analyze] ${provider.id}/${model} attempt ${attempt + 1} failed`, err);
          break; // upstream error (e.g. retired model) — try next model
        }
      }
    }
  }

  return {
    analysis: demoAnalysis(resume, det),
    meta: {
      mode: 'demo',
      provider: 'demo',
      model: 'demo-analysis',
      note:
        ordered.length === 0
          ? 'Demo analysis — no model API key configured. The score and skill matching above are real (computed in code); the written sections are generated from templates. Add a free Groq, NVIDIA or OpenRouter key for live AI analysis.'
          : 'Live model returned unusable output, so template-based demo sections are shown. The score and skill matching are still computed in code.',
    },
  };
}

/** Template analysis built from the real deterministic result. Clearly labelled demo. */
export function demoAnalysis(resume: string, det: DeterministicAnalysis): LlmAnalysis {
  const matchedNames = det.matched.map((m) => m.name);
  const missingNames = det.missing.map((m) => m.name);
  const bullets = extractBullets(resume, 5);

  const verdict =
    det.score === null
      ? 'No recognisable skills were found in the job description, so a score could not be computed. Paste a fuller JD for a meaningful analysis.'
      : `This resume matches ${det.matched.length} of ${det.jdSkillCount} skills in the job description (${det.score}%). ` +
        (matchedNames.length
          ? `Strongest alignment: ${matchedNames.slice(0, 4).join(', ')}. `
          : 'There is little direct skill overlap. ') +
        (missingNames.length
          ? `Biggest gaps to address before applying: ${missingNames.slice(0, 3).join(', ')}.`
          : 'No skill gaps detected against this JD.');

  return {
    verdict,
    strengths: det.matched.slice(0, 4).map((m) => ({
      title: `${m.name} experience`,
      evidence: m.evidence || `Mentioned ${m.mentions} time(s) in the resume.`,
    })),
    gaps: det.missing.slice(0, 5).map((m) => ({
      skill: m.name,
      whyItMatters: `The job description asks for ${m.name}: "${m.jdEvidence}"`,
      howToClose: `Add a small project or coursework using ${m.name}, or explicitly map your closest existing experience to it in your summary. Do not claim it without evidence.`,
    })),
    bulletRewrites: bullets.slice(0, 4).map((before) => ({
      before,
      after: `${before.replace(/\.$/, '')} — add the outcome and a number here, e.g. "reducing load time by [X]% for [N] users".`,
      why: 'Demo rewrite: strong bullets end with a measurable result. Replace the [placeholders] with your real numbers.',
    })),
    interviewQuestions: [
      ...matchedNames.slice(0, 3).map((name) => ({
        question: `Walk me through a project where you used ${name}. What was the hardest part?`,
        pointer: 'Use STAR: situation, your specific task, actions, measurable result.',
      })),
      ...missingNames.slice(0, 2).map((name) => ({
        question: `This role needs ${name}, which is not on your resume. How would you ramp up?`,
        pointer: 'Be honest, then show your learning plan and the closest transferable experience.',
      })),
    ].slice(0, 5),
  };
}
