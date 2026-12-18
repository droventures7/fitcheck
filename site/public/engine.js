// fitcheck rules engine. Pure functions, no network, no AI.
// Used in the browser (stack picker) and in the Worker (repo scan).
// Input: rules (rules.json) + a selection { framework, host, database, auth, storage, jobs, registrar }.
// Output: a report object, and a Markdown rendering of it (FIT-CHECK.md).

const EFFORT_RANK = { small: 1, medium: 2, large: 3, unknown: 2 };

export function findOption(rules, dimId, optId) {
  const dim = rules.dimensions.find((d) => d.id === dimId);
  return dim ? dim.options.find((o) => o.id === optId) || null : null;
}

function docList(rules, keys) {
  return (keys || []).map((k) => rules.docs[k]).filter(Boolean);
}

function withDocs(rules, item) {
  return { ...item, docs: docList(rules, item.docs) };
}

function matchesWhen(when, sel) {
  return Object.entries(when).every(([dim, ids]) => sel[dim] && ids.includes(sel[dim]));
}

export function evaluate(rules, sel, opts = {}) {
  const rows = [];
  const blockers = [];
  const optionSteps = [];
  const afterSteps = [];
  const chosen = {};

  for (const dim of rules.dimensions) {
    if (dim.id === "registrar") continue;
    const opt = sel[dim.id] ? dim.options.find((o) => o.id === sel[dim.id]) : null;
    if (!opt) continue;
    chosen[dim.id] = opt;
    if (opt.row) {
      const label = rules.labels[opt.row.label];
      rows.push({
        dimension: dim.id,
        dimensionLabel: dim.label,
        choice: opt.label,
        label: opt.row.label,
        emoji: label.emoji,
        labelName: label.name,
        effort: opt.row.label === "warn" ? opt.row.effort : null,
        part: opt.row.part,
        target: opt.row.target,
        notes: opt.row.notes,
        evidence: (opts.evidence && opts.evidence[dim.id]) || null,
        hours: opt.row.hours || null,
        docs: docList(rules, opt.row.docs),
      });
    }
    for (const b of opt.blockers || []) blockers.push({ ...withDocs(rules, b), dimension: dim.id });
    if (dim.id !== "framework") for (const s of opt.steps || []) optionSteps.push(withDocs(rules, s));
    for (const s of opt.after || []) afterSteps.push(withDocs(rules, s));
  }

  // Repo-scan signals (e.g. native modules found in package.json).
  for (const sig of opts.signals || []) {
    const def = (rules.signals || []).find((s) => s.id === sig.id);
    if (!def) continue;
    // Skip dependencies an option you picked already covers (e.g. bcrypt under "Custom auth").
    const covered = Object.entries(def.covered_by || {})
      .filter(([key]) => { const [d, o] = key.split(":"); return sel[d] === o; })
      .flatMap(([, list]) => list);
    const kept = sig.hits.filter((h) => !covered.includes(h));
    if (!kept.length) continue;
    const hits = kept.map((h) => "`" + h + "`").join(", ");
    const fill = (s) => String(s).replace("{hits}", hits);
    const label = rules.labels[def.row.label];
    rows.push({
      dimension: "signal:" + def.id, dimensionLabel: "Code", choice: "found in package.json",
      label: def.row.label, emoji: label.emoji, labelName: label.name,
      effort: def.row.effort, part: fill(def.row.part), target: def.row.target, notes: def.row.notes,
      evidence: ["package.json"], hours: def.row.hours || null, docs: docList(rules, def.row.docs),
    });
    blockers.push(withDocs(rules, { ...def.blocker, title: fill(def.blocker.title) }));
  }

  blockers.sort((a, b) => EFFORT_RANK[b.effort] - EFFORT_RANK[a.effort]);

  // Context from a domain check: { dnsProvider, dnsCloudflare, email, notes: [string] }. All optional.
  const ctx = opts.context || {};
  const notes = (rules.combos || [])
    .filter((c) => matchesWhen(c.when, sel))
    .map((c) => ({ id: c.id, note: c.note, docs: docList(rules, c.docs) }))
    .concat((ctx.notes || []).map((n, i) => ({ id: "outside-" + i, note: n, docs: [] })));

  // Verdict: rules only.
  let verdictId = "now";
  if (rows.some((r) => r.label === "warn")) verdictId = "changes";
  if (rows.some((r) => r.label === "warn" && r.effort === "large") || blockers.some((b) => b.effort === "large")) verdictId = "significant";
  if (rows.some((r) => r.effort === "unknown")) verdictId = "unknown";
  const verdict = rules.verdicts.find((v) => v.id === verdictId);

  const counts = { ok: 0, warn: 0, keep: 0 };
  for (const r of rows) counts[r.label]++;
  const biggest = rows.filter((r) => r.label === "warn").map((r) => r.effort).concat(blockers.map((b) => b.effort))
    .sort((a, b) => EFFORT_RANK[b] - EFFORT_RANK[a])[0];
  const parts = [];
  if (counts.ok) parts.push(`${counts.ok} ${counts.ok === 1 ? "part moves" : "parts move"} cleanly`);
  if (counts.warn) parts.push(`${counts.warn} ${counts.warn === 1 ? "needs" : "need"} changes${biggest && biggest !== "unknown" ? ` (largest job: ${biggest})` : ""}`);
  if (counts.keep) parts.push(`${counts.keep} ${counts.keep === 1 ? "stays" : "stay"} where ${counts.keep === 1 ? "it is" : "they are"}`);
  const joined = parts.length <= 2 ? parts.join(" and ") : parts.slice(0, -1).join(", ") + ", and " + parts[parts.length - 1];
  const summary = joined ? joined.charAt(0).toUpperCase() + joined.slice(1) + "." : "";
  // One overall size for the move: the largest job, or small when nothing needs changes.
  const effort = verdictId === "unknown" ? "unknown" : verdictId === "now" ? "small" : biggest && biggest !== "unknown" ? biggest : "medium";

  // Go-live checklist, in order.
  const p = rules.plan;
  const fw = chosen.framework;
  const steps = [];
  // Each step belongs to a stage, so the plan can be shown as a short timeline.
  let stage = "ready";
  const push = (s) => steps.push({ ...withDocs(rules, s), stage });
  // General plan steps count toward the time estimate; row and problem steps are already in the rows' hours.
  const pushPlan = (s) => steps.push({ ...withDocs(rules, s), fromPlan: true, stage });
  (fw && fw.plan_start ? fw.plan_start : p.start).forEach(pushPlan);
  if (!(fw && fw.plan_start) && p.config) pushPlan(p.config);
  stage = "code";
  if (fw) (fw.steps || []).forEach(push);
  optionSteps.forEach((s) => steps.push({ ...s, stage }));
  // One step per known problem, so the plan reads on its own.
  for (const b of blockers) steps.push({ who: "claude", title: b.title, detail: b.fix, effort: b.effort, hours: b.hours, docs: b.docs, stage });
  stage = "test";
  pushPlan(fw && fw.plan_secrets ? fw.plan_secrets : p.secrets);
  pushPlan(fw && fw.dev_cmd ? { ...p.test_local, cmd: fw.dev_cmd } : p.test_local);
  pushPlan(fw && fw.deploy_cmd ? { ...p.deploy, cmd: fw.deploy_cmd } : p.deploy);
  pushPlan(p.test_remote);
  afterSteps.forEach((s) => steps.push({ ...s, stage }));
  stage = "live";

  const reg = sel.registrar ? findOption(rules, "registrar", sel.registrar) : null;
  let dnsSteps = reg ? (reg.dns || []).map((s) => withDocs(rules, s)) : [];
  const usesCloudflareRegistrar = reg && (reg.id === "cloudflare" || reg.id === "none");
  if (ctx.dnsCloudflare && !usesCloudflareRegistrar && p.dns_on_cloudflare) dnsSteps = [withDocs(rules, p.dns_on_cloudflare)];
  if (ctx.email && !ctx.dnsCloudflare && reg && !usesCloudflareRegistrar && p.email_records) {
    dnsSteps.unshift(withDocs(rules, { ...p.email_records, detail: p.email_records.detail.replace("{email}", ctx.email) }));
  }
  dnsSteps.forEach((s) => steps.push({ ...s, phase: "domain", stage }));
  if (!reg || reg.id !== "none") push(p.custom_domain);
  p.finish.forEach(push);

  steps.forEach((s, i) => (s.n = i + 1));

  // Already hosted on Cloudflare: no migration. List only what still lives elsewhere.
  if (ALREADY_ON_CF.includes(sel.host)) return alreadyOnCloudflare(rules, sel, chosen, rows, blockers, notes, ctx, reg);

  return {
    rulesVersion: rules.version,
    selection: { ...sel },
    choices: Object.fromEntries(Object.entries(chosen).map(([k, o]) => [k, o.label])),
    registrar: reg ? reg.label : null,
    verdict,
    summary,
    effort,
    effortText: (rules.effort || {})[effort] || "",
    context: ctx,
    counts,
    rows,
    blockers,
    notes,
    steps,
    rollback: p.rollback,
    rollbackDocs: docList(rules, p.rollback_docs),
    pricing: rules.docs.pricing,
    docsUsed: uniqueDocs([...rows.flatMap((r) => r.docs), ...blockers.flatMap((b) => b.docs), ...steps.flatMap((s) => s.docs || [])]),
  };
}

