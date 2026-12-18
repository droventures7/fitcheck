// runfitcheck.dev
// Type a domain, press Run. /api/check looks at the site, its DNS and its registrar, then the report renders straight away.
// Anything the check can't see is asked as a question below the answer, and every answer updates the report.
// A public GitHub repo scan (/api/scan) can add what's in the code. Every verdict comes from rules.json, never from AI.
import { evaluate, toMarkdown, estimate, stepTime } from "/engine.js";

const $ = (sel, el = document) => el.querySelector(sel);
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rich = (s) => escapeHtml(s).replace(/`([^`]+)`/g, "<code>$1</code>"); // escape, then `code` spans
const plain = (s) => String(s).replace(/`/g, "");
const docLinks = (docs) => (docs || []).map((d) => `<a href="${escapeHtml(d.url)}" target="_blank" rel="noopener">${escapeHtml(d.title)}</a>`).join("");
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const wide = matchMedia("(min-width: 761px)");
const CHEV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const LABEL_TEXT = { ok: "Moves as is", warn: "Needs changes", keep: "Stays where it is" };
const dot = (label) =>
  LABEL_TEXT[label]
    ? `<span class="dot ${label}" aria-hidden="true"></span><span class="sr-only">${LABEL_TEXT[label]}.</span>`
    : `<span class="dot" aria-hidden="true"></span>`;

let rules;

// ---------- company logos ----------

// Name patterns to files in /img/logos. A label that could mean several companies gets no logo, so we never show the wrong one.
const LOGOS = [
  ["cloudflare", /^(already on |behind )?cloudflare\b/], ["nextjs", /^next\.js/], ["reactrouter", /^react router/], ["astro", /^astro\b/],
  ["svelte", /^sveltekit/], ["nuxt", /^nuxt/], ["angular", /^angular/], ["tanstack", /^tanstack/], ["vite", /^vite\b/], ["gatsby", /^gatsby/],
  ["docusaurus", /^docusaurus/], ["hugo", /^hugo/], ["jekyll", /^jekyll/], ["eleventy", /^eleventy/], ["vitepress", /^vitepress/],
  ["html5", /^plain html/], ["nodejs", /^node server/], ["hono", /^hono\b/], ["python", /^python/], ["php", /^php/], ["wordpress", /^wordpress/],
  ["rails", /^ruby on rails/], ["vercel", /^vercel/], ["netlify", /^netlify/], ["render", /^render$/], ["railway", /^railway/], ["fly", /^fly\.io/],
  ["heroku", /^heroku/], ["digitalocean", /^digitalocean/], ["route53", /^amazon route 53/], ["s3", /^amazon s3/], ["ses", /^amazon ses/],
  ["cognito", /^amazon cognito/], ["dynamodb", /^dynamodb/], ["aws", /^(aws|amazon)\b/], ["gcloud", /^google cloud (or|storage)/],
  ["google", /^google workspace/], ["azure", /^azure/], ["deno", /^deno/], ["github", /^github/], ["gitlab", /^gitlab/], ["webflow", /^webflow/],
  ["framer", /^framer/], ["squarespace", /^squarespace/], ["wix", /^wix/], ["shopify", /^shopify/], ["supabase", /^supabase/], ["neon", /^neon\b/],
  ["postgres", /^postgres/], ["planetscale", /^planetscale/], ["mysql", /^mysql/], ["turso", /^turso/], ["upstash", /^upstash/], ["redis", /^redis/],
  ["sqlite", /^sqlite/], ["mongodb", /^mongodb/], ["firebase", /^firebase/], ["convex", /^convex/], ["clerk", /^clerk/], ["auth0", /^auth0/],
  ["workos", /^workos/], ["betterauth", /^better auth/], ["keycloak", /^keycloak/], ["godaddy", /^godaddy/], ["namecheap", /^namecheap/],
  ["microsoft", /^(microsoft 365|sql server)/], ["zoho", /^zoho/], ["proton", /^proton/], ["icloud", /^icloud/], ["mailgun", /^mailgun/],
  ["porkbun", /^porkbun/], ["gandi", /^gandi/], ["hostinger", /^hostinger/], ["stripe", /^stripe/],
];
const logoId = (name) => {
  const n = String(name || "").toLowerCase().replace(/^built in /, "");
  return (LOGOS.find(([, re]) => re.test(n)) || [])[0];
};
// The company name is always written next to the logo, so the image itself is hidden from screen readers.
const logoImg = (id, lazy) => (id ? `<span class="logo" aria-hidden="true"><img src="/img/logos/${id}.svg" alt=""${lazy ? ' loading="lazy"' : ""}></span>` : "");
// What we saw can be more exact than the list option: "Webflow" rather than "Site builder".
const rowLogo = (row, sel) => {
  const k = known(row.dimension);
  return (k && k.maps_to === sel[row.dimension] && logoId(k.value)) || logoId(row.choice);
};
const CF_TARGET = /\b(Workers?|Cloudflare|Wrangler|R2|D1|KV|Queues|Cron Triggers|Workflows|Durable Objects?|Browser Run)\b/;
function targetLogo(row, sel) {
  if (/^(keep|stay)/i.test(row.target)) return rowLogo(row, sel);
  return /^(check|depends|same|another|pure)/i.test(row.target) || !CF_TARGET.test(row.target) ? "" : "cloudflare";
}

// ---------- small helpers ----------

function setupTheme() {
  const btn = $("#theme-btn");
  const sync = () => {
    const light = document.documentElement.dataset.theme === "light";
    btn.setAttribute("aria-label", light ? "Switch to dark theme" : "Switch to light theme");
  };
  sync();
  btn.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("fc-theme", next); } catch {}
    sync();
  });
}

