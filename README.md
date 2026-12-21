# HireReady AI — Free ATS Resume Score Checker & Job Match Analyzer

**Try the free ATS resume score checker:** https://hireready-ai-eight.vercel.app

Upload a resume, paste a job description, and get a **code-computed ATS match score** with evidence, skill gaps, bullet rewrites, likely interview questions, and a built-in chat that knows your resume and the JD.

Built as a full-stack resume project: React + TypeScript frontend, Node + Express backend, and **hosted open-source LLMs** (GPT-OSS via Groq, with NVIDIA Nemotron and OpenRouter free models as fallbacks). No local model hosting — it deploys to free hosting and runs 24/7.

**Live demo:** https://hireready-ai-eight.vercel.app (API: https://hireready-ai-api.vercel.app) — live AI via Groq, with NVIDIA/OpenRouter fallbacks when their keys are configured; demo mode if no key is set.

![Desktop results](screenshots/v2-desktop-results.png)

## Why the architecture matters

Most "AI resume checkers" ask an LLM for a score, so the number changes every run and skills get invented. HireReady AI splits the work:

```
Resume (PDF/text) ─┐
                   ├─► Deterministic layer (code, no LLM)
Job description ───┘     • Curated skills dictionary with aliases (React.js = React)
                         • Matched / missing skills, each with resume evidence
                         • Score = matched JD skill weight ÷ total JD skill weight × 100
                           (required = 1, "nice to have" = 0.5) — formula shown in the UI
                                   │
                                   ▼
                         LLM layer (open-source model via Groq → NVIDIA → OpenRouter)
                         • Verdict, strengths, gaps, bullet rewrites, interview questions
                         • Structured JSON, schema-validated, one retry,
                           provider fallback, template demo if no key
                                   │
                                   ▼
                         Chat panel (SSE streaming, resume + JD as context)
```

The model explains; the code decides. Same inputs always produce the same score.

## Features

- **Resume input:** PDF upload parsed server-side in memory (never stored) or paste text; sample resume + JD included
- **Deterministic scoring:** 90+ skill dictionary with aliases, category breakdown, evidence snippet for every matched skill
- **AI analysis:** verdict, strengths with evidence, gaps with how to close them, before/after bullet rewrites, interview questions with answer pointers
- **Resume-context chatbot:** streaming answers (SSE) with stop button and markdown rendering
- **Report export:** copy to clipboard or download as Markdown
- **History:** past analyses saved in your browser (localStorage)
- **Demo mode:** fully usable with no API key — score/skills are real, written sections are clearly-labelled templates
- **Design:** clean minimal product UI, one accent colour, neutral dark mode, mobile-first, smooth transitions
- **Privacy:** resumes are processed in memory only; nothing is written to disk or a database. Resume/JD text is sent to an AI provider (Groq, NVIDIA or OpenRouter — chosen automatically by the backend, never by the user) for analysis — note NVIDIA's free NIM endpoints are a prototyping tier and NVIDIA may record prompts to improve its products.

## Tech stack

| Layer | Tech |
|---|---|
| Frontend | React 18, TypeScript, Vite, lucide-react, react-markdown |
| Backend | Node.js, Express, TypeScript, multer, unpdf |
| AI models | Backend-decided hierarchy (no user model picker): analysis GPT-OSS 120B → GPT-OSS 20B (Groq) → Nemotron 3.5 Lightning 30B (NVIDIA NIM) → GLM 5.3 → Gemma 4 31B (OpenRouter free) → demo template; chat is speed-first (GPT-OSS 20B first) with the same cross-provider fallbacks |
| Hosting | Vercel (frontend + backend) or Render (backend) — free tiers |

## Run locally

