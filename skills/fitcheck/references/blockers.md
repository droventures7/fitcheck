# Common blockers and fixes

What usually breaks when an app built for Vercel, Netlify or a long-running Node server moves to Cloudflare Workers, and the usual fix. Last checked: **2026-12-17**. Confirm against the linked docs before writing a blocker into a report, and phrase each one for a non-expert: what the user would see, why, what to do, how much work.

## Runtime

### Native modules (`sharp`, `bcrypt`, `argon2`, `canvas`, `better-sqlite3`, `sqlite3`, anything with a `.node` binary or `node-gyp`)
- **What happens:** the build fails or the import throws at runtime.
- **Why:** Workers run JavaScript and WebAssembly, not compiled Node.js add-ons. (The Node.js compatibility page doesn't list native add-ons as supported. Don't claim they work.)
- **Fix:** swap for a pure-JS or WASM package, or a Cloudflare service:
  - `sharp` → [Cloudflare Images](https://developers.cloudflare.com/images/) transformations, or do resizing client-side / in the storage provider (e.g. Supabase image transforms).
  - `bcrypt`/`argon2` → `bcryptjs` (reads existing bcrypt hashes) or Web Crypto PBKDF2. Never change the hash format without a plan for existing users.
  - `better-sqlite3` → D1.
  - `puppeteer`/`playwright` → [Browser Rendering](https://developers.cloudflare.com/browser-rendering/) (verify it fits the use case).
- **Effort:** small (bcrypt → bcryptjs) to medium (image pipeline).

### Writing files and expecting them to stick around (`fs.writeFile`, `multer({ dest })`, uploads folder, Fly/Docker volumes)
- **What happens:** the code may run, but the file is gone on the next request. Anything that saves uploads, caches to disk or reads its own writes later breaks.
- **Why:** Workers have a virtual, in-memory file system. `/tmp` is writable but [per request and not persistent](https://developers.cloudflare.com/workers/runtime-apis/nodejs/fs/); its size counts against the 128 MB memory limit. `/bundle` is read-only.
- **Fix:** write to R2 (or keep the existing storage provider: S3, Supabase Storage). For uploads, stream the request body straight to storage instead of a temp file. Replace `multer` with `request.formData()`.
- **Effort:** small (temp file that's read back in the same request: may already work, but note memory) to medium (anything persistent).

### `app.listen` / long-running server
- **What happens:** nothing is listening; there's no always-on process.
- **Why:** Workers handle one request at a time per invocation; there's no server process to keep alive.
- **Fix:** Express: wrap with `httpServerHandler` from `cloudflare:node` ([tutorial](https://developers.cloudflare.com/workers/tutorials/deploy-an-express-app/)). Other frameworks: use the framework's Cloudflare adapter, or port routes to Hono.
- **Effort:** small for the wiring; the real work is in the dependencies.

### In-process timers and memory (`setInterval`, `node-cron`, in-memory caches/sessions/rate limits)
- **What happens:** timers never fire on schedule; in-memory state is lost or differs between requests.
- **Why:** there's no long-lived process, and requests can hit different isolates.
- **Fix:** [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) for schedules; KV, D1, or [Durable Objects](https://developers.cloudflare.com/durable-objects/) for shared state.
- **Effort:** small–medium.

### `child_process`, `worker_threads`, `cluster`, `vm`, `http2`
- **What happens:** imports succeed but calls don't work (non-functional stubs, per the [Node.js compatibility page](https://developers.cloudflare.com/workers/runtime-apis/nodejs/) as of 2026-12-17).
- **Fix:** remove or move that work to another service (a container, a queue consumer elsewhere).
- **Effort:** medium–large.

### Raw TCP clients (`pg`, `mysql2`, `ioredis`, `redis`, MongoDB driver)
- **What happens:** may work, may not, depending on the driver and setup.
- **Why:** Workers can open TCP sockets, but database connections from Workers should go through [Hyperdrive](https://developers.cloudflare.com/hyperdrive/) for pooling. Redis/Mongo driver support varies.
- **Fix:** Postgres/MySQL → Hyperdrive. Redis → an HTTP-based Redis (e.g. Upstash REST), KV, or Durable Objects. Mongo → check the vendor's Workers docs.
- **Effort:** small (Hyperdrive wiring) to medium (Redis rewrite).
- **Label:** ⚠️ unless you've confirmed the specific driver in docs.

### CPU-heavy or long work (image/video processing, PDF generation, big AI batch jobs)
- **What happens:** requests time out or hit CPU limits.
- **Why:** [Limits](https://developers.cloudflare.com/workers/platform/limits/) cap CPU time per request (lower on Free than Paid) and memory at 128 MB.
- **Fix:** Queues or Workflows for background work; offload heavy processing to a dedicated service.
- **Effort:** medium–large.

### Big bundles
- **What happens:** deploy fails with a size error.
- **Why:** Worker size is capped (check current number on the [limits page](https://developers.cloudflare.com/workers/platform/limits/)).
- **Fix:** trim heavy dependencies, move assets to static assets or R2.
- **Effort:** varies. Only flag if the dependency list suggests a risk (e.g. bundling a headless browser, large ML models).

## Host-specific features

| Feature | What breaks | Fix | Effort |
|---|---|---|---|
| Vercel Cron (`vercel.json` `crons`) | Jobs stop running | Cron Triggers + `scheduled()` handler calling the same logic. Remove the `CRON_SECRET` check or keep it if the route stays public. | small |
| `maxDuration` / function timeouts | Different limits model | Check the limits page; move long work to Queues/Workflows. | small–medium |
| `@vercel/analytics`, `@vercel/speed-insights` | Silently stop reporting | Remove; use Cloudflare Web Analytics or another tool. | small |
| `@vercel/og` | May not run as-is | Verify; or use a Workers-compatible OG library. | small–medium |
| `@vercel/blob`, `@vercel/kv`, `@vercel/postgres`, Edge Config | Vercel-only SDKs | R2 / KV / Hyperdrive. Data needs moving. | medium |
| `next/image` default loader | Images not optimized, or errors | Cloudflare Images loader, or `unoptimized: true` while migrating. | small |
| Netlify Forms (`data-netlify="true"`) | Form submissions go nowhere | Worker route that validates and stores (D1) or emails; or a form service. | small–medium |
| Netlify Functions (`netlify/functions/*`) | 404 at `/.netlify/functions/...` | Port to Worker routes (`fetch(request, env)`); update form `action`s and client calls. | small per function |
| Netlify Identity | Logins stop working | Move to another auth provider. Users must be migrated. | large |
| `netlify.toml` / `vercel.json` redirects and headers | Redirects/headers stop applying | `_redirects` / `_headers` in the static assets directory, or Redirect Rules. | small |
| Netlify/Vercel adapters (`@astrojs/netlify`, `@sveltejs/adapter-vercel`, etc.) | Build targets the wrong platform | Swap for the Cloudflare adapter, or drop it for static output. | small |
| Fly/Render volumes | Data on disk has no equivalent | R2 or D1, plus a data move. | medium–large |
| Dockerfile-only apps with system packages (ffmpeg, ImageMagick, Python) | Can't run on Workers | Keep on the current host, or look at [Cloudflare Containers](https://developers.cloudflare.com/containers/) (verify current status). | large / keep |

## Things that look scary but usually aren't

- **Supabase, Clerk, Stripe, Resend, Postmark:** they're HTTPS APIs. Keep them (🟦). The work is env vars and adding the new domain to allowed redirect/callback URLs.
- **`process.env`:** with Node.js compatibility on, `process.env` can be populated from bindings — confirm in the [env vars docs](https://developers.cloudflare.com/workers/configuration/environment-variables/) for the date/flags in use. In frameworks, use the framework's documented way to read Cloudflare env.
- **Webhooks:** fine on Workers. Read the raw body with `request.text()` for signature checks.