function setupCopyButtons() {
  document.querySelectorAll("[data-copy]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const text = document.getElementById(btn.dataset.copy).innerText.trim();
      navigator.clipboard.writeText(text).then(() => {
        btn.textContent = "Copied";
        setTimeout(() => (btn.textContent = "Copy"), 1600);
      });
    })
  );
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Short hover/focus definitions for Cloudflare terms (rules.json → glossary), first use only. Skips text inside <code>.
let glossUsed = new Set();
function gloss(html) {
  const g = rules.glossary || {};
  const terms = Object.keys(g).sort((a, b) => b.length - a.length);
  const slots = [];
  let inCode = 0;
  const out = html
    .split(/(<[^>]+>)/)
    .map((seg) => {
      if (seg.startsWith("<")) {
        if (/^<code/i.test(seg)) inCode++;
        else if (/^<\/code/i.test(seg)) inCode--;
        return seg;
      }
      if (inCode) return seg;
      for (const t of terms) {
        if (glossUsed.has(t)) continue;
        const re = new RegExp(`(^|[^\\w-])(${t.replace(/ /g, "\\s")})(?![\\w-])`);
        if (!re.test(seg)) continue;
        glossUsed.add(t);
        seg = seg.replace(re, (_, pre, word) => {
          slots.push(`<span class="term" tabindex="0">${word}<span class="def" role="tooltip">${escapeHtml(g[t])}</span></span>`);
          return `${pre}\u0000${slots.length - 1}\u0000`;
        });
      }
      return seg;
    })
    .join("");
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => slots[i]);
}

const joinWords = (list) => (list.length <= 1 ? list.join("") : list.slice(0, -1).join(", ") + " and " + list[list.length - 1]);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- custom dropdown (listbox pattern, keyboard accessible) ----------

let ddSeq = 0;
function dropdown({ labelId, options, value, onChange }) {
  const n = ++ddSeq;
  const wrap = document.createElement("div");
  wrap.className = "dd";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "dd-btn";
  btn.id = `dd${n}-btn`;
  btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-labelledby", `${labelId} ${btn.id}`);
  const list = document.createElement("ul");
  list.className = "dd-list";
  list.id = `dd${n}-list`;
  list.tabIndex = -1;
  list.hidden = true;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-labelledby", labelId);
  btn.setAttribute("aria-controls", list.id);
  const logos = options.some((o) => logoId(o.label));
  const items = options.map((o, i) => {
    const li = document.createElement("li");
    li.id = `dd${n}-o${i}`;
    li.setAttribute("role", "option");
    li.dataset.value = o.id;
    li.innerHTML = `${logos ? logoImg(logoId(o.label), true) || '<span class="logo none"></span>' : ""}<span>${escapeHtml(o.label)}</span>`;
    list.append(li);
    return li;
  });
  wrap.append(btn, list);

  let cur = value;
  let active = 0;
  let typed = "";
  let typedAt = 0;
  const indexOf = (v) => Math.max(0, items.findIndex((li) => li.dataset.value === v));
  const paintButton = () => (btn.innerHTML = `<span class="dd-val">${logoImg(logoId(items[indexOf(cur)].textContent))}${escapeHtml(items[indexOf(cur)].textContent)}</span>${CHEV}`);
  const paintList = () => {
    items.forEach((li, i) => {
      li.setAttribute("aria-selected", String(li.dataset.value === cur));
      li.classList.toggle("active", i === active);
    });
    list.setAttribute("aria-activedescendant", items[active].id);
    const li = items[active];
    if (li.offsetTop < list.scrollTop) list.scrollTop = li.offsetTop;
    else if (li.offsetTop + li.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = li.offsetTop + li.offsetHeight - list.clientHeight;
  };
  const open = () => {
    list.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    typed = "";
    active = indexOf(cur);
    paintList();
    list.focus();
  };
  const close = (focusButton) => {
    list.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (focusButton) btn.focus();
  };
  const choose = (i) => {
    const changed = items[i].dataset.value !== cur;
    cur = items[i].dataset.value;
    paintButton();
    close(true);
    if (changed) onChange(cur);
  };

  btn.addEventListener("click", () => (list.hidden ? open() : close(true)));
  btn.addEventListener("keydown", (e) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
      e.preventDefault();
      open();
    }
  });
  list.addEventListener("keydown", (e) => {
    const last = items.length - 1;
    if (e.key === "ArrowDown") active = Math.min(last, active + 1);
    else if (e.key === "ArrowUp") active = Math.max(0, active - 1);
    else if (e.key === "Home") active = 0;
    else if (e.key === "End") active = last;
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return choose(active); }
    else if (e.key === "Escape") { e.preventDefault(); return close(true); }
    else if (e.key === "Tab") return close(false);
    else if (e.key.length === 1 && (/\S/.test(e.key) || typed)) {
      // Type-ahead: letters typed close together build a word ("ren" finds Render). Repeating one letter cycles.
      const now = Date.now();
      typed = now - typedAt < 700 ? typed + e.key.toLowerCase() : e.key.toLowerCase();
      typedAt = now;
      const same = [...typed].every((c) => c === typed[0]);
      const query = same ? typed[0] : typed;
      const from = same ? active + 1 : active;
      const order = [...items.slice(from), ...items.slice(0, from)];
      const hit = order.find((li) => li.textContent.toLowerCase().startsWith(query));
      if (hit) active = items.indexOf(hit);
    } else return;
    e.preventDefault();
    paintList();
  });
  list.addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (li) choose(items.indexOf(li));
  });
  list.addEventListener("mousemove", (e) => {
    const li = e.target.closest("li");
    if (li && items.indexOf(li) !== active) { active = items.indexOf(li); paintList(); }
  });
  wrap.addEventListener("focusout", (e) => {
    if (!wrap.contains(e.relatedTarget)) close(false);
  });
  paintButton();
  return wrap;
}

// ---------- state ----------

// site/dns/registrar: results from /api/check. repo: result from /api/scan. answers: what the person picked.
const state = { host: null, site: null, dns: null, registrar: null, failed: {}, repo: null, answers: {} };
const SITE_KEY = { host: "hosting", framework: "framework", database: "database", auth: "auth", storage: "storage", jobs: "jobs" };
const QUESTIONS = [
  { dim: "host", q: "Where does your code run?" },
  { dim: "framework", q: "What is your site built with?" },
  { dim: "database", q: "What database do you use?" },
  { dim: "auth", q: "How do people sign in?", more: true },
  { dim: "storage", q: "Where are uploaded files kept?", more: true },
  { dim: "jobs", q: "Does anything run on a schedule or in the background?", more: true },
];
const optionLabel = (dim, id) => {
  const o = rules.dimensions.find((d) => d.id === dim)?.options.find((x) => x.id === id);
  return o ? o.label : id;
};