```bash
# Terminal 1 — backend (http://localhost:8787)
cd backend
npm install
npm run dev

# Terminal 2 — frontend (http://localhost:5173)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173, click **Load sample**, then **Analyse match**. It works immediately in demo mode.

### Add a free Groq key (live AI analysis)

1. Create a free key at https://console.groq.com/keys
2. Copy `backend/.env.example` to `backend/.env`
3. Set `GROQ_API_KEY=<your key>` in that file (never commit it, never paste it in chat)
4. Restart the backend — the demo banner disappears; the backend automatically uses the best available model (GPT-OSS 120B for analysis, GPT-OSS 20B for chat)

Users never choose a model — most people don't know model names, so the backend walks a fixed hierarchy and only shows which model actually answered. Optional fallback keys, tried in hierarchy order after Groq: `NVIDIA_API_KEY` — free Developer Program key from https://build.nvidia.com (open a Nemotron model page → Get API Key; key starts with `nvapi-`; free endpoints are for prototyping, not production) — then `OPENROUTER_API_KEY` (https://openrouter.ai/keys).

**Model hierarchy (backend-decided):**

| Task | Order |
|---|---|
| Analysis | 1. Groq GPT-OSS 120B → 2. Groq GPT-OSS 20B → 3. NVIDIA Nemotron 3.5 Lightning 30B → 4. OpenRouter GLM 5.3 (free) → 5. OpenRouter Gemma 4 31B (free) → 6. demo template |
| Chat | 1. Groq GPT-OSS 20B (speed) → 2. Groq GPT-OSS 120B → 3. NVIDIA Nemotron 3.5 Lightning 30B → 4. OpenRouter GLM 5.3 (free) → 5. demo responder |

Nemotron 3 Ultra is deliberately not in the hierarchy: its free endpoint proved degraded/slow, and a fallback must be reliable. It can be restored via `NVIDIA_MODELS` if that changes. Unconfigured providers are skipped, and chat only falls back before any text has streamed, so answers never duplicate.

## Environment variables

Backend (`backend/.env` locally, host dashboard in production):

| Variable | Required | Purpose |
|---|---|---|
| `GROQ_API_KEY` | For live AI | Groq free-tier key (primary provider) |
| `NVIDIA_API_KEY` | No | Fallback #1: NVIDIA NIM free-endpoint key (Nemotron) |
| `OPENROUTER_API_KEY` | No | Fallback #2 provider key |
| `GROQ_MODELS` | No | Model override, comma-separated in slot order: `<analysis primary>,<fast fallback>` |
| `NVIDIA_MODELS` | No | Model override; first entry is the NVIDIA slot in the hierarchy |
| `OPENROUTER_MODELS` | No | Model override, comma-separated in slot order: `<first free model>,<second free model>` |
| `CORS_ORIGIN` | Production | Your frontend origin(s), comma-separated |
| `PORT` | No | Backend port (default 8787; hosts set this) |

Frontend:

| Variable | Required | Purpose |
|---|---|---|
| `VITE_API_BASE_URL` | Production | Deployed backend URL. Empty locally (Vite proxy) |

## Deploy free (24/7, laptop off)

**Backend on Vercel** (config included in `backend/vercel.json`):
1. Import this repo in Vercel, set Root Directory to `backend`
2. Add env vars: `GROQ_API_KEY`, `CORS_ORIGIN=https://your-frontend.vercel.app`
3. Deploy and copy the backend URL

_Alternative:_ Render free web service with Root Directory `backend`, build `npm install && npm run build`, start `npm start`, same env vars. (Render free instances sleep when idle; Vercel serverless avoids that.)

**Frontend on Vercel:**
1. Import the same repo as a second project, Root Directory `frontend`
2. Add env var `VITE_API_BASE_URL=https://your-backend.vercel.app`
3. Deploy, then update the backend's `CORS_ORIGIN` to the frontend URL and redeploy the backend

> Note for Kathiravan: your Netlify free credits were nearly exhausted, so Vercel is the recommended host for this project.

## API

| Endpoint | Description |
|---|---|
| `GET /api/health` | Service + provider status |
| `GET /api/models` | Read-only backend model hierarchy for analysis/chat (never exposes keys) |
| `POST /api/parse-resume` | Multipart PDF → extracted text (in memory only) |
| `POST /api/analyze` | `{ resumeText, jobDescription }` → score, skills, AI sections (legacy `provider`/`model` fields are ignored) |
| `POST /api/chat` | SSE streaming chat with resume/JD context; `done` event names the model that answered (legacy `provider`/`model` fields are ignored) |

## Resume bullets (copy-ready)

- Built **HireReady AI**, a full-stack resume & job-match analyzer (React, TypeScript, Node, Express) that computes a reproducible match score in code from a curated skills dictionary and uses open-source LLMs (GPT-OSS 120B via Groq, with NVIDIA Nemotron and OpenRouter fallbacks) for evidence-backed gap analysis, bullet rewrites and interview-question generation.
- Designed a hybrid deterministic + LLM architecture: schema-validated structured JSON output with retry and provider fallback, so scores never change between runs and skills are never hallucinated — every matched skill cites resume evidence.
- Implemented server-side PDF resume parsing (in-memory, privacy-first), SSE streaming chat with resume/JD context, report export, and analysis history; deployed on Vercel free tier with API keys kept server-side.
- Shipped a mobile-first, accessible UI with dark mode and a no-key demo mode, so the product is fully demoable without API credentials.

## 30-second interview pitch

> "HireReady AI analyses a resume against a job description. The interesting part is the architecture: I don't let the LLM invent a score. Skill matching and scoring are deterministic code with a transparent formula and evidence for every skill. The open-source model — GPT-OSS 120B on Groq free tier — only does what it's good at: explaining gaps, rewriting bullets and predicting interview questions, with schema-validated JSON, retry and provider fallback. There's also a streaming chat that knows your resume and the JD. It runs 24/7 on free hosting, and it even works in demo mode with no API key."

## Screenshots

| Desktop | Mobile | Dark mode | Chat |
|---|---|---|---|
| ![Desktop](screenshots/desktop-results.png) | ![Mobile](screenshots/mobile-results.png) | ![Dark](screenshots/desktop-dark.png) | ![Chat](screenshots/desktop-chat.png) |

## Limitations / next steps

- Skill dictionary is tech-focused; other industries need dictionary expansion
- Scanned-image PDFs have no extractable text (paste text instead)
- Free-tier model rate limits apply; NVIDIA + OpenRouter fallbacks soften this. NVIDIA free NIM endpoints are a prototyping tier, not production
- Next: accounts + saved reports, ATS keyword density, cover-letter generation
