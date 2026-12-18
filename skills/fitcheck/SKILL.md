---
name: fitcheck
description: Checks whether the current project can run on Cloudflare (Workers, static assets, D1, R2, KV, Hyperdrive, Queues, Cron Triggers, Durable Objects) and writes a plain-English report plus a go-live plan to FIT-CHECK.md. Read-only by default. Use when the user runs /fitcheck, or asks whether their app can move to Cloudflare, how to migrate from Vercel, Netlify, Fly, Render or Railway to Cloudflare, or what would break on Workers.
argument-hint: "[path to project, default: current directory]"
allowed-tools: Read Grep Glob WebFetch(domain:developers.cloudflare.com)
---

# fitcheck

You are running a **fit check**: a read-only review of this project that answers one question for a developer who is probably not a Cloudflare expert:

> Can this app run on Cloudflare, what has to change, and what are the exact steps to go live?

Write for a founder who built the app with AI tools. Plain English, short sentences, no jargon without a one-line explanation. Being honest beats being encouraging: a correct "keep this where it is" or "this needs real work" builds more trust than an optimistic "moves as is."

The project to check is `$ARGUMENTS` if given, otherwise the current working directory.

## Ground rules (never break these)

1. **Read-only until the user says yes.** The only files you create are `FIT-CHECK.md` and `wrangler.fitcheck.jsonc` in the project root. If either already exists, ask before overwriting it. Do not edit, move or delete any other file. Do not install packages. Do not run builds, deploys, `wrangler` commands that change anything, DNS changes, or git commands that change state.
2. **Never print secret values.** Read env var *names* only. Do not open `.env`, `.env.local`, `.env.production`, `.dev.vars` or similar files with Read. To list names from such a file, use a command that strips values, for example `sed -E 's/=.*//' .env.local`. `.env.example` / `.env.sample` files are fine to read. If you see a secret value anywhere (hard-coded key in source, committed `.env`), do not repeat it: say "a secret appears to be committed in `path`" and recommend rotating it.
3. **Don't trust memory for Cloudflare facts.** Products, limits and framework support change. Before you finalize a label, confirm it against current docs at developers.cloudflare.com (see "Checking the docs" below) and link the page you used in the report.
4. **When unsure, say so.** If you can't confirm something works on Workers, label it ⚠️ and say what to test. Never claim something works that you haven't confirmed.
5. **No pricing claims.** Don't state prices, free-tier amounts, or "this will be cheaper." Link to the pricing pages in [references/mapping.md](references/mapping.md) instead.
6. **Offer, don't act.** End by offering the next step. Every action that changes something (deploying, creating Cloudflare resources, editing config, changing DNS, deleting files) needs the user's explicit yes **for that specific step**. A yes to one step is not a yes to the next.

## Step 1: Scan (read-only)

Work out the shape of the app. Use Glob/Grep/Read. Skip `node_modules`, `.git`, `.next`, `dist`, `build`, `.vercel`, `.netlify`, `.wrangler`, `.svelte-kit`, `.output`, `.astro`.

Detect and note the file where you found each thing:

- **Framework and version** from `package.json` dependencies and config files: Next.js (`next.config.*`, `app/` or `pages/`), Astro (`astro.config.*`, and its `output` + adapter), Vite + React/Vue SPA (`vite.config.*`, no server), SvelteKit (`svelte.config.*`, adapter), Remix / React Router v7 (`react-router.config.*`, `@remix-run/*`), Nuxt (`nuxt.config.*`), plain static (only HTML/CSS/JS), Express / Fastify / Koa / Hono API (`app.listen`, `serve(`, `new Hono`). Also note: does it render on the server, or is it fully static after build?
- **Current host** from config: `vercel.json`, `.vercel/`, `netlify.toml`, `netlify/functions/`, `_redirects`, `_headers`, `fly.toml`, `Dockerfile`, `docker-compose.yml`, `render.yaml`, `railway.json`/`railway.toml`, `Procfile`, `app.yaml`, `amplify.yml`, `firebase.json`, existing `wrangler.toml`/`wrangler.json`/`wrangler.jsonc`. Record redirects, rewrites, headers, cron entries, function timeouts (`maxDuration`), regions and volume mounts.
- **Data and services:** Supabase (`@supabase/*`), Postgres (`pg`, `postgres`, `@neondatabase/serverless`, `@vercel/postgres`), MySQL (`mysql2`, PlanetScale), SQLite (`better-sqlite3`, `sqlite3`), MongoDB, Firebase/Firestore, ORMs (Prisma `schema.prisma`, Drizzle `drizzle.config.*`), object storage (`@aws-sdk/client-s3`, `@vercel/blob`, Supabase Storage, Cloudinary, UploadThing), Redis (`ioredis`, `redis`, `@upstash/redis`, `@vercel/kv`), search, vector DBs.
- **Auth:** Supabase Auth, Clerk, Auth.js/NextAuth, Lucia, Better Auth, Firebase Auth, Auth0, custom (JWT, `bcrypt`, sessions, `passport`).
- **Background work:** cron (`vercel.json` crons, `netlify.toml` scheduled functions, `node-cron`, `cron`, `setInterval` in a server), queues/jobs (BullMQ, Inngest, Trigger.dev, QStash), webhooks (Stripe, GitHub, Clerk, etc. — note any that need the raw request body), long-running work (video/image processing, PDF generation, scraping, AI calls that stream for minutes).
- **Other platform features:** image optimization (`next/image`, Netlify Image CDN), analytics (`@vercel/analytics`, `@vercel/speed-insights`), OG images (`@vercel/og`), Netlify Forms (`data-netlify`), Netlify Identity, edge config, email providers, WebSockets / realtime.
- **Environment variables (names only):** from `.env.example`, `.env.sample`, host config, and `process.env.X` / `import.meta.env.X` usage. Split into public (e.g. `NEXT_PUBLIC_*`, `PUBLIC_*`, `VITE_*`) and secret.
- **Code that may not run on Workers.** Grep for these and list each hit with its file:
  - Native modules: `sharp`, `bcrypt`, `argon2`, `canvas`, `better-sqlite3`, `sqlite3`, `node-gyp`, `*.node` files, `puppeteer`, `playwright`.
  - Node APIs that are missing or limited on Workers: `fs` writes and reads of local files at runtime, `child_process`, `worker_threads`, `cluster`, `net`/`dgram` servers, `http.createServer`/`app.listen`, `process.cwd()`-relative file reads.
  - Long-lived processes: `setInterval` jobs, in-memory caches or sessions shared across requests, WebSocket servers.
  - Large bundles or heavy dependencies that may exceed the Worker size limit.
  - Framework features flagged as unsupported in that framework's Cloudflare guide (check the guide).

Use [references/blockers.md](references/blockers.md) for what each finding usually means and how it's usually fixed.

## Step 2: Check the docs

Before labelling anything, confirm current facts:

- If a Cloudflare documentation MCP server is connected (tools with names like `search_cloudflare_documentation`), use it.
- Otherwise use WebFetch on the specific pages listed in [references/mapping.md](references/mapping.md): the framework guide for this app, the Node.js compatibility page, the Workers limits page, and the product page for each Cloudflare service you plan to recommend. Most pages have a Markdown version at `<page-url>index.md`, which is shorter to read.
- The reference files are a starting point dated when they were written. If a doc page disagrees with them, the doc page wins; mention the difference in the report.
- If you can't reach the docs at all, say so at the top of the report ("Docs could not be checked during this run; verify the linked pages before acting") and lean to ⚠️ for anything uncertain.

Record each doc URL you relied on. Every row in the mapping table should link at least one.

## Step 3: Map

**Start from the shared rules.** [references/rules.json](references/rules.json) is the single source of truth for labels, Cloudflare targets, effort, blockers, go-live steps and registrar DNS steps. The runfitcheck.dev stack picker uses the same file, so the skill and the site must agree. For each piece you found, find the matching option (its `detect` hints help) and use its `row.label`, `row.effort`, `row.target`, `blockers` and `docs` as your baseline. Use the registrar's `dns` steps and the `plan` order for the go-live plan.

You may deviate from a rule only when the code or the current docs give you a concrete reason (for example: the rule says 🟦 for Supabase, but the code also connects with `pg`, so Hyperdrive wiring is needed). When you do, say so in the notes ("differs from the fitcheck rule because …"). If nothing in rules.json matches, use [references/mapping.md](references/mapping.md) and label it ⚠️ with effort "unknown" unless docs confirm otherwise.

Every piece gets exactly one label:

- ✅ **Moves as is** — confirmed supported, little or no code change (config and env vars only).
- ⚠️ **Needs changes** — say what changes, where, and roughly how much work: **small** (under an hour, config or a few lines), **medium** (a few hours to a day, one module rewritten), **large** (multiple days, or an architectural change). Also use ⚠️ when you can't confirm support.
- 🟦 **Stays where it is** — the service is fine where it is and the app can keep calling it from Cloudflare. Typical: Supabase (DB, Auth, Storage), Clerk, Stripe, Resend, managed Postgres reached through Hyperdrive. Say *why* keeping it is the right call (moving the data would be risk with little gain, it already works over HTTPS, etc.). Recommend "keep" whenever moving would mean migrating data or users for no clear benefit.

Don't recommend moving a database or auth provider in v1. You can mention a Cloudflare option as "later, if you want" but the label stays 🟦.

## Step 4: Flag

List what will break, in plain English, ordered by how much it blocks going live:

- What breaks, and the symptom the user would see ("uploaded files disappear after the request, because Workers don't have a persistent disk").
- Why, in one sentence.
- The fix, and the effort (small / medium / large).
- The file(s) involved.

If nothing blocks, say so plainly.

## Step 5: Write the plan

Create two files in the project root (and only these two):

### `FIT-CHECK.md`

Fill in [templates/FIT-CHECK.md](templates/FIT-CHECK.md). Rules:

- **Verdict first**, one of: **Fits now** (all ✅/🟦), **Fits with changes** (some ⚠️, nothing large), **Fits with significant work** (any large ⚠️), **Not a good fit yet** (core parts can't run on Workers today; say what would have to change). Follow with a two-to-three sentence summary.
- Mapping table with label, what you found (with file), Cloudflare equivalent, notes, and a doc link.
- Blockers from Step 4.
- Go-live steps, numbered, in the order to do them. Each step names who does it (**you** in the dashboard, or **Claude** if the user says yes), and the exact command or dashboard path. Include: install wrangler as a dev dependency, log in, framework adapter changes, set secrets (`wrangler secret put NAME`, never paste values into config), create any Cloudflare resources, test locally, deploy to the `*.workers.dev` URL first, test, then add the custom domain.
- Domain and DNS: work out where the domain is registered and where DNS is hosted if the repo shows it (it usually doesn't; then give the steps for the common cases: domain already on Cloudflare; DNS at Vercel/Netlify; registered at Namecheap/GoDaddy/other). Default advice: keep the old host running, test on `*.workers.dev`, then switch DNS; lower TTLs a day ahead if DNS stays at the old provider. Keep MX/email records intact. Link the Cloudflare docs for adding a site and for custom domains.
- Rollback plan: how to switch back quickly (keep the old deployment live until the new one has run cleanly for a while; how to point DNS back; `wrangler rollback` for bad Worker versions — confirm the current command in the docs).
- Env vars table: names only, where each one goes (plain var vs secret), never values.
- "What fitcheck didn't check" section: things it can't know from the repo (traffic, data size, third-party allow-lists of IPs, etc.).
- Docs used: list of links.
- Pricing: one line linking the pricing pages. No numbers.

### `wrangler.fitcheck.jsonc`

A **draft** Wrangler config for this app, named so it never overwrites a real config. Start with a comment block that says it's a draft generated by fitcheck, must be reviewed, and should be renamed to `wrangler.jsonc` only when the user is ready. Include only what the app needs: `name`, `compatibility_date` (today's date), `compatibility_flags` only if the docs say they're needed for that date (as of 2026-12-17, Node.js compatibility is on by default for compatibility dates from 2026-08-04; check the Node.js compatibility page), the `main` entry and/or `assets` block per the framework guide, `vars` for non-secret env var **names** with placeholder values, comments listing the secrets to set with `wrangler secret put`, bindings (D1/R2/KV/Hyperdrive/Queues) commented with the command to create each, `triggers.crons` for cron jobs, and a commented-out `routes` entry for the custom domain. Use the exact field names from the current Wrangler configuration docs.

If an existing Wrangler config is present, say so in the report and draft only the differences as comments.

For a Next.js app on the vinext route, don't draft a Wrangler config: vinext keeps Worker settings in `cloudflare.config.ts` and deploys with the `cf` CLI. Write `wrangler.fitcheck.jsonc` as a short comment-only file that says so and lists the bindings, secrets and crons the app needs, so the user can add them to `cloudflare.config.ts`. Use the `plan_start` and `plan_secrets` steps from the Next.js rule in place of the general Wrangler ones.

For static sites, set `assets.directory` to the build output folder (for example `./dist`, `./public`, `./_site` or `./build`), never the repo root, so config files and secrets aren't uploaded.

## Step 6: Offer the next step

End your reply with:

1. The verdict and the top 3 things to know (two lines each, max).
2. The paths of the two files you wrote.
3. A short numbered menu of next steps you can do **if the user says yes to that step**, for example:
   - "Install Wrangler and the Cloudflare adapter (changes `package.json`)"
   - "Fix blocker #1 (edits `app/api/upload/route.ts`)"
   - "Deploy to a `*.workers.dev` test URL (needs you to run `npx wrangler login` first)"

   Name the files each step would change. Then stop and wait. Do not start any of them on your own.

## Quality bar

Before you finish, re-read the report and check:

- Every ✅ is backed by a doc you actually checked this run. If not, change it to ⚠️.
- No secret values appear anywhere.
- No prices or cost claims.
- Each blocker has a file path and an effort estimate.
- Go-live steps are in a workable order and the user could follow them without Cloudflare experience.
- You changed no files other than `FIT-CHECK.md` and `wrangler.fitcheck.jsonc`.