// What we know about a part without asking: from the repo scan first (it reads the code), then from the outside check.
function known(dim) {
  const r = state.repo;
  if (r && r.selection && r.selection[dim]) {
    const files = (r.evidence && r.evidence[dim]) || [];
    return { value: optionLabel(dim, r.selection[dim]), maps_to: r.selection[dim], evidence: files.length ? files.map((f) => `found ${f} in the repo`) : ["found in the repo"], source: "repo" };
  }
  const f = state.site && state.site[SITE_KEY[dim]];
  if (f && (f.status === "found" || f.status === "seen") && f.maps_to) return { ...f, source: "site" };
  return null;
}

function selection() {
  const sel = {};
  for (const { dim } of QUESTIONS) {
    const a = state.answers[dim];
    const k = known(dim);
    if (a && a !== "unsure") sel[dim] = a;
    else if (k) sel[dim] = k.maps_to;
  }
  const reg = state.registrar && state.registrar.registrar;
  if (reg && reg.status === "found" && reg.maps_to) sel.registrar = reg.maps_to;
  return sel;
}

function context() {
  const d = state.dns;
  const ctx = { notes: [] };
  if (d && d.dns && d.dns.status === "found") {
    ctx.dnsProvider = d.dns.value;
    ctx.dnsCloudflare = !!d.dns.cloudflare;
  }
  if (d && d.email && d.email.status === "found" && !d.email.none) ctx.email = d.email.value;
  return ctx;
}

// ---------- the plain answer ----------

const SIZE = { small: "small", medium: "medium-sized", large: "big" };

function plainAnswer(r, sel, ctx) {
  if (state.site && state.site.self) return { word: "Yes", tone: "ok", sentence: "This is fitcheck. It runs on Cloudflare Workers." };
  const nameOf = (row) => {
    const k = known(row.dimension);
    if (k && k.maps_to === sel[row.dimension] && k.value) return k.value;
    // Picked from a list: use the option's short name, or its label without the examples in brackets.
    const dim = rules.dimensions.find((d) => d.id === row.dimension);
    const opt = dim && dim.options.find((o) => o.id === sel[row.dimension]);
    return (opt && opt.short) || row.choice.replace(/\s*\([^)]*\)/g, "");
  };
  const builder = state.site && state.site.hosting && state.site.hosting.status === "found" ? state.site.hosting.value : "a site builder";
  const changes = [];
  const moves = [];
  const stays = [];
  const ordered = [...r.rows].sort((a, b) => (b.dimension === "host") - (a.dimension === "host"));
  for (const row of ordered) {
    const name = row.dimension.startsWith("signal:") ? plain(row.part) : nameOf(row);
    if (row.label === "warn") {
      if (row.dimension === "framework" && sel.framework === "platform") changes.push(`your site is built in ${builder}, so moving it means rebuilding it`);
      else if (row.effort === "unknown" || !SIZE[row.effort]) changes.push(`${name} needs a closer look`);
      else if (row.dimension === "host") changes.push(`moving off ${name} is a ${SIZE[row.effort]} job`);
      else changes.push(`${name} needs a ${SIZE[row.effort]} change`);
    } else if (row.label === "ok") moves.push(name);
    else if (row.label === "keep" && !(row.dimension === "host" && sel.host === "site-builder")) stays.push(row.dimension === "dns" ? `your DNS at ${ctx.dnsProvider}` : name);
  }
  if (ctx.email) stays.push(`${ctx.email} email`);
  // When a clause already has "and" in it, separate the clauses with a comma too, so the sentence stays readable.
  const joinRest = (list) => (list.length > 1 && list.some((x) => x.includes(" and ")) ? list.slice(0, -1).join(", ") + ", and " + list[list.length - 1] : joinWords(list));
  const rest = [];
  if (ctx.dnsCloudflare) rest.push("your DNS is already on Cloudflare");
  if (moves.length) rest.push(`${joinWords(moves)} ${moves.length === 1 ? "moves as is" : "move as they are"}`);
  if (stays.length) rest.push(`${joinWords(stays)} ${stays.length === 1 ? "stays as is" : "stay as they are"}`);

  if (r.alreadyOnCloudflare) {
    const tail = [...changes, ...rest.filter((x) => !x.startsWith("your DNS is already"))];
    return { word: "Yes", tone: "ok", sentence: `You're already on Cloudflare.${tail.length ? " " + cap(joinRest(tail)) + "." : ""}` };
  }
  if (!r.rows.length) {
    return { word: "Maybe", tone: "muted", sentence: "We couldn't see what your site is built with or where its code runs. Answer the questions below and this will fill in." };
  }
  let word = { now: "Yes", changes: "Mostly", significant: "Not yet", unknown: "Can't tell yet" }[r.verdict.id] || "Mostly";
  // A site that moves as is, where the only change is a small move of host settings, is a plain yes.
  const warnRows = r.rows.filter((x) => x.label === "warn");
  const fwRow = r.rows.find((x) => x.dimension === "framework");
  if (word === "Mostly" && fwRow && fwRow.label === "ok" && !r.blockers.length && warnRows.every((x) => x.dimension === "host" && x.effort === "small")) word = "Yes";
  const tone = { Yes: "ok", Mostly: "warn", "Not yet": "bad", "Can't tell yet": "muted" }[word];
  const shortRest = rest.slice(0, 3);
  const sentence = changes.length
    ? cap(joinWords(changes)) + (shortRest.length ? "; " + joinRest(shortRest) : "") + "."
    : cap(joinRest(shortRest)) + ".";
  return { word, tone, sentence };
}

// ---------- the report ----------

let drawnOnce = false;
let mapCleanup = null;