const ALREADY_ON_CF = ["cf-workers", "cf-pages"];
const ELSEWHERE_DIMS = ["database", "auth", "storage", "jobs"];

function alreadyOnCloudflare(rules, sel, chosen, allRows, allBlockers, notes, ctx, reg) {
  const rows = allRows.filter((r) => ELSEWHERE_DIMS.includes(r.dimension));
  if (ctx.dnsProvider && !ctx.dnsCloudflare) {
    const keep = rules.labels.keep;
    rows.push({
      dimension: "dns", dimensionLabel: "DNS", choice: ctx.dnsProvider, label: "keep", emoji: keep.emoji, labelName: keep.name,
      effort: null, part: `DNS at ${ctx.dnsProvider}`, target: `Stays at ${ctx.dnsProvider}, or move to Cloudflare DNS`,
      notes: "Your app already runs on Cloudflare, so this is optional. Moving nameservers to Cloudflare lets you proxy and cache in front of the app.",
      evidence: null, hours: [0, 0], docs: docList(rules, ["custom-domains"]),
    });
  }
  const blockers = allBlockers.filter((b) => ELSEWHERE_DIMS.includes(b.dimension));
  const counts = { ok: 0, warn: 0, keep: 0 };
  for (const r of rows) counts[r.label]++;
  const biggest = rows.filter((r) => r.label === "warn").map((r) => r.effort).concat(blockers.map((b) => b.effort))
    .sort((a, b) => EFFORT_RANK[b] - EFFORT_RANK[a])[0];
  const effort = biggest || "none";
  // The plan covers only parts that need changes. Everything else stays where it is.
  const steps = rows.filter((r) => r.label === "warn").map((r, i) => {
    const b = blockers.find((x) => x.dimension === r.dimension);
    return { n: i + 1, who: "you", title: `Change ${r.choice}`, detail: b ? b.fix : r.notes, hours: r.hours, docs: b ? b.docs : r.docs };
  });
  const n = rows.length;
  const summary = n
    ? `${n} ${n === 1 ? "part is" : "parts are"} still elsewhere${counts.warn ? `, and ${counts.warn} ${counts.warn === 1 ? "needs" : "need"} changes` : ""}.`
    : "Nothing you told fitcheck about lives anywhere else.";
  return {
    rulesVersion: rules.version,
    selection: { ...sel },
    alreadyOnCloudflare: true,
    choices: Object.fromEntries(Object.entries(chosen).map(([k, o]) => [k, o.label])),
    registrar: reg ? reg.label : null,
    verdict: rules.verdicts.find((v) => v.id === "oncf"),
    summary,
    effort,
    effortText: (rules.effort || {})[effort] || "",
    context: ctx,
    counts,
    rows,
    blockers,
    notes,
    steps,
    rollback: [],
    rollbackDocs: [],
    pricing: rules.docs.pricing,
    docsUsed: uniqueDocs([...rows.flatMap((r) => r.docs), ...blockers.flatMap((b) => b.docs)]),
  };
}

