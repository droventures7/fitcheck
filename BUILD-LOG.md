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
- **Login was smooth.** `npx wrangler login` opened the browser, one approval, done. `wrangler whoami` confirmed it.
- **Deploy was fast; the domain wasn't instant.** `npx wrangler deploy` uploaded 2 files and attached both custom domains (`runfitcheck.dev`, `www.runfitcheck.dev`) from the `routes` in `wrangler.jsonc` in a few seconds, with no dashboard visit. But right after, the apex returned a 500 and `www` didn't resolve for a while, while the certificate and DNS records were provisioned. Nothing in the deploy output says "your domain will take a few minutes": a newcomer would reasonably think it broke.
- **The Wrangler banner now advertises a new `cf` CLI** ("typed configuration and reusable builds"). Another tool to decide about mid-deploy. I ignored it for v1; worth a look later and worth teaching fitcheck about if it becomes the recommended path.

## 2026-12-17 (later): making the site interactive

- **Custom build `cwd` isn't relative to the config file.** I added `"build": { "command": "node scripts/sync-rules.mjs" }` to `site/wrangler.jsonc` so the shared `rules.json` is copied into the site before every dev/deploy. Running `wrangler dev --config site/wrangler.jsonc` from the repo root failed: the command ran from the root, not from `site/`. Adding `"cwd": "."` didn't help: it resolved against where Wrangler was started. Fix: always run Wrangler from `site/` (`npm --prefix site run dev`). Not obvious from the error, which was just Node's "Cannot find module".
- **`wrangler dev` served stale files after edits.** After changing `engine.js`, `curl` returned the new file but the browser kept the old one. Wrangler dev computed asset ETags once at startup, so edited files went out under the old ETag and the browser got a 304 for its stale copy. Restarting `wrangler dev` fixed it. Production deploys hash fresh, so this only bites locally, but it cost a confusing few minutes ("why isn't my change showing?").
- **Cloudflare's dashboard wording moved.** The button to add a domain is now "Onboard a domain" under Domains, not "Add site". Older tutorials (and AI answers) still say "Add site". The rules use the new wording.
- **Registrar steps aren't in Cloudflare's docs.** The full-setup page links each registrar's help pages, but the gotchas live on the registrars' sites: GoDaddy's parking A records (3.33.130.190 / 15.197.148.33) get imported by Cloudflare's DNS scan, GoDaddy DNSSEC can take ~90 minutes to clear, Squarespace turns off DNSSEC as part of its nameserver flow, and Vercel creates apex/www records automatically so they never show up in your records list to copy. None of this is in one place, which is exactly why it's in the checklist.
- **"Preview URLs" were renamed.** The Workers docs page is now "Version URLs" (the config key is still `preview_urls`), and there's a separate, newer "Previews" product (`wrangler preview`). Two things called preview, which made "show me a preview URL" a judgment call.
- **Preview URLs silently didn't appear.** `wrangler versions upload --preview-alias picker` succeeded but printed no URL, and no warning. Cause: version URLs only exist when the Worker's `workers.dev` route is on, and Wrangler turns that off by default once a config has `routes` (custom domains). Fix: `"workers_dev": true` plus `"preview_urls": true`, applied with `wrangler triggers deploy` (which Wrangler labels experimental), then upload again. That gave `https://picker-runfitcheck.<subdomain>.workers.dev`. A one-line warning would have saved the detour.
- **Wrangler now pushes the `cf` CLI on every command.** The banner says `cf` 1.0 is "Cloudflare's recommended default CLI", to use alongside Wrangler. Two official CLIs with overlapping jobs is one more "which do I use?" moment for newcomers. I stayed on Wrangler.

## 2026-12-17 (later still): repo scan