function renderReport({ fresh } = {}) {
  const box = $("#report");
  if (fresh) {
    drawnOnce = false;
    box.innerHTML = `<div id="r-top"></div><div id="r-q"></div><div id="r-bottom"></div>`;
    renderQuestions();
  }
  glossUsed = new Set();
  const sel = selection();
  const ctx = context();
  const r = evaluate(rules, sel, { context: ctx, evidence: {}, signals: (state.repo && state.repo.signals) || [] });
  const ans = plainAnswer(r, sel, ctx);
  const est = estimate(rules, r, unanswered());
  ans.estimate = est;
  const cost = rules.cost;
  const hasMap = r.rows.length > 0;
  const hasPlan = r.steps.length > 0 || hasMap;
  $("#r-top").innerHTML = `
    <nav class="r-nav" aria-label="Report sections">
      <a href="#sec-score">Scorecard</a><a href="#sec-found">What we found</a>${hasMap ? `<a href="#sec-map">Cloudflare mapping</a>` : ""}${hasPlan ? `<a href="#sec-plan">Your plan</a>` : ""}
    </nav>
    <section id="sec-score" class="sec" aria-label="Scorecard">
    <div class="score">
      <div class="tile tile-answer">${ring(r)}<div><span class="tile-k">Answer</span><span class="tile-v answer-word ${ans.tone}" id="answer" tabindex="-1">${escapeHtml(ans.word)}</span>${tally(r)}</div></div>
      <div class="tile"><span class="tile-k">Time</span><span class="tile-v">${escapeHtml(est.time)}</span>${timeMeter(est)}<span class="tile-sub">of hands-on work${est.dnsWait ? ", plus waiting for DNS to switch over" : ""}</span></div>
      <div class="tile"><span class="tile-k">Difficulty</span><span class="tile-v">${escapeHtml(est.difficulty)}</span>${diffMeter(est)}</div>
    </div>
    <p class="answer-sentence">${escapeHtml(ans.sentence)}</p>
    <p class="est-line">${est.stretchNote ? `${escapeHtml(est.stretchNote)} ` : ""}<button type="button" class="linkbtn est-toggle" aria-expanded="${estOpen}" aria-controls="est-how">How we estimate</button></p>
    <div class="est-how" id="est-how" ${estOpen ? "" : "hidden"}>
      ${rules.estimate.method.map((m) => `<p>${escapeHtml(m)}</p>`).join("")}
      <p><a href="https://github.com/droventures7/fitcheck/blob/main/skills/fitcheck/references/rules.json" target="_blank" rel="noopener">See every hour range in rules.json</a></p>
    </div>
    <details class="know">
      <summary>Good to know before you move</summary>
      ${afterMove(r, sel, est)}
      ${cost ? `<p class="cost">${escapeHtml(cost.text)} <a href="${escapeHtml(rules.docs[cost.docs].url)}" target="_blank" rel="noopener">${escapeHtml(rules.docs[cost.docs].title)}</a></p>` : ""}
    </details>
    ${sourceLine()}
    </section>
    <section id="sec-found" class="sec" aria-labelledby="h-found">
    <h2 class="r-h" id="h-found">What we found</h2>
    <ul class="facts">${facts(r, sel).join("")}</ul>
    </section>`;
  const et = $("#r-top .est-toggle");
  et.addEventListener("click", () => {
    estOpen = et.getAttribute("aria-expanded") !== "true";
    et.setAttribute("aria-expanded", String(estOpen));
    $("#est-how").hidden = !estOpen;
  });
  $("#r-top").querySelectorAll(".how").forEach((b) =>
    b.addEventListener("click", () => {
      const open = b.getAttribute("aria-expanded") !== "true";
      b.setAttribute("aria-expanded", String(open));
      document.getElementById(b.getAttribute("aria-controls")).hidden = !open;
    })
  );
  renderBottom(r, sel, ans);
  watchNav();
}

let estOpen = false;

// ---------- small charts ----------

function counts(r) {
  const c = { ok: 0, warn: 0, keep: 0 };
  for (const row of r.rows) if (c[row.label] !== undefined) c[row.label]++;
  return c;
}

// A ring split by how many parts move as is, need changes or stay put.
function ring(r) {
  const c = counts(r);
  const total = c.ok + c.warn + c.keep;
  const R = 26, C = 2 * Math.PI * R;
  let off = 0;
  const segs = total
    ? ["ok", "warn", "keep"].filter((k) => c[k]).map((k) => {
        const len = (c[k] / total) * C;
        const gap = total > 1 ? 2 : 0;
        const el = `<circle class="seg ${k}" r="${R}" cx="32" cy="32" stroke-dasharray="${Math.max(0, len - gap)} ${C}" stroke-dashoffset="${-off}"/>`;
        off += len;
        return el;
      }).join("")
    : "";
  return `<svg class="ring" viewBox="0 0 64 64" aria-hidden="true"><circle class="track" r="${R}" cx="32" cy="32"/>${segs}<text x="32" y="36" text-anchor="middle">${total || "?"}</text></svg>`;
}

function tally(r) {
  const c = counts(r);
  const items = [["ok", c.ok, "move as is"], ["warn", c.warn, c.warn === 1 ? "needs changes" : "need changes"], ["keep", c.keep, c.keep === 1 ? "stays" : "stay"]].filter((x) => x[1]);
  if (!items.length) return "";
  return `<ul class="tally">${items.map(([k, n, t]) => `<li>${dot(k)}<b>${n}</b> ${t}</li>`).join("")}</ul>`;
}

const TIME_TICKS = ["Hours", "", "Days", "", "Weeks"];
function timeMeter(est) {
  const b = rules.estimate.buckets;
  const lo = b.findIndex((x) => est.time.startsWith(x.label));
  let hi = lo;
  b.forEach((x, i) => { if (i > lo && est.time.toLowerCase().endsWith(x.label.toLowerCase())) hi = i; });
  return `<div class="meter" aria-hidden="true">${b.map((_, i) => `<span class="${i <= lo ? "on" : i <= hi ? "maybe" : ""}"></span>`).join("")}</div>
    <div class="ticks" aria-hidden="true">${TIME_TICKS.map((t) => `<span>${t}</span>`).join("")}</div>`;
}

function diffMeter(est) {
  const lv = ["Easy", "Medium", "Hard"];
  const d = lv.indexOf(est.difficulty);
  return `<div class="meter m3 d${d}" aria-hidden="true">${lv.map((_, i) => `<span class="${i <= d ? "on" : ""}"></span>`).join("")}</div>
    <div class="ticks t3" aria-hidden="true">${lv.map((t) => `<span>${t}</span>`).join("")}</div>`;
}

// Highlight the section in view in the section bar.
let navObs = null;
function watchNav() {
  if (navObs) navObs.disconnect();
  const links = [...document.querySelectorAll(".r-nav a")];
  if (!links.length || !("IntersectionObserver" in window)) return;
  navObs = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      links.forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + e.target.id));
    }
  }, { rootMargin: "-20% 0px -70% 0px" });
  document.querySelectorAll("#report .sec").forEach((sct) => navObs.observe(sct));
}

