# fitcheck

**See if your app fits on Cloudflare, and get the plan to move it.**

**Try it at [runfitcheck.dev](https://runfitcheck.dev).** Type your app's domain and press Run. fitcheck looks at what any browser can see (your homepage, your DNS records and the public record of who your domain is registered with) and answers Yes, Mostly or Not yet, in one plain sentence. Anything it can't see from outside, like your database, it asks you about, and the answer updates as you pick. You get a map of where each part goes, a step-by-step plan for your registrar, and a `FIT-CHECK.md` to download. Every finding has a "how we know" note. Rules only, no AI, and your domain isn't kept.

You can also scan a public GitHub repo to add what's in the code. Private repo? Use the skill.

**Go deeper with the [Claude Code](https://code.claude.com) skill.** Run it inside your project and it reads your actual code, then writes a plain-English report on what moves to Cloudflare cleanly, what needs changes, and what should stay where it is, plus a step-by-step go-live plan. It only reads. It doesn't deploy, touch DNS or edit your code unless you say yes to that specific step.

Both use the same rules: [`skills/fitcheck/references/rules.json`](skills/fitcheck/references/rules.json).

<!-- DEMO GIF: replace with a 30-second recording -->
![fitcheck demo](docs/demo.gif)

## Why

I surveyed 8 developers and founders, mostly building with AI coding tools. What came up:

- Most host on Vercel or Netlify and use Cloudflare only for DNS or security. One said: *"I don't think of it as a developer platform."*
- The dashboard and docs feel overwhelming: *"a million options."*
- Domain and DNS moves are slow and painful.
- AI-built apps get stuck at the last step: auth, backend, publishing.
- People hesitate to give AI tools full permissions on their infrastructure.
- One founder asked for exactly this: *"A skill that analyzes my current architecture and deploy setup, tells me how it could migrate to Cloudflare, and offers to do it for me."*

So fitcheck reads first, explains in plain English, and asks before every change.

## Install

### As a Claude Code plugin (recommended)

In Claude Code:

```
/plugin marketplace add droventures7/fitcheck
/plugin install fitcheck@fitcheck
```

Or from your terminal:

```bash
claude plugin marketplace add droventures7/fitcheck
```

```bash
claude plugin install fitcheck@fitcheck
```

Plugin skills are namespaced, so the command is `/fitcheck:fitcheck`.

### As a standalone skill

Copy the skill folder into your personal skills directory (all projects) or into one project:

```bash
git clone https://github.com/droventures7/fitcheck.git
```

```bash
mkdir -p ~/.claude/skills && cp -R fitcheck/skills/fitcheck ~/.claude/skills/fitcheck
```

Installed this way, the command is `/fitcheck`. For a single project, copy it to `.claude/skills/fitcheck` in that project instead.

### Optional: Cloudflare docs MCP server

fitcheck checks Cloudflare's current docs on every run instead of relying on memory. It uses Cloudflare's documentation MCP server if you have it, and falls back to reading developers.cloudflare.com:

```bash
claude mcp add --transport http cloudflare-docs https://docs.mcp.cloudflare.com/mcp
```

Install docs: [skills](https://code.claude.com/docs/en/skills), [plugins](https://code.claude.com/docs/en/plugins/install), [MCP](https://code.claude.com/docs/en/mcp).

## Usage

In your project, in Claude Code:

```
/fitcheck:fitcheck
```

(`/fitcheck` if you installed the standalone skill.) You can pass a path: `/fitcheck:fitcheck apps/web`.

You get:

1. **`FIT-CHECK.md`** in your project root:
   - a one-line verdict (*Fits now*, *Fits with changes*, *Fits with significant work*, *Not a good fit yet*)
   - a mapping table: each part of your app, its Cloudflare equivalent, and one label
   - what will break, why, how to fix it, which file, and roughly how much work
   - ordered go-live steps, including moving your domain and DNS
   - a rollback plan
   - environment variable *names* (never values) and where each one goes
   - links to every Cloudflare doc page it relied on
2. **`wrangler.fitcheck.jsonc`**: a draft Wrangler config. It's named so it never overwrites a real `wrangler.jsonc`.
3. **A short menu of next steps** it can do for you. Each one names the files it would change and waits for your yes.

### The three labels

| | Label | Meaning |
|---|---|---|
| ✅ | Moves as is | Supported today, config and env vars only. |
| ⚠️ | Needs changes | What, where, and roughly how much work (small, medium, large). Also used when fitcheck can't confirm support. |
| 🟦 | Stays where it is | It's fine where it lives. Connect to it from Cloudflare instead of moving data. Supabase, Clerk, Stripe, your managed Postgres. |

### What it detects

Frameworks (Next.js, Astro, Vite/React, SvelteKit, React Router/Remix, Nuxt, plain static, Express/Hono), host config (`vercel.json`, `netlify.toml`, `fly.toml`, `Dockerfile`, and others), data and storage (Supabase, Postgres, MySQL, Firebase, Prisma/Drizzle, S3, Redis), auth (Supabase Auth, Clerk, Auth.js, custom), cron, queues and webhooks, env var names, and code that may not run on Workers (native modules, disk writes, long-running processes, Node-only APIs).

## Example

See [examples/sample-report.md](examples/sample-report.md), a real report from the [Next.js + Vercel + Supabase example](examples/nextjs-vercel-supabase). The [examples](examples) folder has two more small test apps, [Astro on Netlify](examples/astro-netlify) and an [Express API on Fly.io](examples/express-api), and the unedited reports and draft configs for all three are in [examples/reports](examples/reports).

## Safety

- Read-only scan. It creates `FIT-CHECK.md` and `wrangler.fitcheck.jsonc`, and asks before overwriting either.
- Never prints secret values. It reads env var names only, and flags secrets that look committed.
- Labels, targets, effort and go-live steps come from published rules ([rules.json](skills/fitcheck/references/rules.json)), not AI verdicts.
- Checks current Cloudflare docs instead of trusting memory, and labels anything it can't confirm as ⚠️.
- No pricing claims. It links to pricing pages instead.
- Deploys, DNS changes, config edits and deletions each need your explicit yes, one step at a time.

## What it doesn't do (v1)

- Migrate complex apps automatically.
- Move data between databases or storage providers.
- Compare prices.
- Know things that aren't in your repo: traffic, data size, where your domain is registered, third-party allow-lists.

## What's next

- Run the fix for a blocker, one step at a time, with a diff to approve.
- Guided deploy to a `*.workers.dev` test URL, then the custom domain.
- DNS move assistant: read your current records and produce a checklist.
- More stacks: Python (FastAPI, Django), Rails, Laravel, monorepos.
- A `--json` output for CI.

Ideas and bug reports welcome in [issues](https://github.com/droventures7/fitcheck/issues).

## Repo layout

```
.claude-plugin/       plugin.json + marketplace.json (installable from this repo)
skills/fitcheck/      the skill
  SKILL.md
  references/         rules.json (shared by the skill and the site), mapping.md, blockers.md
  templates/          FIT-CHECK.md report template
examples/             three small test apps + sample-report.md
site/                 runfitcheck.dev on Cloudflare Workers (domain check, repo scan, picker; engine in site/public/engine.js, API in site/src/)
assets/landscapes/    original background photos; site/scripts/dither.mjs turns them into the dithered images
```

## License

MIT. See [LICENSE](LICENSE).

---

Not affiliated with or endorsed by Cloudflare or any other company named here. Logos on the site only identify the products in a report, and belong to their owners. The logo files come from [Simple Icons](https://simpleicons.org) and [gilbarbara/logos](https://github.com/gilbarbara/logos), both CC0.

Built by [Dustin O'Halloran](https://dustinohalloran.xyz).
