export interface ProviderModel { id: string; label: string; }
export interface Provider {
  id: string; label: string; description: string; configured: boolean; models: ProviderModel[]; chatDefaultModelId?: string;
}
export interface SkillHit { name: string; category: string; evidence: string; mentions: number; weight?: number; }
export interface DeterministicAnalysis {
  score: number | null;
  formula: string;
  jdSkillCount: number;
  matched: SkillHit[];
  missing: Array<{ name: string; category: string; jdEvidence: string; weight: number }>;
  resumeOnlySkills: string[];
  categoryBreakdown: Array<{ category: string; matched: number; total: number }>;
}
export interface LlmAnalysis {
  verdict: string;
  strengths: Array<{ title: string; evidence: string }>;
  gaps: Array<{ skill: string; whyItMatters: string; howToClose: string }>;
  bulletRewrites: Array<{ before: string; after: string; why: string }>;
  interviewQuestions: Array<{ question: string; pointer: string }>;
}
export interface AnalysisResult {
  deterministic: DeterministicAnalysis;
  analysis: LlmAnalysis;
  meta: { mode: 'live' | 'demo'; provider: string; model: string; note?: string };
  analyzedAt: string;
}
export interface AnalysisProgress { step: number; status: 'active' | 'done'; detail?: string; }
export interface HistoryEntry {
  id: string; title: string; score: number | null; createdAt: number;
  resumeText: string; jobDescription: string; result: AnalysisResult;
}
export interface ChatMessage { id: string; role: 'user' | 'assistant'; content: string; error?: boolean; }