// Rough time and difficulty, from the hour ranges in rules.json. Rules only.
// unanswered: dimensions the person hasn't answered yet (e.g. ["host", "database"]); they stretch the upper end.
export function estimate(rules, report, unanswered = []) {
  const e = rules.estimate;
  const level = ["Easy", "Medium", "Hard"];
  const sel = report.selection;
  let min = 0, max = 0;
  let large = false;
  // A server framework on a container host is one rewrite, not two: count the pair once.
  const pair = e.server_frameworks.includes(sel.framework) && e.container_hosts.includes(sel.host);
  for (const r of report.rows) {
    if (report.alreadyOnCloudflare && r.label !== "warn") continue; // already connected
    if (pair && (r.dimension === "host" || r.dimension === "framework")) continue;
    const h = r.hours || [0, 0];
    min += h[0];
    max += h[1];
    if (r.label === "warn" && r.effort === "large") large = true;
  }
  if (pair) {
    const hrow = report.rows.find((r) => r.dimension === "host") || { hours: [0, 0] };
    const frow = report.rows.find((r) => r.dimension === "framework") || { hours: [0, 0] };
    min += Math.max(hrow.hours[0], frow.hours[0]) + 1;
    max += Math.max(hrow.hours[1], frow.hours[1]);
    if (frow.effort === "large") large = true;
  }
  for (const b of report.blockers) if (b.effort === "large") large = true;
  // The general plan steps (log in, test, deploy), not the domain ones, which the DNS range covers.
  for (const s of report.steps || []) {
    if (s.fromPlan && s.hours && s.phase !== "domain") { min += s.hours[0]; max += s.hours[1]; }
  }
  const ctx = report.context || {};
  const reg = sel.registrar;
  let dnsWait = false;
  if (!report.alreadyOnCloudflare && reg && reg !== "none") {
    const onCf = ctx.dnsCloudflare || reg === "cloudflare";
    const d = onCf ? e.dns_on_cloudflare : ctx.email ? e.dns_move_with_email : e.dns_move;
    min += d[0];
    max += d[1];
    dnsWait = !onCf;
  }
  // Unanswered questions: add what a typical answer would take (the middle option's upper end).
  const stretch = [];
  let wideMax = max;
  for (const dim of unanswered) {
    if (!e.widen_for[dim]) continue;
    const opts = (rules.dimensions.find((d) => d.id === dim) || { options: [] }).options;
    const ups = opts.map((o) => (o.row && o.row.hours ? o.row.hours[1] : 0)).filter((x) => x > 0).sort((a, b) => a - b);
    const extra = ups.length ? ups[Math.floor(ups.length / 2)] : 0;
    if (extra > 0) { wideMax += extra; stretch.push(e.widen_for[dim]); }
  }
  const bucket = (h) => e.buckets.findIndex((b) => b.max === null || h <= b.max);
  const mid = (min + max) / 2;
  const lo = bucket(mid);
  const hi = bucket((min + wideMax) / 2);
  const time = hi > lo ? `${e.buckets[lo].label} to ${e.buckets[hi].label.charAt(0).toLowerCase()}${e.buckets[hi].label.slice(1)}` : e.buckets[lo].label;

  const dh = e.difficulty_hours;
  const d = large || mid > dh.hard_above ? 2 : mid >= dh.easy_below ? 1 : 0;
  // Server-rendered apps tend to need a few more hours in the first week (CPU limits, caching, logs).
  const fwRow = report.rows.find((r) => r.dimension === "framework");
  const settle = !report.alreadyOnCloudflare && !!fwRow && fwRow.label === "warn" && sel.framework !== "platform";
  return {
    hours: [min, max],
    wideMax,
    time,
    difficulty: level[d],
    dnsWait,
    settle,
    stretch,
    stretchNote: stretch.length ? `Could take longer depending on ${listWords(stretch)}.` : "",
  };
}

