/**
 * Deterministic skill extraction.
 *
 * The match score in HireReady AI is computed in code from this dictionary,
 * never by the LLM. The model only explains the result. That makes the score
 * reproducible: the same resume + JD always produce the same number.
 */

export interface SkillDef {
  name: string;
  category: string;
  aliases: string[];
}

const S = (name: string, category: string, aliases: string[] = []): SkillDef => ({
  name,
  category,
  aliases: [name, ...aliases],
});

export const SKILLS: SkillDef[] = [
  // Languages
  S('JavaScript', 'Languages', ['JS', 'ECMAScript']),
  S('TypeScript', 'Languages', ['TS']),
  S('Python', 'Languages'),
  S('Java', 'Languages'),
  S('C++', 'Languages', ['CPP']),
  S('C#', 'Languages', ['CSharp', 'C Sharp']),
  S('Go', 'Languages', ['Golang']),
  S('Rust', 'Languages'),
  S('PHP', 'Languages'),
  S('Ruby', 'Languages'),
  S('Kotlin', 'Languages'),
  S('Swift', 'Languages'),
  S('SQL', 'Languages'),
  S('HTML', 'Languages', ['HTML5']),
  S('CSS', 'Languages', ['CSS3']),
  // Frontend
  S('React', 'Frontend', ['React.js', 'ReactJS']),
  S('Next.js', 'Frontend', ['NextJS', 'Next']),
  S('Angular', 'Frontend', ['AngularJS']),
  S('Vue', 'Frontend', ['Vue.js', 'VueJS', 'Nuxt']),
  S('Redux', 'Frontend', ['Redux Toolkit', 'RTK']),
  S('Tailwind CSS', 'Frontend', ['Tailwind']),
  S('Material UI', 'Frontend', ['MUI']),
  S('Bootstrap', 'Frontend'),
  S('Sass', 'Frontend', ['SCSS']),
  S('Vite', 'Frontend'),
  S('Webpack', 'Frontend'),
  S('React Native', 'Mobile'),
  S('Flutter', 'Mobile', ['Dart']),
  S('Android', 'Mobile'),
  S('iOS', 'Mobile'),
  // Backend
  S('Node.js', 'Backend', ['Node', 'NodeJS']),
  S('Express', 'Backend', ['Express.js', 'ExpressJS']),
  S('NestJS', 'Backend', ['Nest.js']),
  S('Django', 'Backend'),
  S('Flask', 'Backend'),
  S('FastAPI', 'Backend'),
  S('Spring Boot', 'Backend', ['Spring']),
  S('Laravel', 'Backend'),
  S('REST API', 'Backend', ['REST APIs', 'RESTful', 'REST']),
  S('GraphQL', 'Backend'),
  S('Microservices', 'Backend', ['Micro-services']),
  S('WebSockets', 'Backend', ['WebSocket', 'Socket.io', 'SocketIO']),
  S('Authentication', 'Backend', ['Auth', 'JWT', 'OAuth', 'OAuth2']),
  S('System Design', 'Backend'),
  // Databases
  S('MongoDB', 'Databases', ['Mongo', 'Mongoose']),
  S('PostgreSQL', 'Databases', ['Postgres']),
  S('MySQL', 'Databases'),
  S('SQLite', 'Databases'),
  S('Redis', 'Databases'),
  S('Firebase', 'Databases', ['Firestore']),
  S('Supabase', 'Databases'),
  S('Elasticsearch', 'Databases'),
  S('DynamoDB', 'Databases'),
  // Cloud / DevOps
  S('AWS', 'Cloud & DevOps', ['Amazon Web Services', 'EC2', 'S3', 'Lambda']),
  S('Azure', 'Cloud & DevOps', ['Microsoft Azure']),
  S('GCP', 'Cloud & DevOps', ['Google Cloud']),
  S('Docker', 'Cloud & DevOps', ['Containers', 'Containerization']),
  S('Kubernetes', 'Cloud & DevOps', ['K8s']),
  S('CI/CD', 'Cloud & DevOps', ['CI CD', 'Continuous Integration', 'Continuous Deployment']),
  S('GitHub Actions', 'Cloud & DevOps'),
  S('Jenkins', 'Cloud & DevOps'),
  S('Linux', 'Cloud & DevOps', ['Ubuntu', 'RHCSA']),
  S('Nginx', 'Cloud & DevOps'),
  S('Vercel', 'Cloud & DevOps'),
  S('Netlify', 'Cloud & DevOps'),
  S('Git', 'Tools', ['GitHub', 'GitLab', 'Version Control']),
  S('Jira', 'Tools'),
  S('Figma', 'Tools'),
  S('Postman', 'Tools'),
  // Testing / quality
  S('Jest', 'Testing'),
  S('Cypress', 'Testing'),
  S('Playwright', 'Testing'),
  S('Unit Testing', 'Testing', ['Unit Tests', 'TDD', 'Test-Driven Development']),
  S('Selenium', 'Testing'),
  // Data / AI
  S('Machine Learning', 'Data & AI', ['ML']),
  S('Deep Learning', 'Data & AI'),
  S('Data Analysis', 'Data & AI', ['Data Analytics']),
  S('Pandas', 'Data & AI'),
  S('NumPy', 'Data & AI'),
  S('TensorFlow', 'Data & AI'),
  S('PyTorch', 'Data & AI'),
  S('scikit-learn', 'Data & AI', ['sklearn']),
  S('LLM', 'Data & AI', ['LLMs', 'Large Language Models', 'Generative AI', 'GenAI']),
  S('Prompt Engineering', 'Data & AI'),
  S('RAG', 'Data & AI', ['Retrieval Augmented Generation']),
  S('Power BI', 'Data & AI'),
  S('Tableau', 'Data & AI'),
  S('Excel', 'Data & AI', ['Microsoft Excel']),
  // Practices / soft
  S('Agile', 'Practices', ['Scrum', 'Kanban']),
  S('Problem Solving', 'Practices'),
  S('Communication', 'Practices'),
  S('Team Leadership', 'Practices', ['Leadership', 'Mentoring']),
  S('Code Review', 'Practices'),
  S('Debugging', 'Practices'),
  S('Performance Optimization', 'Practices', ['Performance Tuning', 'Optimization']),
  S('Responsive Design', 'Frontend', ['Responsive Web Design', 'Mobile-First']),
  S('Accessibility', 'Frontend', ['a11y', 'WCAG']),
  S('SEO', 'Frontend'),
  S('PWA', 'Frontend', ['Progressive Web App', 'Progressive Web Apps']),
];

