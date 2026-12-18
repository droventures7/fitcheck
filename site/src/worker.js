// runfitcheck.dev Worker.
// Static assets (the page, engine.js, rules.json) are served by the assets binding.
// The Worker only handles /api/* (see "run_worker_first" in wrangler.jsonc).
//
// GET /api/scan?repo=owner/name  →  fetch key files from a public GitHub repo, run the same rules as the
// stack picker, return { selection, evidence, signals, report, markdown }.
//
// Privacy: no repo names are stored. The KV cache key is a SHA-256 hash of repo+commit+rules version.
// D1 only stores anonymous daily counts (scans, frameworks, verdicts, blocker counts, outcomes).

import rules from "../../skills/fitcheck/references/rules.json";
import { detect, evaluate, toMarkdown } from "../public/engine.js";
import { parseDomain, checkSite, checkDns, checkRegistrar, CheckError, SELF_HOSTS, selfSite } from "./check.js";

const GH_API = "https://api.github.com";
const GH_RAW = "https://raw.githubusercontent.com";
const UA = "runfitcheck.dev (+https://github.com/droventures7/fitcheck)";
const CACHE_TTL = 60 * 60 * 24 * 7; // 7 days; key includes the commit SHA and rules version
const MAX_FILE_BYTES = 200_000;

// Files we read (paths relative to the app root). Everything else is only checked for presence.
const READ = [
  "package.json",
  "vercel.json",
  "netlify.toml",
  "wrangler.toml",
  "wrangler.json",
  "wrangler.jsonc",
  "astro.config.mjs",
  "astro.config.ts",
  "astro.config.js",
];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/scan") {
      if (request.method !== "GET") return json({ error: { code: "method", message: "Use GET." } }, 405);
      return scan(url, request, env, ctx);
    }
    if (url.pathname === "/api/check") {
      if (request.method !== "GET") return json({ error: { code: "method", message: "Use GET." } }, 405);
      return check(url, request, env, ctx);
    }
    if (url.pathname.startsWith("/api/")) return json({ error: { code: "not_found", message: "Unknown endpoint." } }, 404);
    return env.ASSETS.fetch(request);
  },
};

// Domain check, one part per call (site | dns | registrar). Nothing about the domain is stored.
async function check(url, request, env, ctx) {
  const part = url.searchParams.get("part");
  const run = { site: checkSite, dns: checkDns, registrar: checkRegistrar }[part];
  if (!run) return json({ error: { code: "invalid", message: "Unknown check." } }, 400);
  const started = Date.now();
  try {
    const host = parseDomain(url.searchParams.get("domain"));
    if (env.CHECK_LIMITER) {
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const { success } = await env.CHECK_LIMITER.limit({ key: ip });
      if (!success) throw new CheckError("slow_down", 429, "Too many checks from your network. Wait a minute and try again.");
    }
    const isSelf = part === "site" && (SELF_HOSTS.includes(host) || host === url.hostname);
    const result = isSelf ? selfSite(host) : await run(rules, host);
    ctx.waitUntil(logCheck(env, part, "ok", result));
    return json({ part, host, ms: Date.now() - started, ...result });
  } catch (err) {
    if (err instanceof CheckError) {
      ctx.waitUntil(logCheck(env, part, err.code, null));
      return json({ part, error: { code: err.code, message: err.message } }, err.status, err.code === "slow_down" ? { "retry-after": "60" } : {});
    }
    console.error("check failed", part, err && err.stack);
    ctx.waitUntil(logCheck(env, part, "error", null));
    return json({ part, error: { code: "error", message: "That check failed unexpectedly. Try again, or pick this part yourself." } }, 502);
  }
}

// Anonymous daily counts for domain checks: provider names and outcomes only, never the domain.
async function logCheck(env, part, outcome, r) {
  if (!env.DB) return;
  const metrics = [[`check_${part}`, outcome]];
  if (part === "site") metrics.push(["checks", "domain"]);
  if (r && part === "site") metrics.push(["d_host", r.hosting.maps_to || (r.hosting.proxied ? "cf-proxied" : "unknown")], ["d_framework", r.framework.maps_to || "unknown"]);
  if (r && part === "dns") metrics.push(["d_dns", r.dns.value || "unknown"], ["d_email", r.email.value || "unknown"]);
  if (r && part === "registrar") metrics.push(["d_registrar", r.registrar.maps_to || "unknown"]);
  await writeCounts(env, metrics);
}

async function writeCounts(env, metrics) {
  const day = new Date().toISOString().slice(0, 10);
  const stmt = env.DB.prepare(
    "INSERT INTO daily_counts (day, metric, value, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, metric, value) DO UPDATE SET n = n + 1"
  );
  try {
    await env.DB.batch(metrics.map(([m, v]) => stmt.bind(day, m, String(v).slice(0, 60))));
  } catch (e) {
    console.error("count logging failed", e && e.message);
  }
}