- **`wrangler kv namespace create` / `d1 create` don't write the binding in non-interactive runs.** Both ask "Would you like Wrangler to add it on your behalf?" and quietly default to *no* when there's no terminal (an agent, CI), so you copy the IDs by hand. `d1 create` also suggests a binding name derived from the database name (`runfitcheck_stats`), not the one you want. Automatic provisioning (leave the ID out and let `wrangler deploy` create it) exists, but I wasn't sure it applies to `versions upload`, so I created them explicitly.
- **KV remembers misses.** A scan repeated seconds later didn't hit the cache: KV caches negative lookups for up to 60 seconds, so a key written right after a miss looks absent for a minute. Fine for a cache, but surprising when you're testing ("is caching broken?"). https://developers.cloudflare.com/kv/concepts/how-kv-works/
- **Workers share outbound IPs, so GitHub's unauthenticated limit (60 requests/hour per IP) is shared with every other Worker calling GitHub.** It worked in testing, but it can run dry with no traffic from us at all. A `GITHUB_TOKEN` secret (5,000/hour) is the real fix; the scan also caches the latest-commit lookup for 5 minutes and reports GitHub's reset time when it does hit the limit.
- **Rate limiting binding is easy.** `"ratelimits": [{ name, namespace_id, simple: { limit, period } }]`, works the same in `wrangler dev`. `namespace_id` is just a number you make up, which isn't obvious from the name.
- **`run_worker_first: ["/api/*"]`** let the existing static site stay exactly as it was while one path goes to code. That was the smoothest part of the whole build.

## 2026-12-17 (evening): domain check and redesign