// A few things that work differently once you're on Workers, picked by rules from what we know.
function afterMove(r, sel, est) {
  if (r.alreadyOnCloudflare || !r.rows.length) return "";
  const items = [];
  // The Paid plan point lives in the cost line, which always shows.
  const db = r.rows.find((x) => x.dimension === "database" && x.label !== "ok");
  if (db && !["d1", "none"].includes(sel.database)) items.push("Your database stays where it is, so each query travels from Cloudflare to its region. Smart Placement can run the Worker closer to it.");
  if (["vercel", "netlify"].includes(sel.host)) items.push("Logs and preview deployments aren't automatic. Turn on Workers Logs, and connect your Git repo with Workers Builds for preview links.");
  if (rules.estimate.server_frameworks.includes(sel.framework)) items.push("Each Worker has 128 MB of memory and no lasting disk, so state lives in a database, KV, R2 or Durable Objects.");
  if (est.settle) items.push("Allow a few extra hours in the first week for CPU limits, caching and logs.");
  if (!items.length) return "";
  return `<div class="after"><p class="after-h">After the move</p><ul>${items.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul></div>`;
}

// Main questions the person hasn't answered yet. They stretch the time estimate.
function unanswered() {
  if (state.site && state.site.self) return [];
  const builder = (known("framework") || {}).maps_to === "platform";
  return QUESTIONS.filter(({ dim, more }) => !more && !known(dim) && !(builder && dim !== "host"))
    .filter(({ dim }) => !state.answers[dim] || state.answers[dim] === "unsure")
    .map(({ dim }) => dim);
}

function sourceLine() {
  const parts = [];
  if (state.host) parts.push(`what any browser can see on ${escapeHtml(state.host)}`);
  if (state.repo) parts.push(`the code in ${escapeHtml(state.repo.repo.owner + "/" + state.repo.repo.repo)}`);
  return parts.length ? `<p class="source">Based on ${parts.join(" and ")}.</p>` : "";
}

function fact(key, label, value, evidence, note) {
  const id = `how-${key}`;
  const how = (evidence && evidence.length) || note;
  return `<li class="fact">
    <div class="fact-row">${dot(label)}<span class="fact-k">${escapeHtml(key === "dns" ? "DNS" : cap(FACT_NAMES[key] || key))}</span>
      <span class="fact-v">${logoImg(logoId(value))}<span>${escapeHtml(value)}</span></span>
      ${how ? `<button type="button" class="how" aria-expanded="false" aria-controls="${id}">how we know</button>` : ""}</div>
    ${how ? `<div class="how-body" id="${id}" hidden>${(evidence || []).map((e) => `<div class="ev">${escapeHtml(e)}</div>`).join("")}${note ? `<p>${rich(note)}</p>` : ""}</div>` : ""}
  </li>`;
}
const FACT_NAMES = { host: "hosting", framework: "built with", database: "database", auth: "sign-in", storage: "file storage", jobs: "background jobs", dns: "DNS", registrar: "domain registered at", email: "email" };

function facts(r, sel) {
  const out = [];
  const rowLabel = (dim) => (r.rows.find((x) => x.dimension === dim) || {}).label;
  const failed = (part) => state.failed[part];
  if (state.host) {
    for (const dim of ["host", "framework"]) {
      const k = known(dim);
      if (failed("site")) out.push(fact(dim, null, "Couldn't check", [], failed("site")));
      else if (k) {
        const lbl = rowLabel(dim) || (r.alreadyOnCloudflare ? "ok" : null);
        out.push(fact(dim, lbl, k.value, k.evidence, k.note));
      } else {
        const f = state.site && state.site[SITE_KEY[dim]];
        const v = dim === "host" && f && f.proxied ? "Behind Cloudflare, but we can't see where the code runs" : "Couldn't tell from outside";
        out.push(fact(dim, null, v, f ? f.evidence : [], f && f.proxied ? null : null));
      }
    }
  } else {
    for (const dim of ["host", "framework"]) {
      const k = known(dim);
      if (k) out.push(fact(dim, rowLabel(dim), k.value, k.evidence, k.note));
    }
  }
  for (const dim of ["database", "auth", "storage", "jobs"]) {
    const k = known(dim);
    if (k && k.maps_to !== "none") {
      const how = k.status === "seen" ? [...k.evidence, "seen in the page, so it's probably there"] : k.evidence;
      out.push(fact(dim, rowLabel(dim), k.value, how, k.note));
    }
  }
  if (state.host) {
    const d = state.dns;
    if (failed("dns")) out.push(fact("dns", null, "Couldn't check", [], failed("dns")));
    else if (d) {
      if (d.dns.status === "found") out.push(fact("dns", "ok", d.dns.cloudflare ? "Already on Cloudflare" : d.dns.value, d.dns.evidence, d.dns.note));
      else out.push(fact("dns", null, "Couldn't tell", d.dns.evidence, d.dns.note));
    }
    const g = state.registrar && state.registrar.registrar;
    if (failed("registrar")) out.push(fact("registrar", null, "Couldn't check", [], failed("registrar")));
    else if (g) out.push(fact("registrar", g.status === "found" ? (g.maps_to === "cloudflare" ? "ok" : "keep") : null, g.status === "found" ? g.value : "Couldn't tell", g.evidence, g.note));
    if (d && !failed("dns")) {
      if (d.email.none) out.push(fact("email", null, "No email on this domain", d.email.evidence));
      else if (d.email.status === "found") out.push(fact("email", "keep", d.email.value, d.email.evidence, d.email.note));
      else out.push(fact("email", null, "Couldn't tell", d.email.evidence, d.email.note));
    }
  }
  const notes = [...((state.site && state.site.notes) || []), ...((state.repo && state.repo.notes) || [])];
  if (notes.length) out.push(`<li class="fact fact-note">${notes.map((n) => `<p>${rich(n)}</p>`).join("")}</li>`);
  return out;
}