async function scan(url, request, env, ctx) {
  const parsed = parseRepo(url.searchParams.get("repo") || "");
  if (!parsed) {
    return json({ error: { code: "invalid", message: "Enter a public GitHub repo, like github.com/owner/name." } }, 400);
  }

  // Per-IP rate limit. The IP is only used as the limiter key; it isn't stored.
  if (env.SCAN_LIMITER) {
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    const { success } = await env.SCAN_LIMITER.limit({ key: ip });
    if (!success) {
      return json({ error: { code: "slow_down", message: "Too many scans from your network. Wait a minute and try again." } }, 429, { "retry-after": "60" });
    }
  }

  const { owner, repo } = parsed;
  try {
    const gh = github(env);
    // Latest commit lookup, cached 5 minutes (hashed key) so repeat scans don't spend GitHub API calls.
    const headKey = `head:v1:${await sha256(`${owner.toLowerCase()}/${repo.toLowerCase()}`)}`;
    let head = env.SCAN_CACHE ? await env.SCAN_CACHE.get(headKey, "json") : null;
    if (!head) {
      const meta = await gh.api(`/repos/${owner}/${repo}`);
      if (meta.private) throw new ScanError("not_found", 404, "That repo is private or doesn't exist. fitcheck can only scan public repos. For a private repo, run the /fitcheck skill locally.");
      const sha = (await gh.api(`/repos/${owner}/${repo}/commits/${encodeURIComponent(meta.default_branch)}`, "application/vnd.github.sha", "text")).trim();
      head = { branch: meta.default_branch, sha };
      if (env.SCAN_CACHE) ctx.waitUntil(env.SCAN_CACHE.put(headKey, JSON.stringify(head), { expirationTtl: 300 }));
    }
    const { branch, sha } = head;

    const cacheKey = await cacheKeyFor(owner, repo, sha);
    if (env.SCAN_CACHE) {
      const hit = await env.SCAN_CACHE.get(cacheKey, "json");
      if (hit) {
        ctx.waitUntil(logCounts(env, hit, "ok", "hit"));
        return json(respond(hit, { owner, repo, branch, sha, cached: true }));
      }
    }

    const tree = await gh.api(`/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`);
    const blobs = (tree.tree || []).filter((t) => t.type === "blob");
    const allPaths = blobs.map((t) => t.path);

    // Pick the app root: the shallowest package.json (handles simple monorepos), else the repo root.
    const pkgPaths = allPaths.filter((p) => /(^|\/)package\.json$/.test(p) && !p.includes("node_modules/")).sort((a, b) => a.split("/").length - b.split("/").length || a.length - b.length);
    const appRoot = pkgPaths.length ? pkgPaths[0].replace(/package\.json$/, "") : "";
    const rel = (p) => (appRoot && p.startsWith(appRoot) ? p.slice(appRoot.length) : appRoot ? null : p);
    const files = allPaths.map(rel).filter((p) => p !== null);
    const sizes = Object.fromEntries(blobs.map((t) => [rel(t.path), t.size]));

    const toRead = READ.filter((f) => files.includes(f) && (sizes[f] || 0) <= MAX_FILE_BYTES);
    const texts = {};
    await Promise.all(
      toRead.map(async (f) => {
        texts[f] = await gh.raw(owner, repo, sha, appRoot + f);
      })
    );

    let pkg = null;
    if (texts["package.json"]) {
      try { pkg = JSON.parse(texts["package.json"]); } catch { pkg = null; }
    }
    const deps = pkg ? [...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})] : [];
    const found = detect(rules, { hasPackageJson: !!pkg, deps, files, texts });

    const notes = [];
    if (tree.truncated) notes.push("This repo is very large, so GitHub returned a partial file list. Some things may have been missed.");
    if (appRoot) notes.push(`Scanned the app in \`${appRoot.replace(/\/$/, "")}/\`. If your repo has more than one app, run the /fitcheck skill for each.`);
    if (pkgPaths.length > 1) notes.push(`Found ${pkgPaths.length} package.json files. Only the first one was scanned.`);
    if (texts["package.json"] && !pkg) notes.push("Couldn't parse package.json.");
    const lockfiles = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock"].filter((f) => files.includes(f));
    const envNames = [];
    const envExample = [".env.example", ".env.sample", ".env.template"].find((f) => files.includes(f));
    if (envExample && (sizes[envExample] || 0) <= MAX_FILE_BYTES) {
      // Names only. Example files shouldn't hold real values, but we never return values either way.
      const text = await gh.raw(owner, repo, sha, appRoot + envExample);
      for (const line of text.split("\n")) {
        const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
        if (m) envNames.push(m[1]);
      }
    }

    const result = {
      selection: found.selection,
      evidence: found.evidence,
      signals: found.signals,
      notes,
      lockfiles,
      envNames: envNames.slice(0, 60),
      unknown: !found.selection.framework,
      rulesVersion: rules.version,
    };

    if (env.SCAN_CACHE) ctx.waitUntil(env.SCAN_CACHE.put(cacheKey, JSON.stringify(result), { expirationTtl: CACHE_TTL }));
    ctx.waitUntil(logCounts(env, result, result.unknown ? "unknown_stack" : "ok", "miss"));
    return json(respond(result, { owner, repo, branch, sha, cached: false }));
  } catch (err) {
    if (err instanceof ScanError) {
      ctx.waitUntil(logCounts(env, null, err.code, null));
      const headers = err.retryAfter ? { "retry-after": String(err.retryAfter) } : {};
      return json({ error: { code: err.code, message: err.message, retryAfter: err.retryAfter || undefined } }, err.status, headers);
    }
    console.error("scan failed", err && err.stack);
    ctx.waitUntil(logCounts(env, null, "error", null));
    return json({ error: { code: "error", message: "Something went wrong reading that repo. Try again, or pick your stack by hand." } }, 502);
  }
}