export interface SkillHit {
  name: string;
  category: string;
  /** JD weight: 1 for required, 0.5 when only under a "nice to have" section. */
  weight?: number;
  /** Line from the source text where the skill appears (evidence). */
  evidence: string;
  mentions: number;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function aliasRegex(alias: string): RegExp {
  // Word-ish boundaries that still work for C++, C#, Node.js, CI/CD.
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(alias)}(?![A-Za-z0-9])`, 'gi');
}

function cleanLine(line: string): string {
  return line.replace(/^[\s•\-*·>]+/, '').replace(/\s+/g, ' ').trim();
}

/** Extract every dictionary skill present in `text`, with evidence. */
export function extractSkills(text: string): SkillHit[] {
  const lines = text.split(/\r?\n/);
  const hits: SkillHit[] = [];

  for (const skill of SKILLS) {
    let mentions = 0;
    let evidence = '';
    for (const alias of skill.aliases) {
      const matches = text.match(aliasRegex(alias));
      if (matches) mentions += matches.length;
      if (!evidence && matches) {
        const line = lines.find((l) => aliasRegex(alias).test(l));
        if (line) evidence = cleanLine(line).slice(0, 220);
      }
    }
    if (mentions > 0) {
      hits.push({ name: skill.name, category: skill.category, evidence, mentions });
    }
  }
  return hits;
}

export interface DeterministicAnalysis {
  score: number | null;
  formula: string;
  jdSkillCount: number;
  matched: SkillHit[];
  missing: Array<{ name: string; category: string; jdEvidence: string; weight: number }>;
  resumeOnlySkills: string[];
  categoryBreakdown: Array<{ category: string; matched: number; total: number }>;
}

/**
 * Score = round(100 × matched JD skill weight ÷ total JD skill weight).
 * Required skills weigh 1; skills appearing only after a "nice to have /
 * bonus / preferred" heading weigh 0.5. Shown verbatim in the UI.
 */
export function analyzeDeterministic(resumeText: string, jobDescription: string): DeterministicAnalysis {
  const resumeSkills = extractSkills(resumeText);
  const jdSkills = extractSkills(jobDescription);
  const resumeNames = new Set(resumeSkills.map((s) => s.name));

  const niceIdx = jobDescription.search(/nice to have|bonus|preferred qualifications/i);
  const weightOf = (hit: SkillHit): number => {
    if (niceIdx < 0) return 1;
    const def = SKILLS.find((d) => d.name === hit.name);
    const firstIdx = Math.min(
      ...(def?.aliases ?? [hit.name]).map((a) => {
        const m = aliasRegex(a).exec(jobDescription);
        return m ? m.index : Number.POSITIVE_INFINITY;
      }),
    );
    return firstIdx > niceIdx ? 0.5 : 1;
  };
  for (const hit of jdSkills) hit.weight = weightOf(hit);

  const matched = jdSkills
    .filter((s) => resumeNames.has(s.name))
    .map((s) => ({ ...resumeSkills.find((r) => r.name === s.name)!, weight: s.weight }))
    .sort((a, b) => b.mentions - a.mentions);

  const missing = jdSkills
    .filter((s) => !resumeNames.has(s.name))
    .map((s) => ({ name: s.name, category: s.category, jdEvidence: s.evidence, weight: s.weight ?? 1 }));

  const totalWeight = jdSkills.reduce((sum, s) => sum + (s.weight ?? 1), 0);
  const matchedWeight = matched.reduce((sum, s) => sum + (s.weight ?? 1), 0);
  const score = jdSkills.length === 0 ? null : Math.round((matchedWeight / totalWeight) * 100);

  const byCategory = new Map<string, { matched: number; total: number }>();
  for (const s of jdSkills) {
    const entry = byCategory.get(s.category) ?? { matched: 0, total: 0 };
    entry.total += 1;
    if (resumeNames.has(s.name)) entry.matched += 1;
    byCategory.set(s.category, entry);
  }

  return {
    score,
    formula:
      jdSkills.length === 0
        ? 'No dictionary skills were detected in the job description, so no score was computed.'
        : `Score = matched JD skill weight (${matchedWeight}) ÷ total JD skill weight (${totalWeight}) × 100 = ${score}. Required skills weigh 1, "nice to have" skills weigh 0.5. Computed in code from a curated skills dictionary — the AI model does not set this number.`,
    jdSkillCount: jdSkills.length,
    matched,
    missing,
    resumeOnlySkills: resumeSkills.filter((s) => !jdSkills.some((j) => j.name === s.name)).map((s) => s.name),
    categoryBreakdown: [...byCategory.entries()]
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.total - a.total),
  };
}

/** Pull bullet-like lines out of a resume for rewrite suggestions. */
export function extractBullets(resumeText: string, max = 12): string[] {
  const bullets = resumeText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^[•\-*·]/.test(l))
    .map(cleanLine)
    .filter((l) => l.length >= 25 && l.length <= 300);
  if (bullets.length >= 3) return bullets.slice(0, max);
  // Fallback: longish sentences.
  return resumeText
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 260)
    .slice(0, max);
}