function listWords(list) {
  return list.length <= 1 ? list.join("") : list.slice(0, -1).join(", ") + " and " + list[list.length - 1];
}

// Rough time for one step, in words. [0.1, 0.25] → "5 to 15 minutes".
export function stepTime(step) {
  if (step.wait) return step.wait;
  if (!step.hours) return "";
  const [a, b] = step.hours;
  const part = (h) => (h < 1 ? { n: Math.max(5, Math.round((h * 60) / 5) * 5), u: "minutes" } : h < 8 ? { n: +h.toFixed(1).replace(/\.0$/, ""), u: "hours" } : { n: +(h / 8).toFixed(1).replace(/\.0$/, ""), u: "days" });
  const x = part(a), y = part(b);
  const unit = (p) => (p.n === 1 ? p.u.slice(0, -1) : p.u);
  if (x.u === y.u) return x.n === y.n ? `About ${x.n} ${unit(y)}` : `About ${x.n} to ${y.n} ${unit(y)}`;
  return `About ${x.n} ${unit(x)} to ${y.n} ${unit(y)}`;
}

// Repo scan: map files found in a repo to a selection, using each option's `detect` hints.
// repo = { hasPackageJson, deps: string[], files: string[] (paths relative to the app root), texts: { [path]: string } }
// Returns { selection, evidence: { [dim]: string[] }, signals: [{ id, hits }] }. Registrar can't be detected.
export function detect(rules, repo) {
  const deps = new Set(repo.deps || []);
  const files = new Set(repo.files || []);
  const texts = repo.texts || {};
  const dirHas = (dir) => [...files].some((f) => f.startsWith(dir.replace(/\/$/, "") + "/"));
  const astroCfg = Object.keys(texts).find((k) => /^astro\.config\./.test(k));
  const astroServer = astroCfg ? /output\s*:\s*['"](server|hybrid)['"]/.test(texts[astroCfg]) : false;
  let vercelJson = null;
  try { vercelJson = texts["vercel.json"] ? JSON.parse(texts["vercel.json"]) : null; } catch { vercelJson = null; }
  const wranglerText = Object.entries(texts).filter(([k]) => /^wrangler\.(toml|json|jsonc)$/.test(k)).map(([, v]) => v).join("\n");

  const selection = {};
  const evidence = {};
  for (const dim of rules.dimensions) {
    if (dim.id === "registrar") continue;
    for (const opt of dim.options) {
      const d = opt.detect;
      if (!d) continue;
      const ev = [];
      if (d.no_package_json && repo.hasPackageJson) continue;
      if (d.deps) {
        if (!d.deps.every((x) => deps.has(x))) continue;
        d.deps.forEach((x) => ev.push(`package.json → ${x}`));
      }
      if (d.not_deps && d.not_deps.some((x) => deps.has(x))) continue;
      if (d.static && astroServer) continue;
      if (d.server && !astroServer) continue;
      if (d.server) ev.push(`${astroCfg} → output: server`);
      // "Any of" signals: at least one must match when any are given.
      const anyHits = [];
      (d.any_deps || []).forEach((x) => deps.has(x) && anyHits.push(`package.json → ${x}`));
      (d.files || []).forEach((f) => files.has(f) && anyHits.push(f));
      (d.dirs || []).forEach((f) => dirHas(f) && anyHits.push(f + "/"));
      if (d.vercel_json_key && vercelJson && vercelJson[d.vercel_json_key]) anyHits.push(`vercel.json → ${d.vercel_json_key}`);
      if (d.netlify_toml_has && texts["netlify.toml"] && texts["netlify.toml"].includes(d.netlify_toml_has)) anyHits.push(`netlify.toml → ${d.netlify_toml_has}`);
      if (d.wrangler_key && wranglerText.includes(d.wrangler_key)) anyHits.push(`wrangler config → ${d.wrangler_key}`);
      const needsAny = ["any_deps", "files", "dirs", "vercel_json_key", "netlify_toml_has", "wrangler_key"].some((k) => d[k]);
      if (needsAny && !anyHits.length) continue;
      if (!ev.length && !anyHits.length) continue;
      selection[dim.id] = opt.id;
      evidence[dim.id] = [...ev, ...anyHits];
      break;
    }
  }

  const signals = [];
  for (const s of rules.signals || []) {
    const hits = (s.any_deps || []).filter((x) => deps.has(x));
    if (hits.length) signals.push({ id: s.id, hits });
  }
  return { selection, evidence, signals };
}

function uniqueDocs(docs) {
  const seen = new Set();
  return docs.filter((d) => (seen.has(d.url) ? false : seen.add(d.url)));
}

const link = (d) => `[${d.title}](${d.url})`;
const esc = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");

export function toMarkdown(rules, report, meta = {}) {
  const L = rules.labels;
  const out = [];
  const title = meta.title || "your app";
  out.push(`# Fit check: ${title}`, "");
  out.push(
    `> Generated by [fitcheck](https://runfitcheck.dev) on ${meta.date || new Date().toISOString().slice(0, 10)} from ${meta.source || "the stack you picked"}, using rules version ${report.rulesVersion}. Rules only, no AI.`,
    "> Cloudflare changes often. Check the linked docs before acting on anything here. For a code-level check, run the /fitcheck skill in your repo.",
    ""
  );
  if (meta.answer) out.push(`## ${meta.answer.word}`, "", meta.answer.sentence, "");
  if (meta.estimate) out.push(`**Time:** ${meta.estimate.time} of hands-on work${meta.estimate.dnsWait ? ", plus waiting for DNS to switch over" : ""}. **Difficulty:** ${meta.estimate.difficulty}.${meta.estimate.stretchNote ? " " + meta.estimate.stretchNote : ""}`, "");
  out.push(`## Verdict: ${report.verdict.name}`, "", [report.summary, report.verdict.id === "unknown" ? report.verdict.when : ""].filter(Boolean).join(" "), "");
  out.push(`**Effort:** ${report.effort}${report.effortText ? ` (${report.effortText})` : ""}`, "");
  out.push(`| ${L.ok.emoji} ${L.ok.name} | ${L.warn.emoji} ${L.warn.name} | ${L.keep.emoji} ${L.keep.name} |`, "|---|---|---|", `| ${report.counts.ok} | ${report.counts.warn} | ${report.counts.keep} |`, "");

  out.push("## Your stack", "");
  for (const dim of rules.dimensions) {
    const c = dim.id === "registrar" ? report.registrar : report.choices[dim.id];
    if (c) out.push(`- **${dim.label}:** ${c}`);
  }
  const ctx = report.context || {};
  if (ctx.dnsProvider) out.push(`- **DNS provider:** ${ctx.dnsProvider}`);
  if (ctx.email) out.push(`- **Email:** ${ctx.email} (keep its MX and TXT records when you move DNS)`);
  out.push("");

  if (report.alreadyOnCloudflare) out.push("Your app already runs on Cloudflare, so there's nothing to migrate for hosting. Below is only what still lives somewhere else.", "");
  out.push(report.alreadyOnCloudflare ? "## Still elsewhere" : "## Mapping", "", "| | Part of your app | On Cloudflare | What to know | Docs |", "|---|---|---|---|---|");
  for (const r of report.rows) {
    const effort = r.effort ? ` Effort: ${r.effort}.` : "";
    const ev = r.evidence ? ` Found in ${r.evidence.map((e) => "`" + e + "`").join(", ")}.` : "";
    out.push(`| ${r.emoji} | ${esc(r.part)} | ${esc(r.target)} | ${esc(r.notes + effort + ev)} | ${r.docs.map(link).join(", ")} |`);
  }
  out.push("");

  out.push("## What will break (and how to fix it)", "");
  if (!report.blockers.length) out.push("Nothing in the stack you picked is a known blocker. Code-level issues (native modules, disk writes) only show up in a repo scan or the /fitcheck skill.", "");
  report.blockers.forEach((b, i) => {
    out.push(`### ${i + 1}. ${b.title} (${b.effort})`, "", `- **What happens:** ${b.what}`, `- **Why:** ${b.why}`, `- **Fix:** ${b.fix}`);
    if (b.docs.length) out.push(`- **Docs:** ${b.docs.map(link).join(", ")}`);
    out.push("");
  });

  if (report.notes.length) {
    out.push("## Also check", "");
    for (const n of report.notes) out.push(`- ${n.note}${n.docs.length ? " " + n.docs.map(link).join(", ") : ""}`);
    out.push("");
  }

  if (report.steps.length) {
  out.push("## Your plan", "", "Do these in order.", "");
  for (const s of report.steps) {
    const t = stepTime(s);
    out.push(`- [ ] **${s.n}. ${s.title}**${t ? ` (${t.charAt(0).toLowerCase() + t.slice(1)})` : ""}`);
    if (s.cmd) out.push(`  \`${s.cmd}\``);
    if (s.detail) out.push(`  ${s.detail}`);
    if (s.docs && s.docs.length) out.push(`  ${s.docs.map(link).join(", ")}`);
  }
  out.push("");

  }
  if (report.rollback.length) {
  out.push("## If something goes wrong", "");
  for (const r of report.rollback) out.push(`- ${r}`);
  out.push(`- Docs: ${report.rollbackDocs.map(link).join(", ")}`, "");
  }

  out.push("## Pricing", "", `fitcheck doesn't make pricing claims. See ${link(report.pricing)}.`, "");
  out.push("## Docs used", "");
  for (const d of report.docsUsed) out.push(`- ${link(d)}`);
  out.push("", "---", "", "*fitcheck is not affiliated with or endorsed by Cloudflare.*", "");
  return out.join("\n");
}
