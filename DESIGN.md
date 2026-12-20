# HireReady AI — Design Direction (v2)

Kathiravan rejected v1 as AI-generated-looking and pointed to Dribbble's
modern-web-ui tag, asking for a free/common equivalent or a style mimic
(original code only), plus whatever was good from his saved reels.

## Research notes (honest)

- Dribbble tag page (https://dribbble.com/tags/modern-web-ui) was fetched as
  text: it lists shots (HR management UI, AI resume-writing UI, job-finding
  landing, fashion/finance/consultant landings) but the artwork itself is
  image-only and templates are paid. No Dribbble artwork, template, image or
  text was copied — only the general modern-web-UI language was taken:
  oversized typography, editorial whitespace, warm neutrals, one accent,
  bento/editorial sectioning, refined minimalism over glassmorphism.
- Free/common equivalents checked: 21st.dev (community shadcn components,
  free browsing), shadcn/ui (MIT), React Bits (free core, MIT + Commons
  Clause — already Kathiravan's preferred component source), Magic UI (MIT).
  The app has no Tailwind/shadcn setup, so rather than bolting on a registry,
  the redesign uses free libraries that fit the existing stack: **Motion**
  (animation) + **Lucide** (icons) — the exact stack named in his saved
  @techinsixty reel — with hand-built original components in that spirit
  (count-up score, staggered reveals, animated toggle).

## Chosen direction: "The Career Dossier" (editorial report)

One direction, committed: the product is a *report on you*, so it should
look like a well-set editorial document, not a SaaS dashboard.

- **Palette** from his saved @lilcoderman reel: dark olive `#414637`,
  bronze `#99744A`, cream `#DBC2A6`, extended into warm paper `#F6F1E7`,
  ink `#23271E`, hairlines `#DDD3BF`. One accent (bronze/olive). Dark mode:
  warm charcoal-olive, neutral, no glow.
- **Type**: Fraunces (characterful editorial serif) for headlines, the score
  numeral and pull-quotes; Instrument Sans for UI/body; IBM Plex Mono for
  section numbers, labels and meta — the mono-label + serif-display pairing
  is the anti-generic tell. Tabular numbers everywhere data appears.
- **Layout**: masthead with hairline rule → oversized serif headline with an
  italic accent word → two-column dossier (sticky input column, report
  column). Report sections are numbered (`01 Score`, `02 Skill match`, …)
  and separated by hairline rules and whitespace, not floating cards.
  Plain list rows with dividers for strengths/gaps; evidence snippets in
  small muted type; before/after rewrites as an editorial correction.
- **Motion** (Duet reel bar: fluid, continuous, never hard cuts):
  Motion-powered staggered section reveals, count-up score with an animated
  meter, skeleton + stepped progress while analysing (from his saved
  @vamshi.work loader reel), sun/moon morph toggle (saved @nick.the.designer),
  button arrow-slide micro-interactions, chat messages rising in.
  `prefers-reduced-motion` respected via MotionConfig.
- **Workflow** from saved reels: reference-first + locked style guide
  (@janustiu, @buildwithai.club Taste Skill idea), five review lenses
  (@imaginetechz) applied before delivery, screenshot-verify every screen.

## Explicitly avoided (AI tells)

Violet/pink gradients, glassmorphism, glow, purple SaaS hero, emoji icons,
generic rounded-card-everything dashboard, stock illustration blobs,
"✨ AI-powered" sparkle language.