- **"Behind Cloudflare" and "on Cloudflare" look identical from outside.** Every proxied site sends `server: cloudflare` and a `cf-ray` header, whether the app runs on Workers, Pages, or a server somewhere else. There's no public header that says "this is a Worker". So the checker says "Cloudflare is in front of this site, can't tell where the code runs" and asks. Even runfitcheck.dev, a Worker, reads that way.
- **The registrar on record often isn't where you bought the domain.** nextjs.org lists Tucows; Vercel-bought and many reseller domains show the wholesale registrar. RDAP is right, but it isn't what a person means by "my registrar", so the card says so and asks you to change it.
- **Same registrar, different spelling.** RDAP returns "CloudFlare, Inc." for a .dev domain and "Cloudflare, Inc." for a .com. Matching has to be case-insensitive.
- **RDAP has no single endpoint.** Each registry runs its own; `rdap.org` redirects to the right one using IANA's bootstrap file. It worked for .com, .org and .dev; some country-code TLDs don't publish RDAP at all, so the registrar card falls back to "pick yours".
- **DNS over HTTPS from a Worker is easy.** `cloudflare-dns.com/dns-query` with `accept: application/dns-json` gave NS, MX, A and AAAA records with no setup. I use it to refuse domains that resolve to private addresses (e.g. `localtest.me` → 127.0.0.1) before fetching, and again on every redirect hop.
- **The local D1 database "lost" its table.** After adding the real `database_id` to `wrangler.jsonc`, local dev started using a new, empty local database (local state is keyed by the ID). Count logging failed quietly because errors are caught. Fix: `wrangler d1 migrations apply DB --local` again.
- **`wrangler dev` stale files, again.** CSS edits didn't show until a restart, several times during the redesign. Same ETag issue as before.
- **sharp was already there.** Wrangler's dependency tree installs `sharp`, so the dither script worked before I added it; I pinned it as a dev dependency anyway so the script doesn't depend on Wrangler's internals.
- **A Worker's fetches come back wearing Cloudflare headers.** Locally, nextjs.org returned `server: Vercel`. From the deployed Worker, the same fetch returned `server: cloudflare` and a `cf-ray`, so every site looked "behind Cloudflare". Header-based detection is unusable from a Worker. Fix: decide "proxied by Cloudflare" from DNS instead, by checking whether the hostname resolves into Cloudflare's published IP ranges (https://www.cloudflare.com/ips/), and ignore those headers. Nothing in the fetch docs warned me; I only caught it by comparing local and deployed results.
- **A Worker can't read its own site.** Checking runfitcheck.dev from the runfitcheck Worker (preview URL) got HTTP 522. Fetching a hostname on the same account from a Worker is restricted, and the error doesn't say so. The checker still reports what DNS shows.
- **A new version alias isn't instant everywhere.** For about a minute after `versions upload --preview-alias`, some requests still hit the previous version under the same alias URL. Easy to mistake for "my fix didn't work".

## 2026-12-17 (late): one-step flow

- **A pixel-art background has to grow without stretching.** `object-fit: cover` scales the picture up when a section gets taller, so the dither pixels got bigger as the report grew. Now the picture scales by width only and sits at the bottom, and the space above it is filled with an 8-row strip of the sky's own colors, dithered the same way, tiling upward. The dither script writes the strips and a `land.css`.
- **"The sky color" isn't one color.** The first fill used the average of the top rows, and a cloud near the top edge made it too light; the photos are also darker at the edges than in the middle. The strip now uses each column's median top color, smoothed sideways. Some photos are hazier at the very top than lower down, so the fill matches the top edge, not the blue you notice in the middle of the picture.
- **Native `<select>` can't be styled dark everywhere.** The open option list is drawn by the OS on macOS and Windows. The questions use a small custom listbox instead (arrow keys, Home/End, type-ahead, Escape).

## 2026-12-17 (night): scorecard and checklist

- **Cost line, checked against the docs.** The Workers pricing page (developers.cloudflare.com/workers/platform/pricing/, read 2026-12-17) says "Requests to static assets are free and unlimited" and that the paid plan has "no additional charges for data transfer (egress) or throughput (bandwidth)". Containers on the same page do charge for egress, so the line only talks about Workers. The source and date sit next to the text in `rules.json` → `cost`, so it's easy to re-check.
- **Time estimates are deliberately coarse.** Every rule has an hours range, but the report only ever shows a bucket ("An afternoon"). Unanswered questions add the longest thing they could turn out to be, which can stretch "An afternoon" to "An afternoon to about a week" until you answer.
- **The difficulty bump is blunt.** "One level harder at three or more changes" makes nextjs.org (three small-to-medium changes) Hard. That follows the rule as written; worth revisiting if it feels wrong in practice.

## 2026-12-17 (late): fuller answer lists

- **"Exhaustive" means common cases plus "Something else".** Every list now ends in "Something else" (or "Somewhere else"), which gives an honest "needs a closer look" instead of a guess. New options only say what Cloudflare's docs back up: Python Workers list Django, Flask and FastAPI; Turso, Upstash, Neon and PlanetScale have Cloudflare guides; Hyperdrive covers Postgres and MySQL only, so SQL Server says so.
- **Repo scan order matters.** The first matching option wins, so specific services (Neon, PlanetScale) sit above plain Postgres and MySQL. `drizzle-orm` and `@prisma/client` no longer count as Postgres, because they work with many databases.
- **Short names.** Options with examples in brackets have a `short` name for the answer sentence ("your own server" rather than "Your own server or VPS (Hetzner, Linode, OVH)").

## 2026-12-17 (night): audit fixes

- **The audit report lives in `reports/`** with notes in `research_notes/` (not committed). Every rule change below cites a Cloudflare docs page that was checked to load.
- **DNSSEC waits are now an observable check**, `dig DS yourdomain.com +short` returning nothing, instead of a duration. Cloudflare says to wait for the parent DS TTL, commonly 24 to 48 hours.
- **The custom domain step deletes and re-adds in one go.** Cloudflare refuses a Custom Domain while the old A or CNAME record exists, so the earlier "clear the hostname" step was moved into it, and the rollback now re-creates the written-down record.
- **Sources disagree on vinext.** Cloudflare's docs still say beta, but its blog announced vinext 1.0 on 2026-09-28. The rule says "vinext 1.0 (Cloudflare's docs still label it beta)".
- **Time buckets kept their names** (the owner chose them), with "of hands-on work" under the tile so "About a week" isn't read as calendar time. Difficulty now follows total hours instead of a three-changes bump.
- **Registrar lookups go to the registry directly** via IANA's RDAP list. rdap.org allows 10 requests per 10 seconds per IP and Workers share IPs, so its 429s had been reported as "registry doesn't publish".

## 2026-12-17 (late): visual report

