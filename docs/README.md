# Meta Auto-Commenter — Documentation

Production documentation for the multi-tenant SaaS that auto-replies to
Facebook Page and Instagram Business comments in the commenter's language,
exactly once per comment.

This package covers the 17 standard deliverables (architecture, DB schema,
OAuth/webhook/AI flows, sequence diagrams, API surface, security, deployment,
roadmap). Every section is derived from the actual code — it documents what is
built, not an aspiration.

| Doc | Covers |
| --- | --- |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System architecture, folder structure, component map, and the four core sequence diagrams (OAuth, webhook→reply, AI processing, cron sweep) |
| [DATABASE.md](./DATABASE.md) | Full PostgreSQL schema (migrations 0001–0004), ERD, RLS model, dedupe/idempotency invariants, claim/sweep functions |
| [API.md](./API.md) | Every endpoint: method, auth mechanism, request/response |
| [SECURITY.md](./SECURITY.md) | Token encryption, RLS isolation, webhook + signed_request validation, CSRF, rate limiting, audit logging, data deletion |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Meta app setup, Google service account, Supabase, Vercel, env vars, cron wiring, production strategy, scaling ceilings |
| [ROADMAP.md](./ROADMAP.md) | Deferred spec items and future work, honestly scoped |

## One-paragraph summary

A business owner logs in with Facebook (Facebook Login for Business), picks
which Pages to automate, and connected Instagram Business accounts come along
automatically. Meta delivers each new comment to a webhook; the platform
verifies the HMAC signature, dedupes on `(platform, comment_id)`, classifies
the comment with Claude (query type + language + name/city), looks up the
tenant's Google-Sheet reply template for that type × language, fills
`[Name]`/`[City]` placeholders, and posts the reply through the Graph API — all
behind a state machine engineered so a comment is **never replied to twice**.
Stack: **Next.js 16 on Vercel + Supabase (Postgres/Auth/RLS/pg_cron)** with no
other infrastructure.

## Tech stack (as built)

- **Frontend/Backend:** Next.js 16 (App Router, RSC + Server Actions), TypeScript, Tailwind v4
- **Data/Auth:** Supabase — PostgreSQL, Supabase Auth (custom FB bridge), Row Level Security, pg_cron + pg_net
- **AI:** Anthropic Claude (`claude-haiku-4-5`) via forced tool-use classification
- **Knowledge base:** Google Sheets (service-account read) synced to `response_templates`
- **Deploy:** Vercel

> The original spec listed Prisma and Redis as *optional*; neither is used —
> Supabase + pg_cron covers persistence, queueing, and scheduling.