// Adds the rendered report. The browser re-renders from `selection` with the same engine, so it can be edited.
function respond(result, repoMeta) {
  let report = null;
  let markdown = null;
  if (!result.unknown) {
    report = evaluate(rules, result.selection, { evidence: result.evidence, signals: result.signals });
    markdown = toMarkdown(rules, report, {
      title: `${repoMeta.owner}/${repoMeta.repo}`,
      source: `a scan of github.com/${repoMeta.owner}/${repoMeta.repo} at \`${repoMeta.sha.slice(0, 7)}\``,
    });
  }
  return { repo: repoMeta, ...result, report, markdown };
}

class ScanError extends Error {
  constructor(code, status, message, retryAfter) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function github(env) {
  const headers = { "user-agent": UA, "x-github-api-version": "2022-11-28" };
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  return {
    async api(path, accept = "application/vnd.github+json", as = "json") {
      const res = await fetch(GH_API + path, { headers: { ...headers, accept } });
      if (res.ok) return as === "json" ? res.json() : res.text();
      const remaining = res.headers.get("x-ratelimit-remaining");
      if ((res.status === 403 || res.status === 429) && (remaining === "0" || res.headers.get("retry-after"))) {
        const reset = Number(res.headers.get("x-ratelimit-reset")) || 0;
        const retryAfter = Number(res.headers.get("retry-after")) || Math.max(60, reset - Math.floor(Date.now() / 1000));
        throw new ScanError("github_rate_limited", 429, `GitHub's rate limit for fitcheck is used up. Try again in about ${Math.ceil(retryAfter / 60)} minute${retryAfter > 60 ? "s" : ""}, or pick your stack by hand.`, retryAfter);
      }
      if (res.status === 404 || res.status === 403 || res.status === 451) {
        throw new ScanError("not_found", 404, "That repo is private or doesn't exist. fitcheck can only scan public repos. For a private repo, run the /fitcheck skill locally.");
      }
      if (res.status === 409) throw new ScanError("empty", 422, "That repo is empty.");
      throw new Error(`GitHub ${res.status} for ${path}`);
    },
    async raw(owner, repo, sha, path) {
      const res = await fetch(`${GH_RAW}/${owner}/${repo}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`, { headers: { "user-agent": UA } });
      return res.ok ? res.text() : "";
    },
  };
}

// Accepts github.com/owner/repo URLs (with or without https, .git, /tree/...), or owner/repo.
export function parseRepo(input) {
  const s = input.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  const m = s.match(/^(?:github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})(?:\/.*)?$/);
  if (!m) return null;
  if (m[2] === "." || m[2] === "..") return null;
  return { owner: m[1], repo: m[2] };
}

const sha256 = async (text) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
let rulesHash; // any change to rules.json invalidates cached scans
async function cacheKeyFor(owner, repo, sha) {
  rulesHash ||= (await sha256(JSON.stringify(rules))).slice(0, 16);
  return `scan:v1:${await sha256(`${owner.toLowerCase()}/${repo.toLowerCase()}@${sha}#${rulesHash}`)}`;
}

// Anonymous daily counts. No repo names, no IPs.
async function logCounts(env, result, outcome, cache) {
  if (!env.DB) return;
  const day = new Date().toISOString().slice(0, 10);
  const metrics = [["checks", "scan"], ["outcome", outcome]];
  if (cache) metrics.push(["cache", cache]);
  if (result && !result.unknown) {
    const report = evaluate(rules, result.selection, { signals: result.signals });
    const n = report.blockers.length;
    metrics.push(["framework", result.selection.framework], ["verdict", report.verdict.id], ["blockers", n >= 3 ? "3+" : String(n)]);
    for (const s of result.signals) metrics.push(["signal", s.id]);
  }
  const stmt = env.DB.prepare(
    "INSERT INTO daily_counts (day, metric, value, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, metric, value) DO UPDATE SET n = n + 1"
  );
  try {
    await env.DB.batch(metrics.map(([m, v]) => stmt.bind(day, m, v)));
  } catch (e) {
    console.error("count logging failed", e && e.message);
  }
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}
