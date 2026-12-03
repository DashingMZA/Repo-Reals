# Grounded Facts — DashingMZA/sendcms

Fetched on: December 3, 2026

| Fact | Detail | Source |
| :--- | :--- | :--- |
| Repository | `DashingMZA/sendcms` | `meta.json` (`full_name`) |
| Primary Problem | Contact-form backend for static and modern websites (Astro, Hugo, Next.js, WordPress, plain HTML) without server code or exposed API keys | `README.md` (lines 1–7) |
| Language & Stars | TypeScript, 6 stars (fetched Dec 3, 2026) | `meta.json` (`language`, `stargazers_count`) |
| License | MIT License (open source) | `meta.json` (`license.spdx_id`), `README.md` (line 109) |
| Maintenance Status | Active (`archived: false`, last pushed `2026-11-28T14:39:27Z`) | `meta.json` (`archived`, `pushed_at`) |
| Homepage | `https://sendcms.bond` | `meta.json` (`homepage`) |
| Technical Stack | Next.js 16 App Router, PostgreSQL, Prisma 7, Better Auth 1.7, Resend / SMTP, shadcn/ui + Tailwind v4, Zod, esbuild (7 KB SDK), Vitest | `README.md` (Tech stack table, lines 76–88) |
| Setup Commands | `pnpm install`, `cp .env.example .env`, `pnpm db:generate`, `pnpm db:migrate`, `pnpm dev` | `README.md` (Quick start, lines 20–35) |
| Embed Pattern | `<script src="https://your-domain.com/forms/v1.js" data-user-id="YOUR_USER_ID" data-form-id="YOUR_FORM_ID"></script>` + `<form data-cms-form>` | `README.md` (Embed on your site, lines 43–53) |
| Feature 1 | Domain ownership verification (DNS TXT / meta tag / file) + Origin allowlist | `README.md` (lines 11–13) |
| Feature 2 | 7 KB vanilla-TS SDK + no-JS fallback, honeypot, Turnstile, rate limits, idempotency | `README.md` (lines 12–14) |
| Feature 3 | Dashboard inbox with search, filters, bulk actions & email notifications with outbox retries (Resend / SMTP) | `README.md` (lines 14–16) |