function renderQuestions() {
  // A site builder's answer doesn't depend on databases or sign-in, so those questions are skipped for it.
  const builder = (known("framework") || {}).maps_to === "platform";
  const asked = QUESTIONS.filter(({ dim }) => !known(dim) && !(builder && dim !== "host"));
  const main = asked.filter((q) => !q.more);
  const more = asked.filter((q) => q.more);
  const box = $("#r-q");
  box.innerHTML = "";
  if (!asked.length) return;
  const offerRepo = state.host && !state.repo && !builder;
  box.innerHTML = `<h2 class="r-h">Not sure about</h2><p class="muted small">These change the answer. Pick one if you know it.</p><div class="qs"></div>${
    more.length ? `<button type="button" class="linkbtn more-btn" aria-expanded="false" aria-controls="qs-more">More questions</button><div class="qs" id="qs-more" hidden></div>` : ""
  }${
    offerRepo ? `<div class="repo-add"><label for="repo-inline">Have the code on GitHub? Add the repo to fill these in.</label>
      <form id="repo-inline-form" autocomplete="off" novalidate><input id="repo-inline" type="text" inputmode="url" spellcheck="false" autocapitalize="off" placeholder="github.com/owner/repo"><button type="submit" class="btn">Add repo</button></form>
      <p class="msg" id="repo-inline-msg" role="status" aria-live="polite"></p></div>` : ""
  }`;
  if (offerRepo) {
    const f = $("#repo-inline-form");
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = $("#repo-inline-msg");
      const b = f.querySelector("button");
      b.disabled = true;
      msg.className = "msg";
      msg.textContent = "Reading the repo…";
      try {
        const m = await scanRepo($("#repo-inline").value);
        // The questions were rebuilt; say what happened where the line was.
        const top = $("#r-q");
        const note = document.createElement("p");
        note.className = "muted small";
        note.setAttribute("role", "status");
        note.textContent = m.text;
        top.prepend(note);
      } catch (err) {
        msg.className = "msg err";
        msg.textContent = err.message;
        b.disabled = false;
      }
    });
  }
  const add = (container, { dim, q }) => {
    const labelId = `q-${dim}`;
    const row = document.createElement("div");
    row.className = "q";
    const hint = dim === "host" && state.site && state.site.hosting && state.site.hosting.proxied
      ? `<span class="q-hint">Cloudflare sits in front of your site, but that doesn't show where the code runs.</span>` : "";
    row.innerHTML = `<span class="q-text"><span id="${labelId}">${escapeHtml(q)}</span>${hint}</span>`;
    const dim0 = rules.dimensions.find((d) => d.id === dim);
    const options = [{ id: "unsure", label: "Not sure" }, ...dim0.options.map((o) => ({ id: o.id, label: o.label }))];
    row.append(dropdown({ labelId, options, value: state.answers[dim] || "unsure", onChange: (v) => { state.answers[dim] = v; renderReport(); } }));
    container.append(row);
  };
  const [qs, qsMore] = box.querySelectorAll(".qs");
  main.forEach((q) => add(qs, q));
  more.forEach((q) => add(qsMore, q));
  if (!main.length && qsMore) { qsMore.hidden = false; box.querySelector(".more-btn").remove(); }
  const mb = box.querySelector(".more-btn");
  if (mb)
    mb.addEventListener("click", () => {
      const open = mb.getAttribute("aria-expanded") !== "true";
      mb.setAttribute("aria-expanded", String(open));
      qsMore.hidden = !open;
      mb.textContent = open ? "Fewer questions" : "More questions";
    });
}

function renderBottom(r, sel, ans) {
  const box = $("#r-bottom");
  if (mapCleanup) { mapCleanup(); mapCleanup = null; }
  const useMap = wide.matches && r.rows.length > 0;

  let parts = "";
  if (r.rows.length) {
    parts = `<section id="sec-map" class="sec" aria-labelledby="h-map"><h2 class="r-h" id="h-map">${r.alreadyOnCloudflare ? "What's still somewhere else" : "Where each part goes"}</h2>` + (useMap ? mapHtml(r, sel) : listHtml(r, sel)) + `</section>`;
  }

  const steps = r.steps;
  const COPY = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
  const stepHtml = (s, i) => {
    const time = stepTime(s);
    return `<li class="step">
      <div class="step-head">
        <label class="n-check"><input type="checkbox" id="done-${i}" aria-label="Done: ${escapeHtml(plain(s.title))}"><span aria-hidden="true">${i + 1}</span></label>
        <button type="button" class="step-btn" aria-expanded="false" aria-controls="step-${i}"><span class="t">${rich(s.title)}${time ? `<span class="st">${escapeHtml(time)}</span>` : ""}</span>${CHEV}</button>
      </div>
      <div class="step-body" id="step-${i}" hidden>
        ${s.detail ? `<p>${gloss(rich(s.detail))}</p>` : ""}
        ${s.cmd ? `<div class="cmd"><pre><code>${escapeHtml(s.cmd)}</code></pre><button type="button" class="pill copy-cmd" data-cmd="${escapeHtml(s.cmd)}" aria-label="Copy the command">${COPY}Copy</button></div>` : ""}
        ${s.docs && s.docs.length ? `<div class="docs">${docLinks(s.docs)}</div>` : ""}
        ${time ? `<p class="step-time">${escapeHtml(time)}</p>` : ""}
      </div>
    </li>`;
  };
  const regHint = !sel.registrar && state.host && !r.alreadyOnCloudflare && steps.length
    ? `<p class="muted small">We couldn't tell where your domain is registered, so the plan doesn't include the domain steps yet.</p>` : "";
  // Group the steps into stages, shown as a short timeline.
  const STAGES = [["ready", "Get ready"], ["code", "Change the code"], ["test", "Test it online"], ["live", "Switch your domain"]];
  const groups = STAGES.map(([id, name]) => ({ id, name, items: steps.map((s, i) => [s, i]).filter(([s]) => (s.stage || "code") === id) })).filter((g) => g.items.length);
  const plan = steps.length
    ? `<section id="sec-plan" class="sec" aria-labelledby="h-plan"><h2 class="r-h" id="h-plan">Your plan</h2>
       <div class="prog"><div class="prog-bar"><span style="width:0%"></span></div><span class="prog-t" aria-live="polite">0 of ${steps.length} done</span></div>
       <ol class="stages" aria-hidden="true">${groups.map((g) => `<li><a href="#stage-${g.id}"><b>${g.items.length}</b> ${escapeHtml(g.name)}</a></li>`).join("")}</ol>
       ${groups.map((g) => `<h3 class="stage-h" id="stage-${g.id}">${escapeHtml(g.name)}</h3><ol class="checklist">${g.items.map(([s, i]) => stepHtml(s, i)).join("")}</ol>`).join("")}
       ${regHint}</section>`
    : r.rows.length
      ? `<section id="sec-plan" class="sec" aria-labelledby="h-plan"><h2 class="r-h" id="h-plan">Your plan</h2><p>Nothing to do. Everything you told us about is already where it needs to be.</p></section>`
      : "";

  box.innerHTML = `${parts}${plan}
    ${r.rows.length ? `<div class="dl-row"><button type="button" class="btn primary" id="dl">Download the full plan</button><span class="muted small">A Markdown file, <code>FIT-CHECK.md</code>, with every step and link.</span></div>` : ""}`;

  // One step open at a time.
  box.querySelectorAll(".step-btn").forEach((btn) =>
    btn.addEventListener("click", () => {
      const open = btn.getAttribute("aria-expanded") !== "true";
      box.querySelectorAll(".step-btn[aria-expanded='true']").forEach((o) => {
        o.setAttribute("aria-expanded", "false");
        document.getElementById(o.getAttribute("aria-controls")).hidden = true;
      });
      btn.setAttribute("aria-expanded", String(open));
      document.getElementById(btn.getAttribute("aria-controls")).hidden = !open;
    })
  );
  const prog = () => {
    const all = box.querySelectorAll(".step input");
    const done = box.querySelectorAll(".step input:checked").length;
    const bar = box.querySelector(".prog-bar span");
    if (bar) bar.style.width = `${all.length ? (done / all.length) * 100 : 0}%`;
    const t = box.querySelector(".prog-t");
    if (t) t.textContent = `${done} of ${all.length} done`;
  };
  box.querySelectorAll(".step input").forEach((cb) => cb.addEventListener("change", () => { cb.closest(".step").classList.toggle("done", cb.checked); prog(); }));
  box.querySelectorAll(".copy-cmd").forEach((b) =>
    b.addEventListener("click", () =>
      navigator.clipboard.writeText(b.dataset.cmd).then(() => {
        b.lastChild.textContent = "Copied";
        setTimeout(() => (b.lastChild.textContent = "Copy"), 1600);
      })
    )
  );
  const dl = $("#dl");
  if (dl)
    dl.addEventListener("click", () => {
      const title = state.host || (state.repo ? `${state.repo.repo.owner}/${state.repo.repo.repo}` : "your app");
      const source = [state.host && `a check of ${state.host} (what any browser can see)`, state.repo && `a scan of github.com/${state.repo.repo.owner}/${state.repo.repo.repo}`].filter(Boolean).join(" and ") + ", plus your answers";
      download("FIT-CHECK.md", toMarkdown(rules, r, { title, source, answer: ans, estimate: ans.estimate }));
    });
  box.querySelectorAll(".flow-more").forEach((b) =>
    b.addEventListener("click", () => {
      const open = b.getAttribute("aria-expanded") !== "true";
      b.setAttribute("aria-expanded", String(open));
      b.textContent = open ? "Hide" : "How";
      document.getElementById(b.getAttribute("aria-controls")).hidden = !open;
    })
  );
  if (useMap) drawMap(r);
}

