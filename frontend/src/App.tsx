import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, ArrowUp, Briefcase, Check, ClipboardCopy, Download, FileText,
  History, Loader2, Moon, ShieldCheck, Square, Sun, Trash2, Upload, X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, animate, motion, useReducedMotion } from 'motion/react';
import { analyzeResume, AnalysisError, ChatError, fetchStatus, parseResumePdf, streamChat } from './api';
import Markdown from './components/Markdown';
import { SAMPLE_JD, SAMPLE_RESUME } from './sample';
import type { AnalysisResult, ChatMessage, HistoryEntry } from './types';

const HISTORY_KEY = 'hireready-history-v1';
const THEME_KEY = 'hireready-theme';

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function reportMarkdown(result: AnalysisResult): string {
  const d = result.deterministic;
  const a = result.analysis;
  const lines = [
    '# HireReady AI — Resume & Job Match Report',
    '',
    `**Match score: ${d.score ?? 'n/a'}%** (${d.matched.length}/${d.jdSkillCount} JD skills matched)`,
    '',
    `_${d.formula}_`,
    '',
    '## Verdict', a.verdict, '',
    '## Matched skills',
    ...d.matched.map((m) => `- **${m.name}** — ${m.evidence}`),
    '',
    '## Missing skills',
    ...d.missing.map((m) => `- **${m.name}** (${m.category})`),
    '',
    '## Strengths',
    ...a.strengths.map((s) => `- **${s.title}:** ${s.evidence}`),
    '',
    '## Gaps and how to close them',
    ...a.gaps.map((g) => `- **${g.skill}:** ${g.whyItMatters} ${g.howToClose}`),
    '',
    '## Bullet rewrites',
    ...a.bulletRewrites.flatMap((r) => [`- Before: ${r.before}`, `  After: ${r.after}`, `  Why: ${r.why}`]),
    '',
    '## Likely interview questions',
    ...a.interviewQuestions.map((q, i) => `${i + 1}. ${q.question}\n   - ${q.pointer}`),
    '',
    `---`,
    result.meta.mode === 'demo'
      ? '_Demo analysis: score/skills computed in code; written sections are template-based. Add a free Groq key for live AI analysis._'
      : `_Analysis by ${result.meta.model} via ${result.meta.provider}; score computed in code._`,
  ];
  return lines.join('\n');
}

const rise = {
  hidden: { opacity: 0, y: 18 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { delay: i * 0.07, duration: 0.55, ease: [0.22, 1, 0.36, 1] as const },
  }),
};

function SectionHead({ index, title, aside }: { index: string; title: string; aside?: string }) {
  return (
    <div className="section-head">
      <span className="section-index">{index}</span>
      <h2>{title}</h2>
      {aside && <span className="section-aside">{aside}</span>}
    </div>
  );
}

function CountUp({ value }: { value: number | null }) {
  const reduce = useReducedMotion();
  const [display, setDisplay] = useState(reduce || value === null ? value : 0);
  useEffect(() => {
    if (value === null) { setDisplay(null); return; }
    if (reduce) { setDisplay(value); return; }
    const controls = animate(0, value, {
      duration: 1.1,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => setDisplay(Math.round(v)),
    });
    return () => controls.stop();
  }, [value, reduce]);
  return <>{display === null ? '—' : display}</>;
}

const ANALYSING_STEPS = [
  'Reading your resume',
  'Extracting skills & evidence',
  'Reading the job description',
  'Matching skills against the role',
  'Scoring the fit',
  'Writing verdict, rewrites & interview questions',
];

interface AnalysingProps {
  /** Index of the active step; ANALYSING_STEPS.length when all complete. */
  step: number;
  details: Record<number, string>;
  failedStep: number | null;
  error: string;
  demo: boolean;
  onRetry: () => void;
}

