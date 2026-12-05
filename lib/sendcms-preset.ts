import { RepoVideoProject } from './video-types';

export const FPS = 30;
export const PADDING_FRAMES = 10;
export const BUFFER_FRAMES = 3;
export const TRANSITION_FRAMES = 6;
export const VOICE_TAIL_FRAMES = 6;
export const OUTRO_HOLD_FRAMES = 40;
export const SCENE_SOUND_LEAD_FRAMES = 3;

export const SENDCMS_PROJECT: RepoVideoProject = {
  meta: {
    fullName: 'DashingMZA/sendcms',
    owner: 'DashingMZA',
    repo: 'sendcms',
    topicName: 'SendcmsRepo',
    description:
      'SendCMS — contact-form backend for any website. Register domains, build forms, embed one script tag; submissions land in an inbox with spam filtering, email notifications, AI features, MCP, and a full admin control plane.',
    stars: 6,
    forks: 0,
    language: 'TypeScript',
    license: 'MIT',
    pushedAt: '2026-11-28T14:39:27Z',
    archived: false,
    homepage: 'https://sendcms.bond',
    fetchedDate: 'December 3, 2026',
    ownerImageUrl: '/repos/SendcmsRepo/owner.png',
    cardImageUrl: '/repos/SendcmsRepo/card.png',
  },
  warnings: [],
  hookQuestion: 'Still rebuilding contact form backends for every static site?',
  painBefore: {
    title: 'Before SendCMS',
    points: [
      'Custom API routes per site',
      'Manual CORS & spam checks',
      'Exposed keys or mail servers',
    ],
  },
  painAfter: {
    title: 'With SendCMS',
    points: [
      'One 7 KB script tag embed',
      'Origin allowlist & Turnstile',
      'Centralized dashboard inbox',
    ],
  },
  techStack: [
    { layer: 'Framework', tech: 'Next.js 16 App Router' },
    { layer: 'Database / ORM', tech: 'PostgreSQL + Prisma 7' },
    { layer: 'Auth', tech: 'Better Auth 1.7 (OAuth + Email)' },
    { layer: 'Email & SDK', tech: 'Resend / SMTP + 7 KB esbuild' },
  ],
  setupCommands: [
    'pnpm install',
    'cp .env.example .env',
    'pnpm db:generate',
    'pnpm db:migrate',
    'pnpm dev',
  ],
  embedSnippet: [
    '<script src="https://your-domain.com/forms/v1.js"',
    '  data-user-id="YOUR_USER_ID"',
    '  data-form-id="YOUR_FORM_ID"></script>',
    '<form data-cms-form>...</form>',
  ],
  features: [
    {
      title: 'Domain Verification & Allowlist',
      detail: 'Verify ownership via DNS TXT, meta tag, or file with strict Origin allowlisting.',
      tag: 'Security',
    },
    {
      title: '7 KB SDK + Anti-Spam Guard',
      detail: 'Vanilla-TS SDK with no-JS fallback, honeypot, Turnstile, rate limits, and idempotency.',
      tag: 'SDK',
    },
    {
      title: 'Unified Inbox & Email Retries',
      detail: 'Search, filter, and bulk-manage leads with Resend or SMTP outbox retries.',
      tag: 'Inbox',
    },
  ],
  facts: [
    {
      fact: 'Repository',
      detail: 'DashingMZA/sendcms (MIT License, active, pushed Nov 28, 2026)',
      source: 'meta.json',
    },
    {
      fact: 'Stars & Language',
      detail: '6 GitHub stars (fetched Dec 3, 2026) · Primary language: TypeScript',
      source: 'meta.json',
    },
    {
      fact: 'Core Purpose',
      detail: 'Centralized contact-form backend for Astro, Hugo, Next.js, WordPress, or plain HTML without server code or API keys on your site',
      source: 'README.md (lines 1–7)',
    },
    {
      fact: 'Technical Stack',
      detail: 'Next.js 16 App Router, PostgreSQL, Prisma 7, Better Auth 1.7, Resend/SMTP, shadcn/ui + Tailwind v4, Zod, esbuild (7 KB SDK), Vitest',
      source: 'README.md (Tech stack table)',
    },
    {
      fact: 'Quick Start Setup',
      detail: 'pnpm install -> cp .env.example .env -> pnpm db:generate -> pnpm db:migrate -> pnpm dev',
      source: 'README.md (Quick start)',
    },
    {
      fact: 'HTML Embed',
      detail: '<script src=".../forms/v1.js" data-user-id="..." data-form-id="..."></script> + <form data-cms-form>',
      source: 'README.md (Embed on your site)',
    },
    {
      fact: 'Feature 1',
      detail: 'Domain ownership verification (DNS TXT / meta tag / file) + Origin allowlist',
      source: 'README.md (Features)',
    },
    {
      fact: 'Feature 2',
      detail: '7 KB vanilla-TS SDK + no-JS fallback, honeypot, Turnstile, rate limits, idempotency',
      source: 'README.md (Features)',
    },
    {
      fact: 'Feature 3',
      detail: 'Inbox with search, filters, bulk actions + email notifications with outbox retries (Resend / SMTP)',
      source: 'README.md (Features)',
    },
  ],
  ctaSubtext: 'https://sendcms.bond',
  scenes: [
    {
      id: '01_hook',
      index: 0,
      label: 'The Problem',
      title: 'Contact forms without backend boilerplate',
      narration:
        'Tired of rebuilding contact form backends, spam filters, and email retries for every static website? Meet SendCMS, a centralized contact form backend where one script tag connects any site to a full inbox.',
      caption:
        'Tired of rebuilding form backends | and spam filters for every site? | Meet SendCMS: | one script tag connects any site | to a full dashboard inbox.',
      reveals: [],
      defaultDurationSec: 9.2,
    },
    {
      id: '02_pain',
      index: 1,
      label: 'Before & After',
      title: 'Zero server code on your site',
      narration:
        'Without a shared backend, every Astro, Hugo, or Next.js site needs its own API routes, CORS rules, bot checks, and mail servers. With SendCMS, there is zero server code and zero exposed keys.',
      caption:
        'Without a shared backend, | every static site needs API routes, | CORS rules, and mail servers. | With SendCMS, there is zero server code | and zero exposed API keys.',
      reveals: [
        [0.12, 'pop'],
        [0.52, 'pop'],
        [0.78, 'ding'],
      ],
      defaultDurationSec: 9.5,
    },
    {
      id: '03_intro',
      index: 2,
      label: 'Overview & Stack',
      title: 'TypeScript · MIT · Next.js 16 + Prisma 7',
      narration:
        'Built by DashingMZA in TypeScript under the MIT license, SendCMS currently has six GitHub stars as of December twenty twenty-six. Under the hood, it runs on Next.js sixteen, PostgreSQL, Prisma seven, and Better Auth.',
      caption:
        'Built by DashingMZA in TypeScript | under the MIT license, | with 6 GitHub stars as of Dec 2026. | Powered by Next.js 16, PostgreSQL, | Prisma 7, and Better Auth.',
      reveals: [
        [0.1, 'tick'],
        [0.35, 'tick'],
        [0.65, 'pop'],
      ],
      defaultDurationSec: 9.6,
    },
    {
      id: '04_setup',
      index: 3,
      label: 'Technical Setup',
      title: 'Self-host & embed in minutes',
      narration:
        'Self-hosting takes four commands: install packages with pnpm, copy the environment file with your database and OAuth secrets, run Prisma generate and migrate, then start dev. To embed, add the script tag and form attribute.',
      caption:
        'Self-hosting takes 4 quick commands: | install with pnpm and copy .env, | run db:generate and db:migrate, | then launch pnpm dev. | Embed via 1 script tag and data-cms-form.',
      reveals: [
        [0.08, 'pop'],
        [0.38, 'tick'],
        [0.68, 'pop'],
        [0.85, 'ding'],
      ],
      defaultDurationSec: 10.2,
    },
    {
      id: '05_features',
      index: 4,
      label: 'Key Features',
      title: 'Built for production websites',
      narration:
        'SendCMS packs three production essentials. First, domain verification via DNS, meta tag, or file. Second, a seven kilobyte SDK with honeypot, Turnstile, and rate limits. Third, a searchable inbox with Resend and SMTP retries.',
      caption:
        'SendCMS packs 3 core features: | 1. Domain verification & Origin allowlist. | 2. 7 KB SDK with Turnstile & rate limits. | 3. Searchable inbox with Resend | and SMTP outbox retries.',
      reveals: [
        [0.08, 'ding'],
        [0.32, 'pop'],
        [0.58, 'pop'],
        [0.82, 'pop'],
      ],
      defaultDurationSec: 10.0,
    },
    {
      id: '06_outro',
      index: 5,
      label: 'Get Started',
      title: 'One control plane for every form',
      narration:
        'Whether you ship client landing pages or static docs, SendCMS gives you one control plane for every form. Star DashingMZA slash sendcms on GitHub, and try the live demo at sendcms dot bond.',
      caption:
        'Shipping client sites or static docs? | Manage every form from 1 control plane. | Star DashingMZA/sendcms on GitHub | and visit sendcms.bond today.',
      reveals: [
        [0.08, 'ding'],
        [0.42, 'pop'],
        [0.72, 'tick'],
        [0.88, 'chime'],
      ],
      defaultDurationSec: 9.0,
    },
  ],
};