- **The report has four sections with a sticky bar**: Scorecard, What we found, Cloudflare mapping, Your plan. The bar highlights the section in view.
- **Scorecard**: a ring split by parts that move as is, need changes or stay, plus a 5-step time meter (striped where unanswered questions could stretch it) and a 3-step difficulty meter. The cost line and "After the move" fold into "Good to know before you move".
- **Mapping on phones** is now a from → to diagram per part, with notes behind a "How" button. Wider screens keep the wire map.
- **Plan** steps carry a `stage` from the engine (ready, code, test, live). The plan shows stage counts, a progress bar, and the number circle doubles as the done checkbox.
- **Phone type** goes from 14px to 16px for body text, with headings, steps and notes raised to match.

## 2026-12-17 (later): mobile pass

- **Phones were zooming the whole page out.** The skill and repo panels couldn't shrink below their command line, and hidden glossary pop-ups still took up width, so the page was 466px wide on a 360px phone. Fixed with `min-width: 0` on the panel grid, `display: none` for closed pop-ups, and `overflow-x: clip` on `html` as a backstop.
- Tap targets are at least about 36 to 46px on phones, dropdown options are 16px with more padding, and helper text is 15px.
- At 380px and narrower the scorecard tiles stack, and the "more detail" note on the repo toggle is hidden.

## 2026-12-17 (later still): sideways scroll on phones

- **The earlier mobile pass missed two cases**, because it only measured the page before anything was picked or tapped. Long dropdown answers stretched the question grid (481px on a 375px phone), and open glossary notes ran off the right edge. The grid column is now `minmax(0, 1fr)`, so long answers shorten with "...", and on phones glossary notes sit at the bottom of the screen.
- The clip on `html` hid this from `scrollWidth` checks. Test with the clips turned off, every answer picked and every accordion open.

## 2026-12-17 (evening): company logos

- Logos now sit next to names in "What we found", "Where each part goes" and the dropdowns. This replaces the original "No Cloudflare logos" rule, at Dustin's request. Cloudflare's logo only marks its products in a report and is not used as fitcheck's branding.
- The files are in `site/public/img/logos`, taken from Simple Icons and gilbarbara/logos (both CC0). The trademarks still belong to each company, and the footer and README say fitcheck isn't affiliated with them.
- Labels that name several companies, and the few with no file in either set, show no logo.
- Every logo sits on a white tile, because black marks like Next.js and Vercel would vanish on the dark theme.

## 2026-12-18: live check in the hero

- Running a check now plays out inside the hero window. Six rows tick off as results come back, then turn into a quick scorecard. "See the full report" scrolls down to the report, which is unchanged. It used to jump there straight away.
- **The rows are real, but paced.** Each one waits for its own answer from `/api/check` or `/api/scan`. Those often finish in under half a second, so every row is held for at least 380ms to keep it readable. With reduced motion turned on there's no added wait.
- The quick scorecard uses the same numbers as the report, and updates when a question further down is answered.
- Plan steps are now separate rows with a white tile and an inset panel for the details. The tile shows a company's logo or an icon for the kind of work, and pressing it marks the step done. A line above the steps says so, because the numbers that used to be there are gone.
- The four stage cards and the progress bar above the plan are now one track with a mark for each step. Each stage is as wide as its share of the steps (equal widths on phones).
- Phone type is one or two sizes smaller (body text is 14px, was 16px). Text boxes stay at 16px or more, because iPhones zoom the page when a smaller one is tapped.
- **"Not sure about" is now "What we need from you"**, in its own landscape frame. It blended into the page and read like more results. All the questions show at once (no "More questions" link), sign-in, files and background jobs are marked Optional, and the section shows the current result as answers come in.
- Unanswered questions now say "Choose one". They used to start on "Not sure", which looked like an answer. "Not sure" is still a choice, at the end of each list.
- **Alignment pass.** The answer lines up with the Time and Difficulty values. Rows with no company logo get a letter tile, so text starts at the same place in every row. Each pair in the map shares a row when every part has its own target. The section bar is as wide as the cards. On tablets the answer tile used to overflow by 18px, so it now gets its own row up to 900px wide.
