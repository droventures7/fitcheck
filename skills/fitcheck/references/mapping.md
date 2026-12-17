# Mapping guide: what you found → Cloudflare

> [rules.json](rules.json) is canonical for labels, targets, effort and steps, and is shared with runfitcheck.dev. This file is longer background for cases the rules don't cover. If the two disagree, rules.json wins; fix this file.

Last checked against developers.cloudflare.com: **2026-12-17**. This is a starting point, not the source of truth. Before you use a row in a report, open the linked page and confirm it still says the same thing. Tip: most doc pages have a Markdown version at `<page-url>index.md` (e.g. `https://developers.cloudflare.com/workers/platform/limits/index.md`), which is cheaper to read.

If a Cloudflare docs MCP server is connected, prefer it. Users can add it with:

```
claude mcp add --transport http cloudflare-docs https://docs.mcp.cloudflare.com/mcp
```

## Always check these

| Page | Why |
|---|---|
| [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) | CPU time, memory (128 MB), Worker size, startup time, subrequests, static asset file counts and sizes. Differ between Free and Paid. |
| [Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/) | Which `node:*` modules work, which are partial, which are non-functional stubs. |
| [Compatibility flags / dates](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) | As of 2026-12-17 the Node.js compatibility page says Node.js compatibility is on by default for `compatibility_date` 2026-08-04 or later. Confirm before leaving `nodejs_compat` out of a draft config. |
| [Migration guides index](https://developers.cloudflare.com/workers/static-assets/migration-guides/) | Official guides from Vercel, Netlify, Pages, Firebase Hosting, GitHub Pages. |
| [Vercel → Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/) | Maps Vercel features, env vars, caching and domains. |
| [Netlify → Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/netlify-to-workers/) | Same for Netlify. |

## Hosting and frameworks

All framework guides: https://developers.cloudflare.com/workers/framework-guides/

As of 2026-12-17, Cloudflare recommends **Workers (with static assets)** over Pages for new projects ([Pages landing page](https://developers.cloudflare.com/pages/)). Recommend Workers unless the user is already on Pages.

| Found | Cloudflare path | Typical label | Notes | Docs |
|---|---|---|---|---|
| Plain static site / SSG output | Workers static assets (`assets.directory`, no `main`) | ✅ | Set `not_found_handling` to `"404-page"` if there's a 404.html. | [Static site generation](https://developers.cloudflare.com/workers/static-assets/routing/static-site-generation/), [Static assets](https://developers.cloudflare.com/workers/static-assets/) |
| Vite + React (or Vue) SPA | Workers static assets, `not_found_handling: "single-page-application"`, optionally `@cloudflare/vite-plugin` | ✅ | | [React guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/react/), [SPA routing](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/) |
| Next.js | **vinext** (Cloudflare's recommended default as of 2026-12-17, in **beta**). `npx vinext check` first. | ⚠️ (beta; run the check) | Supports App + Pages Router, RSC, Server Actions, ISR (stale-while-revalidate), `middleware.ts`/`proxy.ts`. Image optimization only partial. Never label a production Next.js app ✅ without the user running `npx vinext check`. | [Next.js guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/), [Vercel → Workers for Next.js](https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/nextjs/), [vinext compatibility](https://vinext.dev/compatibility) |
| Next.js already on OpenNext | `@opennextjs/cloudflare` | ⚠️ | Cloudflare now points new apps at vinext. OpenNext does not support Node.js middleware (Next.js 15.2+). | [OpenNext guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/) |
| Astro, static output | Workers static assets (`assets.directory: "./dist"`), no adapter needed | ✅ | Remove host-specific adapter (e.g. `@astrojs/netlify`) if it's only used for static output. | [Astro guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/astro/) |
| Astro, on-demand rendering | `@astrojs/cloudflare` (`npx astro add cloudflare`) | ⚠️ small | Astro 6 / adapter v13+: bindings via `import { env } from "cloudflare:workers"`; `Astro.locals.runtime` removed. | [Astro guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/astro/) |
| SvelteKit | `@sveltejs/adapter-cloudflare` | ⚠️ small (adapter swap) | | [SvelteKit guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/sveltekit/) |
| React Router v7 / Remix | Cloudflare Vite plugin | ⚠️ small–medium | Remix 3 has its own guide. | [React Router](https://developers.cloudflare.com/workers/framework-guides/web-apps/react-router/), [Remix](https://developers.cloudflare.com/workers/framework-guides/web-apps/remix/) |
| Nuxt | Nitro `cloudflare` preset | ⚠️ small | | [Nuxt guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/more-web-frameworks/nuxt/) |
| Hono | Native on Workers | ✅ | | [Hono guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/more-web-frameworks/hono/) |
| Express | `httpServerHandler` from `cloudflare:node` wrapping `app.listen` | ⚠️ (medium or more, depends on dependencies) | The app code can stay, but every dependency must work on Workers (no native modules, no local disk, no in-process timers). Check each one. | [Deploy an Express app](https://developers.cloudflare.com/workers/tutorials/deploy-an-express-app/) |
| Fastify / Koa / NestJS | Possibly via Node.js HTTP server support | ⚠️ | Unverified per-framework. Say so. | [Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/) |
| Netlify Functions / Vercel Functions | Worker routes or framework route handlers | ⚠️ small–medium per function | Rewrite handler signature to `fetch(request, env)`. Check timeouts against Workers limits. | Migration guides above |
| Redirects / headers (`vercel.json`, `netlify.toml`, `_redirects`, `_headers`) | `_redirects` / `_headers` files in static assets, or Redirect Rules | ✅–⚠️ small | Confirm syntax and limits. | [Static assets redirects](https://developers.cloudflare.com/workers/static-assets/redirects/), [Headers](https://developers.cloudflare.com/workers/static-assets/headers/) |

## Data and services

| Found | Cloudflare option | Default label | Notes | Docs |
|---|---|---|---|---|
| Supabase (Postgres, Auth, Storage, Realtime) via `@supabase/supabase-js` | Keep Supabase; call it over HTTPS from the Worker. | 🟦 | `supabase-js` talks HTTPS, so it doesn't need Hyperdrive. If the app also connects to Supabase Postgres directly (`pg`, Drizzle, Prisma), use Hyperdrive with Supabase's **direct** connection string. | [Hyperdrive + Supabase](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/supabase/) |
| Managed Postgres (Neon, RDS, Railway, Render, Fly Postgres) via TCP driver | Keep it; connect through **Hyperdrive** | 🟦 (+ ⚠️ small to wire Hyperdrive) | Fly Postgres on a private network may not be reachable from the internet — check. | [Hyperdrive](https://developers.cloudflare.com/hyperdrive/), [Connect to Postgres](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/) |
| MySQL / PlanetScale | Keep it; Hyperdrive | 🟦 | | [Connect to MySQL](https://developers.cloudflare.com/hyperdrive/examples/connect-to-mysql/) |
| Prisma | Works with Hyperdrive (Postgres) or D1 | ⚠️ (verify driver adapter setup) | | [Prisma + Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/prisma-orm/), [Prisma + D1](https://developers.cloudflare.com/d1/tutorials/d1-and-prisma-orm/) |
| Drizzle | Works with Hyperdrive | ✅–⚠️ small | | [Drizzle + Hyperdrive (Postgres)](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/drizzle-orm/) |
| SQLite file (`better-sqlite3`) | D1 (SQLite-based) | ⚠️ medium–large | Native module + local file: won't run. Moving data is a migration; v1 doesn't do it. | [D1](https://developers.cloudflare.com/d1/) |
| MongoDB / Firestore | Keep it, if its client works over HTTP/fetch | 🟦 / ⚠️ | Check whether the driver works on Workers. Don't claim it does. | |
| S3 / `@aws-sdk/client-s3` | Keep S3, or R2 (S3-compatible API) | 🟦 (or ⚠️ medium to move objects) | The AWS SDK can talk to R2's S3 API. Moving existing objects is a data migration. | [R2](https://developers.cloudflare.com/r2/), [R2 S3 API](https://developers.cloudflare.com/r2/api/s3/api/) |
| `@vercel/blob`, Netlify Blobs | R2 | ⚠️ medium | Host-specific SDK; rewrite calls and move objects. | [R2](https://developers.cloudflare.com/r2/) |
| Redis used as a cache | KV (eventually consistent) or keep Redis over HTTP (e.g. Upstash REST) | ⚠️ small–medium | `ioredis`/`redis` use raw TCP; check support before keeping. KV is not a drop-in for Redis data structures. | [KV](https://developers.cloudflare.com/kv/) |
| Redis for rate limits, locks, counters, sessions | Durable Objects, or keep an HTTP Redis | ⚠️ medium | | [Durable Objects](https://developers.cloudflare.com/durable-objects/) |
| `@vercel/kv`, Edge Config | KV | ⚠️ small–medium | | [KV](https://developers.cloudflare.com/kv/) |

## Auth

| Found | Default label | Notes |
|---|---|---|
| Supabase Auth | 🟦 | Keep. Works over HTTPS. Add the new domain to Supabase's allowed redirect URLs. |
| Clerk | 🟦 | Keep. Check Clerk's docs for Workers / the framework adapter; add the new domain in Clerk. |
| Auth.js / NextAuth | ⚠️ | Depends on adapter and runtime. Verify. Update callback URLs. |
| Custom JWT (`jsonwebtoken`) | ⚠️ small | Often works with Node.js compatibility; `jose` is the Web Crypto–native option. Verify. |
| `bcrypt` / `argon2` (native) | ⚠️ small–medium | Native modules won't load. Use a pure-JS implementation (e.g. `bcryptjs`) or Web Crypto (PBKDF2). Existing hashes must stay verifiable: check the replacement reads the same hash format. |
| Firebase Auth, Auth0 | 🟦 | Keep. Update allowed domains. |

## Background work

| Found | Cloudflare option | Default label | Docs |
|---|---|---|---|
| Vercel Cron, Netlify scheduled functions, `node-cron` | Cron Triggers (`triggers.crons` + `scheduled()` handler) | ⚠️ small (move the handler) | [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) |
| `setInterval` jobs inside a server | Cron Triggers, or Durable Object alarms | ⚠️ small–medium | [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/), [Durable Objects](https://developers.cloudflare.com/durable-objects/) |
| Job queues (BullMQ, etc.) | Queues | ⚠️ medium | [Queues](https://developers.cloudflare.com/queues/) |
| Multi-step / long-running jobs | Workflows | ⚠️ medium | [Workflows](https://developers.cloudflare.com/workflows/) |
| Inngest / Trigger.dev / QStash | Keep (they call your HTTP endpoint) | 🟦 | Check each vendor's Workers docs. |
| Webhooks (Stripe, etc.) | Worker route | ✅–⚠️ small | Raw body: read `await request.text()` before parsing. Stripe on Workers needs its fetch-based HTTP client and async signature check — verify in Stripe's docs. |

## Other platform features

| Found | Cloudflare option | Default label | Docs |
|---|---|---|---|
| `next/image` / image optimization | Cloudflare Images | ⚠️ | [Images](https://developers.cloudflare.com/images/) |
| `@vercel/analytics`, `@vercel/speed-insights` | Remove; Cloudflare Web Analytics or another tool | ⚠️ small | [Web Analytics](https://developers.cloudflare.com/web-analytics/) |
| `@vercel/og` | `workers-og` or Satori-based alternative, or keep if it runs | ⚠️ (verify) | |
| Netlify Forms | No built-in equivalent. A Worker route that stores to D1 / sends email, or a form service (Formspree, Tally, etc.) | ⚠️ small–medium | |
| Netlify Identity | Move to another auth provider | ⚠️ large | |
| Sending email (Resend, Postmark, SendGrid) | Keep provider (HTTPS API) | 🟦 | Cloudflare also has [Email Service](https://developers.cloudflare.com/email-service/). |
| WebSockets / realtime | Durable Objects | ⚠️ medium–large | [Durable Objects](https://developers.cloudflare.com/durable-objects/) |
| Env vars and secrets | `vars` in Wrangler config; secrets via `npx wrangler secret put NAME`; local dev via `.dev.vars` or `.env` | ✅ | [Env vars](https://developers.cloudflare.com/workers/configuration/environment-variables/), [Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) |

## Wrangler, domains, DNS

| Topic | Notes | Docs |
|---|---|---|
| Install | Per project: `npm i -D wrangler@latest`. Global install is discouraged. | [Install/update](https://developers.cloudflare.com/workers/wrangler/install-and-update/) |
| Login | `npx wrangler login` (browser OAuth), check with `npx wrangler whoami`. | [Commands](https://developers.cloudflare.com/workers/wrangler/commands/general/) |
| Config | Use `wrangler.jsonc`; field names per the configuration docs. | [Configuration](https://developers.cloudflare.com/workers/wrangler/configuration/) |
| Custom domain | `"routes": [{ "pattern": "app.example.com", "custom_domain": true }]`, or dashboard: Workers & Pages → your Worker → Settings → Domains & Routes → Add → Custom Domain. Needs an active Cloudflare zone; fails if the hostname already has a CNAME. www→apex needs a redirect rule. | [Custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) |
| Test URL | Deploy to `*.workers.dev` first. | [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) |
| Move DNS to Cloudflare | Add the site, copy existing records, turn off DNSSEC at the old registrar, change nameservers, wait for Active, re-enable DNSSEC. | [Full setup](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/) |
| Transfer registration | Optional, separate from DNS. Zone must be Active; domain over 60 days old and not transferred in the last 60 days. | [Transfer to Cloudflare Registrar](https://developers.cloudflare.com/registrar/get-started/transfer-domain-to-cloudflare/) |
| Rollback | Confirm the current command for rolling back Worker versions before writing it in a report. | [Rollbacks](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/) |

## Pricing (links only, never numbers)

- [Workers](https://developers.cloudflare.com/workers/platform/pricing/)
- [D1](https://developers.cloudflare.com/d1/platform/pricing/)
- [R2](https://developers.cloudflare.com/r2/pricing/)
- [KV](https://developers.cloudflare.com/kv/platform/pricing/)
- [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- [Queues](https://developers.cloudflare.com/queues/platform/pricing/)
- [Workflows](https://developers.cloudflare.com/workflows/reference/pricing/)
- [Hyperdrive](https://developers.cloudflare.com/hyperdrive/platform/pricing/)