function listHtml(r, sel) {
  return `<ol class="flow">${r.rows
    .map((row, i) => {
      const from = row.choice === "found in package.json" ? row.part : row.choice;
      const has = row.notes || row.docs.length;
      return `<li class="flow-row ${row.label}">
        <div class="flow-from"><span class="k">${escapeHtml(row.dimensionLabel)}</span><span class="v">${logoImg(rowLogo(row, sel))}<span>${rich(from)}</span></span></div>
        <div class="flow-link" aria-hidden="true"><svg viewBox="0 0 24 12"><path d="M1 6h19M15 1.5 20.5 6 15 10.5"/></svg></div>
        <div class="flow-to"><span class="k">${row.label === "keep" ? "Stays where it is" : "On Cloudflare"}</span><span class="v">${logoImg(targetLogo(row, sel))}<span>${gloss(rich(row.target))}</span></span></div>
        <span class="sr-only">${LABEL_TEXT[row.label] || ""}.</span>
        <div class="flow-foot">${row.effort && SIZE[row.effort] && row.label === "warn" ? `<span class="effort">${cap(SIZE[row.effort])} job</span>` : `<span class="flow-ok">${row.label === "ok" ? "Moves as is" : row.label === "keep" ? "No move needed" : ""}</span>`}${has ? `<button type="button" class="linkbtn flow-more" aria-expanded="false" aria-controls="flow-${i}">How</button>` : ""}</div>
        ${has ? `<div class="flow-body" id="flow-${i}" hidden><p>${gloss(rich(row.notes))}</p>${row.docs.length ? `<div class="docs">${docLinks(row.docs)}</div>` : ""}</div>` : ""}
      </li>`;
    })
    .join("")}</ol>`;
}

let tIndex = [];
function mapHtml(r, sel) {
  const targets = [];
  tIndex = r.rows.map((row) => {
    const logo = targetLogo(row, sel);
    let i = targets.findIndex((t) => t.target === row.target && t.logo === logo);
    if (i < 0) { targets.push({ target: row.target, label: row.label, logo }); i = targets.length - 1; }
    return i;
  });
  return `<div class="map">
      <svg class="wires" aria-hidden="true"></svg>
      <ul class="map-col left" aria-label="Your app">${r.rows
        .map((row) => `<li class="node"><div class="k">${dot(row.label)}${escapeHtml(row.dimensionLabel)}</div><div class="val">${logoImg(rowLogo(row, sel))}<span>${rich(row.choice === "found in package.json" ? row.part : row.choice)}</span></div>${row.effort && SIZE[row.effort] ? `<div class="eff">${SIZE[row.effort]} job</div>` : ""}</li>`)
        .join("")}</ul>
      <ul class="map-col right" aria-label="After the move">${targets
        .map((t) => `<li class="node"><div class="k">${t.label === "keep" ? "stays where it is" : "on Cloudflare"}<span class="sr-only">. ${LABEL_TEXT[t.label]}.</span></div><div class="val">${logoImg(t.logo)}<span>${gloss(rich(t.target))}</span></div></li>`)
        .join("")}</ul>
    </div>`;
}