function AnalysingState({ step, details, failedStep, error, demo, onRetry }: AnalysingProps) {
  const reduce = useReducedMotion();
  const failed = failedStep !== null;
  const complete = !failed && step >= ANALYSING_STEPS.length;
  const doneCount = failed ? failedStep : Math.min(step, ANALYSING_STEPS.length);
  const pct = Math.round((doneCount / ANALYSING_STEPS.length) * 100);
  return (
    <motion.div
      className="analysing" role="status" aria-label="Analysing"
      initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="section-head">
        <span className="section-index">02</span>
        <h2>{failed ? 'The report stalled' : complete ? 'Report ready' : 'Preparing your report'}</h2>
        <span className="section-aside">{demo ? 'Demo analysis' : 'Live analysis'}</span>
      </div>
      <p className="analysing-lede">
        {failed
          ? 'One stage did not finish. Nothing was stored — try again.'
          : 'Setting your report line by line — every count below is real, computed as each stage completes.'}
      </p>
      <div className="analysing-progress" aria-hidden="true">
        <motion.div
          className="analysing-progress-fill"
          initial={false}
          animate={{ width: `${failed ? pct : complete ? 100 : Math.max(pct, 6)}%` }}
          transition={{ duration: reduce ? 0 : 0.6, ease: [0.22, 1, 0.36, 1] }}
        />
      </div>
      <ol className="analysing-steps">
        {ANALYSING_STEPS.map((label, i) => {
          const state = failed && i === failedStep ? 'failed'
            : i < step || complete ? 'done'
            : i === step && !failed ? 'active' : 'todo';
          return (
            <motion.li
              key={label} className={state}
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
              transition={{ delay: reduce ? 0 : i * 0.08, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            >
              <span className="step-mark">
                {state === 'done' ? (
                  <motion.span
                    className="step-check"
                    initial={reduce ? false : { scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 500, damping: 22 }}
                  >
                    <Check size={13} />
                  </motion.span>
                ) : state === 'active' ? (
                  <Loader2 size={14} className="spin" />
                ) : state === 'failed' ? (
                  <X size={13} />
                ) : (
                  String(i + 1).padStart(2, '0')
                )}
              </span>
              <span className="step-copy">
                <span className="step-label">
                  {label}
                  {i === ANALYSING_STEPS.length - 1 && demo && <span className="step-tag">demo</span>}
                  {state === 'active' && (
                    <span className="step-dots" aria-hidden="true"><i /><i /><i /></span>
                  )}
                </span>
                <AnimatePresence>
                  {details[i] && state === 'done' && (
                    <motion.span
                      className="step-detail"
                      initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                      transition={{ duration: reduce ? 0 : 0.35 }}
                    >
                      {details[i]}
                    </motion.span>
                  )}
                </AnimatePresence>
              </span>
              <span className="step-state">
                {state === 'done' ? 'Done' : state === 'active' ? 'Working' : state === 'failed' ? 'Failed' : ''}
              </span>
            </motion.li>
          );
        })}
      </ol>
      {failed && (
        <div className="analysing-error" role="alert">
          <p>{error}</p>
          <button type="button" className="secondary-btn" onClick={onRetry}>
            Try again <ArrowRight size={15} />
          </button>
        </div>
      )}
    </motion.div>
  );
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    (localStorage.getItem(THEME_KEY) as 'light' | 'dark') || 'light',
  );
  // No model picker: the backend decides which model answers. The UI
  // only needs to know whether it is running on demo templates.
  const [demoMode, setDemoMode] = useState(false);
  const [resumeText, setResumeText] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [pdfName, setPdfName] = useState('');
  const [parsing, setParsing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisStep, setAnalysisStep] = useState(0);
  const [stepDetails, setStepDetails] = useState<Record<number, string>>({});
  const [failedStep, setFailedStep] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [copied, setCopied] = useState(false);

  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    fetchStatus()
      .then((status) => setDemoMode(status.demoMode))
      .catch(() => setError('Backend is not reachable yet. Start it with: cd backend && npm run dev'));
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [chat, streaming]);

  const canAnalyze = resumeText.trim().length >= 120 && jobDescription.trim().length >= 80 && !analyzing;

  const chatSystemPrompt = useMemo(() => {
    if (!result) return '';
    const d = result.deterministic;
    return [
      'You are HireReady AI, a resume and interview coach. Answer using only the resume and job description below; never invent experience.',
      `The computed match score is ${d.score ?? 'n/a'}%. Matched skills: ${d.matched.map((m) => m.name).join(', ') || 'none'}. Missing skills: ${d.missing.map((m) => m.name).join(', ') || 'none'}.`,
      'RESUME:', resumeText.slice(0, 6000),
      'JOB DESCRIPTION:', jobDescription.slice(0, 3500),
    ].join('\n');
  }, [result, resumeText, jobDescription]);

  async function onPdf(file: File | undefined) {
    if (!file) return;
    setParsing(true);
    setError('');
    try {
      const parsed = await parseResumePdf(file);
      setResumeText(parsed.text);
      setPdfName(`${file.name} · ${parsed.pages} page(s) parsed`);
    } catch (err) {
      setError(err instanceof ChatError ? err.message : 'That PDF could not be read. Paste your resume text instead.');
    } finally {
      setParsing(false);
    }
  }

  async function runAnalysis() {
    setAnalyzing(true);
    setError('');
    setFailedStep(null);
    setAnalysisStep(0);
    setStepDetails({});
    if (window.innerWidth < 921) {
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    try {
      const res = await analyzeResume(
        { resumeText, jobDescription },
        (p) => {
          if (p.status === 'active') setAnalysisStep(p.step);
          if (p.status === 'done') {
            if (p.detail) setStepDetails((d) => ({ ...d, [p.step]: p.detail as string }));
            setAnalysisStep(p.step + 1);
          }
        },
      );
      // Show every stage checked before the report replaces the sequence.
      setAnalysisStep(ANALYSING_STEPS.length);
      await new Promise((r) => setTimeout(r, 750));
      setResult(res);
      setChat([]);
      const firstLine = jobDescription.split('\n').find((l) => l.trim().length > 8)?.trim() ?? 'Job analysis';
      const entry: HistoryEntry = {
        id: uid(),
        title: firstLine.slice(0, 64),
        score: res.deterministic.score,
        createdAt: Date.now(),
        resumeText,
        jobDescription,
        result: res,
      };
      const next = [entry, ...history].slice(0, 12);
      setHistory(next);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      setAnalyzing(false);
    } catch (err) {
      setFailedStep(err instanceof AnalysisError ? err.step : 0);
      setError(err instanceof ChatError ? err.message : 'Analysis failed. Please try again.');
      setAnalyzing(false);
    }
  }

  function openHistory(entry: HistoryEntry) {
    setResumeText(entry.resumeText);
    setJobDescription(entry.jobDescription);
    setResult(entry.result);
    setFailedStep(null);
    setError('');
    setChat([]);
    setPdfName('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function deleteHistory(id: string) {
    const next = history.filter((h) => h.id !== id);
    setHistory(next);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  }

  async function copyReport() {
    if (!result) return;
    await navigator.clipboard.writeText(reportMarkdown(result));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  function downloadReport() {
    if (!result) return;
    const blob = new Blob([reportMarkdown(result)], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hireready-report.md';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function sendChat(text: string) {
    const trimmed = text.trim();
    if (!trimmed || streaming || !result) return;
    const userMsg: ChatMessage = { id: uid(), role: 'user', content: trimmed };
    const assistantMsg: ChatMessage = { id: uid(), role: 'assistant', content: '' };
    const nextChat = [...chat, userMsg];
    setChat([...nextChat, assistantMsg]);
    setChatInput('');
    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const answeredBy = await streamChat({
        systemPrompt: chatSystemPrompt,
        temperature: 0.5,
        messages: nextChat.map((m) => ({ role: m.role, content: m.content })),
        signal: controller.signal,
        onDelta: (chunk) => {
          setChat((prev) =>
            prev.map((m) => (m.id === assistantMsg.id ? { ...m, content: m.content + chunk } : m)),
          );
        },
      });
      if (answeredBy.model) {
        setChat((prev) =>
          prev.map((m) => (m.id === assistantMsg.id ? { ...m, model: answeredBy.model } : m)),
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setChat((prev) =>
          prev.map((m) => (m.id === assistantMsg.id ? { ...m, content: m.content + '\n\n_(stopped)_' } : m)),
        );
      } else {
        const message = err instanceof ChatError ? err.message : 'Something went wrong. Please try again.';
        setChat((prev) =>
          prev.map((m) => (m.id === assistantMsg.id ? { ...m, content: message, error: true } : m)),
        );
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  }

  const suggestions = [
    'How do I answer why I am switching?',
    'Which missing skill should I learn first?',
    'Improve my strongest project bullet',
    'Give me a 30-second introduction for this role',
  ];

  const score = result?.deterministic.score ?? null;
  const scoreTone = score === null ? '' : score >= 75 ? 'good' : score >= 50 ? 'mid' : 'low';

  return (
    <MotionConfig reducedMotion="user">
    <div className="app">
      <header className="masthead">
        <div className="brand">
          <span className="wordmark">HireReady<sup>AI</sup></span>
          <span className="brand-sub">Resume &amp; job match analyzer</span>
        </div>
        <div className="masthead-actions">
          <button
            type="button" className="theme-toggle"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={theme}
                initial={{ rotate: -70, opacity: 0, scale: 0.7 }}
                animate={{ rotate: 0, opacity: 1, scale: 1 }}
                exit={{ rotate: 70, opacity: 0, scale: 0.7 }}
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              >
                {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
              </motion.span>
            </AnimatePresence>
          </button>
        </div>
      </header>

      {demoMode && (
        <div className="demo-strip" role="note">
          <span className="mono-label">Demo mode</span>
          <span>Score and skill matching are real, computed in code. Written analysis and chat use templates until a free model API key (Groq, NVIDIA or OpenRouter) is added on the backend.</span>
        </div>
      )}

      <section className="hero">
        <motion.h1
          initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        >
          Will your resume<br />pass <em>this</em> job?
        </motion.h1>
        <motion.div
          className="hero-side"
          initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
        >
          <p>
            Upload your resume, paste the job description, and get a match score
            computed in code — every matched skill backed by evidence from your
            own words — plus gaps, bullet rewrites and likely interview questions.
          </p>
          <dl className="hero-stats">
            <div><dt>Skills dictionary</dt><dd>90+</dd></div>
            <div><dt>Scoring</dt><dd>Deterministic</dd></div>
            <div><dt>Models</dt><dd>Open-source</dd></div>
          </dl>
        </motion.div>
      </section>

      <main className="layout">
        <section className="input-col" aria-label="Inputs">
          <div className="section-head">
            <span className="section-index">01</span>
            <h2>Your documents</h2>
          </div>

          <div className="field-head">
            <label htmlFor="resume"><FileText size={15} /> Resume</label>
            <div className="field-actions">
              <button type="button" className="text-btn" onClick={() => { setResumeText(SAMPLE_RESUME); setJobDescription(SAMPLE_JD); setPdfName(''); }}>
                Load sample
              </button>
              <button type="button" className="text-btn" onClick={() => fileRef.current?.click()} disabled={parsing}>
                {parsing ? <Loader2 size={14} className="spin" /> : <Upload size={14} />} Upload PDF
              </button>
              <input
                ref={fileRef} type="file" accept="application/pdf,.pdf" hidden
                onChange={(e) => { void onPdf(e.target.files?.[0]); e.target.value = ''; }}
              />
            </div>
          </div>
          {pdfName && <p className="pdf-name"><Check size={14} /> {pdfName}</p>}
          <textarea
            id="resume" value={resumeText} rows={10}
            onChange={(e) => setResumeText(e.target.value)}
            placeholder="Paste your resume text here, or upload a PDF…"
          />
          <p className="char-count">{resumeText.trim().length} characters</p>

          <div className="field-head">
            <label htmlFor="jd"><Briefcase size={15} /> Job description</label>
          </div>
          <textarea
            id="jd" value={jobDescription} rows={8}
            onChange={(e) => setJobDescription(e.target.value)}
            placeholder="Paste the full job description here…"
          />
          <p className="char-count">{jobDescription.trim().length} characters</p>

          {error && failedStep === null && <p className="error" role="alert">{error}</p>}

          <motion.button
            type="button" className="primary-btn" onClick={() => void runAnalysis()} disabled={!canAnalyze}
            whileTap={canAnalyze ? { scale: 0.985 } : undefined}
          >
            {analyzing
              ? <><Loader2 size={17} className="spin" /> Analysing…</>
              : <span className="primary-label">Analyse match <ArrowRight size={17} className="btn-arrow" /></span>}
          </motion.button>
          <p className="privacy"><ShieldCheck size={14} /> Your resume is processed in memory and never stored on the server; its text is sent to an AI provider (Groq, NVIDIA or OpenRouter — chosen automatically by the backend) for analysis. History stays in your browser.</p>

          {history.length > 0 && (
            <div className="history">
              <h3><History size={15} /> Past analyses</h3>
              <ul>
                {history.map((h) => (
                  <li key={h.id}>
                    <button type="button" className="history-open" onClick={() => openHistory(h)}>
                      <span className="history-score">{h.score === null ? '—' : `${h.score}%`}</span>
                      <span className="history-title">{h.title}</span>
                      <span className="history-date">{new Date(h.createdAt).toLocaleDateString()}</span>
                    </button>
                    <button type="button" className="icon-btn small" onClick={() => deleteHistory(h.id)} aria-label="Delete analysis">
                      <Trash2 size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="results" aria-label="Results" ref={resultsRef}>
          <AnimatePresence mode="wait">
          {analyzing || failedStep !== null ? (
            <AnalysingState
              key="analysing"
              step={analysisStep}
              details={stepDetails}
              failedStep={failedStep}
              error={error}
              demo={demoMode}
              onRetry={() => void runAnalysis()}
            />
          ) : !result ? (
            <motion.div
              key="empty" className="empty-state"
              initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="section-head">
                <span className="section-index">02</span>
                <h2>The report</h2>
              </div>
              <p className="empty-lede">
                Your report will be set here, section by section. Try the sample
                resume and JD to see a full one — no API key needed.
              </p>
              <ol className="how-list">
                <li><span>Score</span>Computed in code from a skills dictionary, formula shown.</li>
                <li><span>Evidence</span>Every matched skill quotes where your resume proves it.</li>
                <li><span>Judgement</span>An open-source model explains gaps, rewrites bullets, predicts questions.</li>
                <li><span>Conversation</span>Ask the built-in coach about this exact application.</li>
              </ol>
            </motion.div>
          ) : (
            <motion.div key={result.analyzedAt} className="result-stack" initial="hidden" animate="show">
              <motion.section className="report-section score-section" variants={rise} custom={0}>
                <SectionHead index="02" title="The score" aside={`${result.deterministic.matched.length} of ${result.deterministic.jdSkillCount} JD skills`} />
                <div className="score-row">
                  <div className={`score-numeral ${scoreTone}`} role="img" aria-label={`Match score ${score ?? 'not computed'} percent`}>
                    <CountUp value={score} /><span className="score-pct">%</span>
                  </div>
                  <div className="score-copy">
                    <p className={`score-status ${scoreTone}`}>
                      <span className="score-dot" aria-hidden="true" />
                      {scoreTone === 'good' ? 'Strong match' : scoreTone === 'mid' ? 'Moderate match' : 'Weak match'}
                    </p>
                    <p className="verdict">{result.analysis.verdict}</p>
                    <div className="meter" aria-hidden="true">
                      <motion.div
                        className={`meter-fill ${scoreTone}`}
                        initial={{ width: 0 }}
                        animate={{ width: `${score ?? 0}%` }}
                        transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
                      />
                    </div>
                    <p className="formula">{result.deterministic.formula}</p>
                    {result.meta.mode === 'live' && (
                      <p className="meta-note">Written by {result.meta.model} via {result.meta.provider} · score computed in code</p>
                    )}
                    {result.meta.note && <p className="meta-note">{result.meta.note}</p>}
                    <div className="report-actions">
                      <button type="button" className="secondary-btn" onClick={() => void copyReport()}>
                        {copied ? <Check size={15} /> : <ClipboardCopy size={15} />} {copied ? 'Copied' : 'Copy report'}
                      </button>
                      <button type="button" className="secondary-btn" onClick={downloadReport}>
                        <Download size={15} /> Download .md
                      </button>
                    </div>
                  </div>
                </div>
              </motion.section>

              <motion.section className="report-section" variants={rise} custom={1}>
                <SectionHead index="03" title="Skill match" aside="evidence from your resume" />
                <h3 className="subhead good">Matched · {result.deterministic.matched.length}</h3>
                <ul className="skill-list">
                  {result.deterministic.matched.map((m) => (
                    <li key={m.name}>
                      <span className="skill-name"><Check size={14} /> {m.name}</span>
                      <span className="evidence">{m.evidence}</span>
                    </li>
                  ))}
                  {result.deterministic.matched.length === 0 && <li className="muted">No JD skills found in the resume.</li>}
                </ul>
                <h3 className="subhead bad">Missing · {result.deterministic.missing.length}</h3>
                <ul className="missing-list">
                  {result.deterministic.missing.map((m) => (
                    <li key={m.name} title={m.jdEvidence}>
                      <span className="skill-name"><X size={14} /> {m.name}</span>
                      <span className="evidence">{m.category}</span>
                    </li>
                  ))}
                  {result.deterministic.missing.length === 0 && <li className="muted">Nothing missing against this JD.</li>}
                </ul>
                {result.deterministic.categoryBreakdown.length > 0 && (
                  <div className="breakdown">
                    {result.deterministic.categoryBreakdown.map((c, i) => (
                      <div key={c.category} className="breakdown-row">
                        <span>{c.category}</span>
                        <div className="bar">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${c.total ? (c.matched / c.total) * 100 : 0}%` }}
                            transition={{ duration: 0.9, delay: 0.15 + i * 0.06, ease: [0.22, 1, 0.36, 1] }}
                          />
                        </div>
                        <span className="bar-num">{c.matched}/{c.total}</span>
                      </div>
                    ))}
                  </div>
                )}
              </motion.section>

              <motion.section className="report-section" variants={rise} custom={2}>
                <SectionHead index="04" title="Strengths & gaps" />
                <ul className="plain-list">
                  {result.analysis.strengths.map((s, i) => (
                    <li key={i}>
                      <span className="row-index">{String(i + 1).padStart(2, '0')}</span>
                      <div><strong>{s.title}</strong><span>{s.evidence}</span></div>
                    </li>
                  ))}
                </ul>
                <h3 className="subhead bad">Gaps to close</h3>
                <ul className="plain-list">
                  {result.analysis.gaps.map((g, i) => (
                    <li key={i}>
                      <span className="row-index">{String(i + 1).padStart(2, '0')}</span>
                      <div>
                        <strong>{g.skill}</strong>
                        <span>{g.whyItMatters}</span>
                        <span className="how">{g.howToClose}</span>
                      </div>
                    </li>
                  ))}
                  {result.analysis.gaps.length === 0 && <li className="muted">No gaps reported.</li>}
                </ul>
              </motion.section>

              <motion.section className="report-section" variants={rise} custom={3}>
                <SectionHead index="05" title="Bullet rewrites" aside="before → after" />
                {result.analysis.bulletRewrites.map((r, i) => (
                  <div key={i} className="rewrite">
                    <p className="before">{r.before}</p>
                    <p className="after">{r.after}</p>
                    {r.why && <p className="why">{r.why}</p>}
                  </div>
                ))}
              </motion.section>

              <motion.section className="report-section" variants={rise} custom={4}>
                <SectionHead index="06" title="Likely interview questions" />
                <ol className="questions">
                  {result.analysis.interviewQuestions.map((q, i) => (
                    <li key={i}>
                      <span className="row-index">{String(i + 1).padStart(2, '0')}</span>
                      <div><strong>{q.question}</strong><span>{q.pointer}</span></div>
                    </li>
                  ))}
                </ol>
              </motion.section>

              <motion.section className="report-section chat-section" variants={rise} custom={5}>
                <SectionHead index="07" title="Ask the coach" aside="knows your resume + this JD" />
                <div className="suggestions">
                  {suggestions.map((s) => (
                    <button key={s} type="button" onClick={() => void sendChat(s)} disabled={streaming}>{s}</button>
                  ))}
                </div>
                <div className="chat-log" aria-live="polite">
                  <AnimatePresence initial={false}>
                  {chat.map((m) => (
                    <motion.div
                      key={m.id} className={`chat-msg ${m.role}${m.error ? ' error' : ''}`}
                      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                    >
                      {m.role === 'assistant'
                        ? (m.content ? <Markdown content={m.content} /> : <span className="typing"><i /><i /><i /></span>)
                        : <p>{m.content}</p>}
                      {m.role === 'assistant' && m.model && <p className="chat-model">{m.model}</p>}
                    </motion.div>
                  ))}
                  </AnimatePresence>
                  <div ref={chatEndRef} />
                </div>
                <form
                  className="chat-form"
                  onSubmit={(e) => { e.preventDefault(); void sendChat(chatInput); }}
                >
                  <input
                    value={chatInput} onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Ask about gaps, bullets, interview answers…"
                    aria-label="Chat message"
                  />
                  {streaming ? (
                    <button type="button" className="send-btn" onClick={() => abortRef.current?.abort()} aria-label="Stop generating">
                      <Square size={15} />
                    </button>
                  ) : (
                    <button type="submit" className="send-btn" disabled={!chatInput.trim()} aria-label="Send message">
                      <ArrowUp size={17} />
                    </button>
                  )}
                </form>
              </motion.section>
            </motion.div>
          )}
          </AnimatePresence>
        </section>
      </main>

      <section className="seo-section" aria-label="About this ATS resume score checker">
        <p className="mono-label">About the checker</p>
        <h2>Free ATS resume score checker, scored in code — not guessed by AI</h2>
        <p>
          Most resume checkers ask an AI model for a score, so the number changes every run.
          HireReady AI computes your ATS resume score in code: it extracts the skills a job
          description asks for, matches them against your resume (aliases included — React.js
          counts as React), and scores matched skill weight over total skill weight, with
          required skills counting full and nice-to-haves counting half. Every matched skill
          comes with evidence quoted from your own resume.
        </p>
        <div className="seo-cols">
          <div>
            <h3>How it works</h3>
            <ol>
              <li>Upload your resume as a PDF, or paste the text.</li>
              <li>Paste the job description you are applying to.</li>
              <li>Get your ATS match score, matched and missing skills, and a verdict.</li>
            </ol>
          </div>
          <div>
            <h3>What the report includes</h3>
            <ul>
              <li>Skill-gap analysis with how to close each gap</li>
              <li>Resume bullet rewrites aimed at the role</li>
              <li>Likely interview questions from your resume and the JD</li>
              <li>A chat assistant that knows both documents</li>
            </ul>
          </div>
        </div>
        <p>
          Free, no sign-up, and your resume is processed in memory — it is not stored on the
          server.
        </p>
      </section>

      <footer className="footer">
        <span>HireReady AI — deterministic scoring + open-source LLM analysis (Groq / NVIDIA / OpenRouter).</span>
        <span>React · TypeScript · Node · Express</span>
      </footer>
    </div>
    </MotionConfig>
  );
}
