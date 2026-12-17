# Build log

Notes on anything confusing or slow while building fitcheck and deploying runfitcheck.dev on Cloudflare. Written as it happened, for the case study.

## 2026-12-17

- **Starting point.** Wrangler (Cloudflare's CLI) wasn't installed and the machine wasn't logged in to Cloudflare. First decision: global install or per-project dev dependency. Went per-project (`site/` has its own `wrangler`) so the version is pinned in the repo.
- **Next.js advice had changed under me.** Going in, I expected the answer for Next.js on Cloudflare to be the OpenNext adapter. The current Next.js guide now recommends **vinext** (a Vite-based reimplementation of the Next.js API, in beta) and treats OpenNext as the path for existing apps only. Anything written from memory, including AI-written migration advice, would have been out of date. This is exactly why fitcheck checks the docs on every run.
- **Pages vs Workers.** The Pages landing page now says to start new static sites and full-stack apps on Workers. Easy to miss if you land on old blog posts or tutorials that still say Pages.
- **`nodejs_compat` is on by default now, but not everywhere in the docs.** The Node.js compatibility page says it's on by default for compatibility dates from 2026-08-04. The Express tutorial and the Wrangler configuration page still show adding the flag. One of the test runs caught the mismatch itself. Not a blocker, but the kind of inconsistency that makes newcomers doubt which page to trust.
- **"Can Workers write files?" has a nuanced answer.** `node:fs` works, backed by an in-memory virtual file system. `/tmp` is writable but per request and counts against memory. So "uses fs" isn't automatically a blocker: what matters is whether the app expects files to persist. Took reading the fs page to get the wording right.
- **Limits are plan-dependent and moved.** CPU time is very different between Free and Paid, and the Worker size limit is now a single uncompressed number. Old numbers are all over the web.
- **Good: docs are agent-friendly.** Most pages have a Markdown version at `<url>index.md`, and there's a docs MCP server (`https://docs.mcp.cloudflare.com/mcp`). That made "check the docs every run" practical and cheap.
- **Good: official migration guides exist** for Vercel → Workers and Netlify → Workers, with per-framework subguides. They're not linked prominently from the Workers landing page; I found them through the framework guide.
- **Static site deploy is genuinely minimal.** For runfitcheck.dev: a `wrangler.jsonc` with `name`, `compatibility_date` and `assets.directory`, no Worker code. `wrangler dev` served it locally first try.