function drawMap(r) {
  const map = $("#r-bottom .map");
  if (!map) return;
  const draw = (animate) => {
    if (!map.isConnected || !map.offsetParent) return;
    const box = map.getBoundingClientRect();
    const lefts = map.querySelectorAll(".map-col.left .node");
    const rights = map.querySelectorAll(".map-col.right .node");
    const svg = map.querySelector(".wires");
    svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
    svg.innerHTML = r.rows
      .map((row, i) => {
        const a = lefts[i].getBoundingClientRect();
        const b = rights[tIndex[i]].getBoundingClientRect();
        const x1 = a.right - box.left, y1 = a.top + a.height / 2 - box.top;
        const x2 = b.left - box.left, y2 = b.top + b.height / 2 - box.top;
        const dx = Math.max(24, (x2 - x1) * 0.55);
        return `<path class="${row.label}" d="M${x1} ${y1} C${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}"/>`;
      })
      .join("");
    if (animate && !reducedMotion()) {
      const paths = [...svg.querySelectorAll("path")];
      paths.forEach((p) => {
        const len = p.getTotalLength();
        p.style.strokeDasharray = `${len}`;
        p.style.strokeDashoffset = `${len}`;
      });
      requestAnimationFrame(() => requestAnimationFrame(() => {
        svg.classList.add("draw");
        paths.forEach((p, i) => { p.style.transitionDelay = `${i * 70}ms`; p.style.strokeDashoffset = "0"; });
      }));
    }
  };
  const ro = new ResizeObserver(() => draw(false));
  ro.observe(map);
  mapCleanup = () => ro.disconnect();
  requestAnimationFrame(() => { draw(!drawnOnce); drawnOnce = true; });
}

function showReport() {
  $("#report-frame").hidden = false;
  const a = $("#answer");
  a.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  a.focus({ preventScroll: true });
}

// ---------- the domain check ----------

const FATAL = ["invalid", "not_found", "blocked", "slow_down"];
let runSeq = 0;

async function runCheck(input) {
  const status = $("#status");
  const btn = $("#run-btn");
  const domain = input.trim();
  if (!domain) {
    status.className = "status err";
    status.textContent = "Type your app's domain first, like yourapp.com.";
    return;
  }
  const id = ++runSeq;
  const shown = domain.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  status.className = "status";
  status.textContent = `Checking ${shown}…`;
  btn.disabled = true;
  const get = (part) =>
    fetch(`/api/check?part=${part}&domain=${encodeURIComponent(domain)}`)
      .then((res) => res.json().catch(() => ({ error: { code: "error", message: "That check didn't answer properly." } })))
      .catch(() => ({ error: { code: "network", message: "Couldn't reach fitcheck. Check your connection and try again." } }));
  const [site, dns, registrar] = await Promise.all([get("site"), get("dns"), get("registrar")]);
  if (id !== runSeq) return;
  btn.disabled = false;

  const fatal = [site, dns, registrar].map((x) => x.error).find((e) => e && FATAL.includes(e.code));
  const allFailed = [site, dns, registrar].every((x) => x.error);
  if (fatal || allFailed) {
    status.className = "status err";
    status.textContent = (fatal || site.error).message;
    $("#report-frame").hidden = true;
    return;
  }
  status.textContent = "";
  state.host = site.host || dns.host || registrar.host;
  state.site = site.error ? null : site;
  state.dns = dns.error ? null : dns;
  state.registrar = registrar.error ? null : registrar;
  state.failed = {};
  for (const [part, x] of [["site", site], ["dns", dns], ["registrar", registrar]]) if (x.error) state.failed[part] = x.error.message;
  state.answers = {};
  state.repo = null; // a new domain starts a new report; the repo can be added again below
  renderReport({ fresh: true });
  showReport();
}

const MODES = {
  site: { placeholder: "yourapp.com", label: "Your app's domain", inputmode: "url", fine: "We only look at what any browser can see. Your domain isn't kept." },
  repo: { placeholder: "github.com/owner/repo", label: "Your GitHub repo", inputmode: "url", fine: "Reads your package.json and config files for a closer look. Public repos only." },
};
let mode = "site";

function setupDomainCheck() {
  document.querySelectorAll('input[name="mode"]').forEach((r) =>
    r.addEventListener("change", () => {
      mode = r.value;
      const m = MODES[mode];
      const input = $("#domain");
      input.placeholder = m.placeholder;
      $("#domain-label").textContent = m.label;
      $("#fine").textContent = m.fine;
      $("#status").textContent = "";
    })
  );
  $("#check-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (mode === "site") return runCheck($("#domain").value);
    const status = $("#status");
    const btn = $("#run-btn");
    const id = ++runSeq;
    status.className = "status";
    status.textContent = "Reading the repo…";
    btn.disabled = true;
    try {
      const m = await scanRepo($("#domain").value, { fresh: true });
      if (id !== runSeq) return;
      status.textContent = m.kind === "err" ? m.text : "";
      status.className = "status " + (m.kind === "err" ? "err" : "");
      showReport();
    } catch (err) {
      if (id !== runSeq) return;
      status.className = "status err";
      status.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
}

// One repo scan for every place that asks for one. Returns a message to show, or throws one.
async function scanRepo(repo, { fresh = false } = {}) {
  repo = repo.trim();
  if (!repo) throw new Error("Paste a GitHub repo address, like github.com/owner/repo.");
  let res, data;
  try {
    res = await fetch(`/api/scan?repo=${encodeURIComponent(repo)}`);
    data = await res.json().catch(() => null);
  } catch {
    throw new Error("Couldn't reach fitcheck. Check your connection and try again.");
  }
  if (!res.ok || !data || data.error) throw new Error((data && data.error && data.error.message) || "Couldn't read that repo. Try again in a minute.");
  if (fresh) Object.assign(state, { host: null, site: null, dns: null, registrar: null, failed: {}, answers: {} });
  state.repo = data;
  renderReport({ fresh: true });
  const name = `${data.repo.owner}/${data.repo.repo}`;
  return data.unknown
    ? { text: `Read ${name}, but couldn't tell what it's built with. The report asks you.`, kind: "err" }
    : { text: `Read ${name}. The report now includes what we found in it.`, kind: "ok" };
}

function setupScan() {
  const form = $("#scan");
  const input = $("#repo-input");
  const btn = $("#scan-btn");
  const status = $("#scan-status");
  const say = (text, kind = "") => { status.className = "scan-status " + kind; status.textContent = text; };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    btn.disabled = true;
    say("Reading the repo…");
    try {
      const m = await scanRepo(input.value);
      say(m.text, m.kind);
      showReport();
    } catch (err) {
      say(err.message, "err");
    } finally {
      btn.disabled = false;
    }
  });
}

// ---------- start ----------

setupTheme();
setupCopyButtons();
rules = await (await fetch("/rules.json")).json();
setupDomainCheck();
setupScan();
wide.addEventListener("change", () => { if (!$("#report-frame").hidden) renderReport(); });
