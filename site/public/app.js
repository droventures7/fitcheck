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
// A row with no logo gets its first letter instead, so the text in a list always starts at the same place.
const logoTile = (id, text) => logoImg(id) || `<span class="logo mono" aria-hidden="true">${escapeHtml(((text || "").match(/[a-z0-9]/i) || ["?"])[0].toUpperCase())}</span>`;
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
  const paintButton = () => (btn.innerHTML = cur == null ? `<span class="dd-val dd-empty">Choose one</span>${CHEV}` : `<span class="dd-val">${logoImg(logoId(items[indexOf(cur)].textContent))}${escapeHtml(items[indexOf(cur)].textContent)}</span>${CHEV}`);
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
      <a href="#sec-score">Scorecard</a><a href="#sec-found">What we found</a>${$("#sec-ask") ? `<a href="#sec-ask">Questions</a>` : ""}${hasMap ? `<a href="#sec-map">Cloudflare mapping</a>` : ""}${hasPlan ? `<a href="#sec-plan">Your plan</a>` : ""}
    </nav>
    <section id="sec-score" class="sec" aria-label="Scorecard">
    ${scoreTiles(r, ans, est, "answer")}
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
  latest = { r, sel, ans, est };
  paintQuestions();
  if ($("#live .quick")) $("#live").innerHTML = quickHtml(); // answers given further down update the card in the hero too
}

let estOpen = false;

function scoreTiles(r, ans, est, id) {
  return `<div class="score">
      <div class="tile tile-answer"><span class="tile-k">Answer</span><div class="answer-row">${ring(r)}<div><span class="tile-v answer-word ${ans.tone}"${id ? ` id="${id}" tabindex="-1"` : ""}>${escapeHtml(ans.word)}</span>${tally(r)}</div></div></div>
      <div class="tile"><span class="tile-k">Time</span><span class="tile-v">${escapeHtml(est.time)}</span>${timeMeter(est)}<span class="tile-sub">of hands-on work${est.dnsWait ? ", plus waiting for DNS to switch over" : ""}</span></div>
      <div class="tile"><span class="tile-k">Difficulty</span><span class="tile-v">${escapeHtml(est.difficulty)}</span>${diffMeter(est)}</div>
    </div>`;
}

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
      <span class="fact-v">${logoTile(logoId(value), label ? value : "?")}<span>${escapeHtml(value)}</span></span>
      ${how ? `<button type="button" class="how" aria-expanded="false" aria-controls="${id}">how we know</button>` : ""}</div>
    ${how ? `<div class="how-body" id="${id}" hidden>${(evidence || []).map((e) => `<div class="ev">${escapeHtml(e)}</div>`).join("")}${note ? `<p>${rich(note)}</p>` : ""}</div>` : ""}
  </li>`;
}
const FACT_NAMES = { host: "hosting", framework: "built with", database: "database", auth: "sign-in", storage: "file storage", jobs: "background jobs", dns: "DNS", registrar: "domain registered at", email: "email" };

function factData(r, sel) {
  const out = [];
  const rowLabel = (dim) => (r.rows.find((x) => x.dimension === dim) || {}).label;
  const failed = (part) => state.failed[part];
  if (state.host) {
    for (const dim of ["host", "framework"]) {
      const k = known(dim);
      if (failed("site")) out.push([dim, null, "Couldn't check", [], failed("site")]);
      else if (k) {
        const lbl = rowLabel(dim) || (r.alreadyOnCloudflare ? "ok" : null);
        out.push([dim, lbl, k.value, k.evidence, k.note]);
      } else {
        const f = state.site && state.site[SITE_KEY[dim]];
        const v = dim === "host" && f && f.proxied ? "Behind Cloudflare, but we can't see where the code runs" : "Couldn't tell from outside";
        out.push([dim, null, v, f ? f.evidence : [], f && f.proxied ? null : null]);
      }
    }
  } else {
    for (const dim of ["host", "framework"]) {
      const k = known(dim);
      if (k) out.push([dim, rowLabel(dim), k.value, k.evidence, k.note]);
    }
  }
  for (const dim of ["database", "auth", "storage", "jobs"]) {
    const k = known(dim);
    if (k && k.maps_to !== "none") {
      const how = k.status === "seen" ? [...k.evidence, "seen in the page, so it's probably there"] : k.evidence;
      out.push([dim, rowLabel(dim), k.value, how, k.note]);
    }
  }
  if (state.host) {
    const d = state.dns;
    if (failed("dns")) out.push(["dns", null, "Couldn't check", [], failed("dns")]);
    else if (d) {
      if (d.dns.status === "found") out.push(["dns", "ok", d.dns.cloudflare ? "Already on Cloudflare" : d.dns.value, d.dns.evidence, d.dns.note]);
      else out.push(["dns", null, "Couldn't tell", d.dns.evidence, d.dns.note]);
    }
    const g = state.registrar && state.registrar.registrar;
    if (failed("registrar")) out.push(["registrar", null, "Couldn't check", [], failed("registrar")]);
    else if (g) out.push(["registrar", g.status === "found" ? (g.maps_to === "cloudflare" ? "ok" : "keep") : null, g.status === "found" ? g.value : "Couldn't tell", g.evidence, g.note]);
    if (d && !failed("dns")) {
      if (d.email.none) out.push(["email", null, "No email on this domain", d.email.evidence]);
      else if (d.email.status === "found") out.push(["email", "keep", d.email.value, d.email.evidence, d.email.note]);
      else out.push(["email", null, "Couldn't tell", d.email.evidence, d.email.note]);
    }
  }
  return out;
}

function facts(r, sel) {
  const out = factData(r, sel).map((f) => fact(...f));
  const notes = [...((state.site && state.site.notes) || []), ...((state.repo && state.repo.notes) || [])];
  if (notes.length) out.push(`<li class="fact fact-note">${notes.map((n) => `<p>${rich(n)}</p>`).join("")}</li>`);
  return out;
}

function renderQuestions() {
  // A site builder's answer doesn't depend on databases or sign-in, so those questions are skipped for it.
  const builder = (known("framework") || {}).maps_to === "platform";
  const asked = QUESTIONS.filter(({ dim }) => !known(dim) && !(builder && dim !== "host"));
  const box = $("#r-q");
  box.innerHTML = "";
  if (!asked.length) return;
  const offerRepo = state.host && !state.repo && !builder;
  box.innerHTML = `<section id="sec-ask" class="sec ask land-mountain-valley" aria-labelledby="h-ask"><div class="ask-win">
    <div class="ask-head"><h2 id="h-ask">What we need from you</h2><span class="ask-n" aria-live="polite"></span></div>
    <p class="ask-sub">We couldn't work ${asked.length === 1 ? "this" : "these"} out on our own. Each answer updates your scorecard.</p>
    <ol class="qs"></ol>
    <p class="ask-now"><span></span> <b></b><span class="ask-more"></span> <a href="#sec-score">See the scorecard</a></p>
    ${offerRepo ? `<div class="repo-add"><label for="repo-inline">Is your code on GitHub? Add the repo and we'll look for the answers there.</label>
      <form id="repo-inline-form" autocomplete="off" novalidate><input id="repo-inline" type="text" inputmode="url" spellcheck="false" autocapitalize="off" placeholder="github.com/owner/repo"><button type="submit" class="btn">Add repo</button></form>
      <p class="msg" id="repo-inline-msg" role="status" aria-live="polite"></p></div>` : ""}
  </div></section>`;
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
  const list = box.querySelector(".qs");
  asked.forEach(({ dim, q, more }, i) => {
    const labelId = `q-${dim}`;
    const row = document.createElement("li");
    row.className = "q";
    row.dataset.dim = dim;
    const hint = dim === "host" && state.site && state.site.hosting && state.site.hosting.proxied
      ? `<span class="q-hint">Cloudflare sits in front of your site, so we can't see past it.</span>` : "";
    row.innerHTML = `<span class="mark" aria-hidden="true">${i + 1}</span><span class="q-text"><span><span id="${labelId}">${escapeHtml(q)}</span>${more ? ` <span class="q-opt">Optional</span>` : ""}</span>${hint}</span>`;
    const options = [...rules.dimensions.find((d) => d.id === dim).options.map((o) => ({ id: o.id, label: o.label })), { id: "unsure", label: "Not sure" }];
    row.append(dropdown({ labelId, options, value: state.answers[dim] ?? null, onChange: (v) => { state.answers[dim] = v; renderReport(); } }));
    list.append(row);
  });
}

// Tick off answered questions and show what the answers did to the result.
function paintQuestions() {
  const rows = [...document.querySelectorAll("#sec-ask .q")];
  if (!rows.length) return;
  let done = 0;
  rows.forEach((row, i) => {
    const on = !!state.answers[row.dataset.dim];
    if (on) done++;
    row.classList.toggle("done", on);
    row.querySelector(".mark").innerHTML = on ? TICK : String(i + 1);
  });
  $("#sec-ask .ask-n").innerHTML = done === rows.length ? "All done" : `${done} of ${rows.length}<span class="long"> answered</span>`;
  $("#sec-ask .ask-n").classList.toggle("all", done === rows.length);
  const { ans, est } = latest;
  const now = $("#sec-ask .ask-now b");
  now.className = ans.tone;
  now.textContent = ans.word;
  $("#sec-ask .ask-now span").textContent = done ? "Your scorecard now says" : "So far your scorecard says";
  $("#sec-ask .ask-more").textContent = `, ${est.time.charAt(0).toLowerCase() + est.time.slice(1)}, ${est.difficulty.toLowerCase()}`;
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
        <label class="n-check"><input type="checkbox" id="done-${i}" aria-label="Done: ${escapeHtml(plain(s.title))}"><span aria-hidden="true">${stepTile(plain(s.title))}</span></label>
        <button type="button" class="step-btn" aria-expanded="false" aria-controls="step-${i}"><span class="t"><span class="t-name">${rich(s.title)}</span>${time ? `<span class="st">${escapeHtml(time)}</span>` : ""}</span>${CHEV}</button>
      </div>
      <div class="step-body" id="step-${i}" hidden>
        ${s.detail ? `<p>${gloss(rich(s.detail))}</p>` : ""}
        ${s.cmd ? `<div class="cmd"><pre><code>${escapeHtml(s.cmd)}</code></pre><button type="button" class="pill copy-cmd" data-cmd="${escapeHtml(s.cmd)}" aria-label="Copy the command">${COPY}Copy</button></div>` : ""}
        ${s.docs && s.docs.length ? `<div class="docs">${docLinks(s.docs)}</div>` : ""}
      </div>
    </li>`;
  };
  const regHint = !sel.registrar && state.host && !r.alreadyOnCloudflare && steps.length
    ? `<p class="muted small">We couldn't tell where your domain is registered, so the plan doesn't include the domain steps yet.</p>` : "";
  // Group the steps into stages, shown as a short timeline.
  const STAGES = [["ready", "Get ready", "Prepare"], ["code", "Change the code", "Code"], ["test", "Test it online", "Test"], ["live", "Switch your domain", "Domain"]];
  const groups = STAGES.map(([id, name, short]) => ({ id, name, short, items: steps.map((s, i) => [s, i]).filter(([s]) => (s.stage || "code") === id) })).filter((g) => g.items.length);
  const plan = steps.length
    ? `<section id="sec-plan" class="sec" aria-labelledby="h-plan"><div class="plan-head"><h2 class="r-h" id="h-plan">Your plan</h2><span class="prog-t" aria-live="polite"></span></div>
       <nav class="track" aria-label="Plan stages" style="--cols:${groups.map((g) => `minmax(max-content, ${g.items.length}fr)`).join(" ")}">${groups.map((g) => `<a href="#stage-${g.id}" data-stage="${g.id}"><span class="pips" aria-hidden="true">${g.items.map(([, i]) => `<i data-pip="${i}"></i>`).join("")}</span><span class="track-n"><span class="long">${escapeHtml(g.name)}</span><span class="short">${escapeHtml(g.short)}</span></span><span class="track-c"></span></a>`).join("")}</nav>
       <p class="muted small plan-tip">Press a step's icon to mark it done.</p>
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
  // One mark per step. The first stage with something left to do is the current one.
  const prog = () => {
    const all = box.querySelectorAll(".step input");
    if (!all.length) return;
    all.forEach((cb) => box.querySelector(`[data-pip="${cb.id.slice(5)}"]`).classList.toggle("on", cb.checked));
    box.querySelector(".prog-t").textContent = `${box.querySelectorAll(".step input:checked").length} of ${all.length} done`;
    let current = false;
    box.querySelectorAll(".track a").forEach((a) => {
      const total = a.querySelectorAll("i").length;
      const done = a.querySelectorAll("i.on").length;
      a.querySelector(".track-c").textContent = done === total ? "Done" : done ? `${done} of ${total}` : `${total} ${total === 1 ? "step" : "steps"}`;
      a.classList.toggle("done", done === total);
      a.classList.toggle("now", !current && done < total);
      if (done < total) current = true;
    });
  };
  prog();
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
        <div class="flow-from"><span class="k">${escapeHtml(row.dimensionLabel)}</span><span class="v">${logoTile(rowLogo(row, sel), from)}<span>${rich(from)}</span></span></div>
        <div class="flow-link" aria-hidden="true"><svg viewBox="0 0 24 12"><path d="M1 6h19M15 1.5 20.5 6 15 10.5"/></svg></div>
        <div class="flow-to"><span class="k">${row.label === "keep" ? "Stays where it is" : "On Cloudflare"}</span><span class="v">${logoTile(targetLogo(row, sel), from)}<span>${gloss(rich(row.target))}</span></span></div>
        <span class="sr-only">${LABEL_TEXT[row.label] || ""}.</span>
        <div class="flow-foot">${row.effort && SIZE[row.effort] && row.label === "warn" ? `<span class="effort">${cap(SIZE[row.effort])} job</span>` : `<span class="flow-ok">${row.label === "ok" ? "Moves as is" : row.label === "keep" ? "No move needed" : ""}</span>`}${has ? `<button type="button" class="linkbtn flow-more" aria-expanded="false" aria-controls="flow-${i}">How</button>` : ""}</div>
        ${has ? `<div class="flow-body" id="flow-${i}" hidden><p>${gloss(rich(row.notes))}</p>${row.docs.length ? `<div class="docs">${docLinks(row.docs)}</div>` : ""}</div>` : ""}
      </li>`;
    })
    .join("")}</ol>`;
}

// The tile on each plan step: a company's logo when the step names one, otherwise an icon for the kind of work.
const STEP_LOGOS = [["clerk", /\bClerk\b/], ["supabase", /Supabase/], ["godaddy", /GoDaddy/], ["namecheap", /Namecheap/], ["squarespace", /Squarespace/], ["netlify", /^Netlify/], ["vercel", /Vercel/], ["nodejs", /Express/], ["cloudflare", /Cloudflare/]];
const STEP_ICONS = [
  [/keep your current host/i, '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>'],
  [/watch it|wait for|ttl|scheduled|timers/i, '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>'],
  [/secret|password|DNSSEC/i, '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l3 3"/>'],
  [/email/i, '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/>'],
  [/on your computer/i, '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'],
  [/put it online/i, '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>'],
  [/try everything|compatibility/i, '<path d="m4 6 1.5 1.5L8 5M4 13l1.5 1.5L8 12M12 6.5h8M12 13.5h8M12 19.5h8"/>'],
  [/config|preset/i, '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>'],
  [/database|hyperdrive|sqlite/i, '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'],
  [/files|bucket/i, '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'],
  [/domain|dns|workers\.dev/i, '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5.5 5 12.5 0 18M12 3c-5 5.5-5 12.5 0 18"/>'],
  [/^add |modules/i, '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>'],
  [/./, '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>'],
];
function stepTile(title) {
  const logo = STEP_LOGOS.find(([, re]) => re.test(title));
  if (logo) return `<img src="/img/logos/${logo[0]}.svg" alt="">`;
  return `<svg viewBox="0 0 24 24">${STEP_ICONS.find(([re]) => re.test(title))[1]}</svg>`;
}

let tIndex = [];
function mapHtml(r, sel) {
  const targets = [];
  tIndex = r.rows.map((row) => {
    const logo = targetLogo(row, sel);
    let i = targets.findIndex((t) => t.target === row.target && t.logo === logo);
    if (i < 0) { targets.push({ target: row.target, label: row.label, logo, from: row.choice === "found in package.json" ? row.part : row.choice }); i = targets.length - 1; }
    return i;
  });
  // One target per part: put each pair on the same row, so the lines between them are level.
  const paired = targets.length === r.rows.length;
  return `<div class="map${paired ? " paired" : ""}" style="--rows:${r.rows.length}">
      <svg class="wires" aria-hidden="true"></svg>
      <ul class="map-col left" aria-label="Your app">${r.rows
        .map((row) => `<li class="node"><div class="k">${dot(row.label)}${escapeHtml(row.dimensionLabel)}</div><div class="val">${logoTile(rowLogo(row, sel), row.choice === "found in package.json" ? row.part : row.choice)}<span>${rich(row.choice === "found in package.json" ? row.part : row.choice)}</span></div>${row.effort && SIZE[row.effort] ? `<div class="eff">${SIZE[row.effort]} job</div>` : ""}</li>`)
        .join("")}</ul>
      <ul class="map-col right" aria-label="After the move">${targets
        .map((t) => `<li class="node"><div class="k">${t.label === "keep" ? "stays where it is" : "on Cloudflare"}<span class="sr-only">. ${LABEL_TEXT[t.label]}.</span></div><div class="val">${logoTile(t.logo, t.from)}<span>${gloss(rich(t.target))}</span></div></li>`)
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

// ---------- the live check in the hero ----------

let latest = null;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

// Open the panel with every step waiting.
function liveStart(name, steps) {
  const live = $("#live");
  $(".hero").classList.add("busy");
  $("#report-frame").hidden = true;
  live.hidden = false;
  live.style.height = "";
  live.innerHTML = `<div class="scan"><div class="live-head"><h2>Checking ${escapeHtml(name)}</h2><span class="scan-n">0 of ${steps.length}</span></div>
    <ol class="scan-list">${steps.map((t, i) => `<li><span class="mark" aria-hidden="true">${i + 1}</span><span class="scan-t">${escapeHtml(t)}</span><span class="scan-v"></span></li>`).join("")}</ol></div>`;
  $("#live-say").textContent = `Checking ${name}.`;
  keepInView(live);
}

// Run one step: light it up, wait for its real result, then show it. The short minimum keeps the list readable.
async function liveStep(id, i, work) {
  const li = document.querySelectorAll("#live .scan-list li")[i];
  li.classList.add("on");
  $(".mark", li).innerHTML = '<i class="px"></i>';
  const [out] = await Promise.all([work(), sleep(reducedMotion() ? 0 : 380)]);
  if (id !== runSeq) return false;
  li.classList.remove("on");
  li.classList.add(out.miss ? "miss" : "done");
  $(".mark", li).innerHTML = out.miss ? "–" : TICK;
  $(".scan-v", li).innerHTML = `${logoImg(logoId(out.text))}<span>${escapeHtml(out.text)}</span>`;
  const n = document.querySelectorAll("#live .scan-list li").length;
  $("#live .scan-n").textContent = `${i + 1} of ${n}`;
  return true;
}

function liveStop() {
  $("#live").hidden = true;
  $("#live").innerHTML = "";
  $("#live-say").textContent = "";
  $(".hero").classList.remove("busy");
}

// Swap the finished list for the quick scorecard, letting the panel grow or shrink to fit.
async function liveFinish(id) {
  const live = $("#live");
  const still = reducedMotion();
  if (!still) {
    await sleep(350);
    if (id !== runSeq) return;
    $(".scan", live).classList.add("out");
    await sleep(220);
    if (id !== runSeq) return;
  }
  const from = live.offsetHeight;
  live.innerHTML = quickHtml();
  if (!still) {
    const to = live.offsetHeight;
    live.style.height = `${from}px`;
    $(".quick", live).classList.add("in");
    live.offsetHeight; // start the height change from the old size
    live.style.height = `${to}px`;
    await sleep(380);
    if (id !== runSeq) return;
    live.style.height = "";
  }
  const { ans, est } = latest;
  $("#live-say").textContent = `${ans.word}. ${ans.sentence} Time: ${est.time}. Difficulty: ${est.difficulty}.`;
  keepInView(live);
}

// Scroll just enough to show the panel, but never push the input off the top.
function keepInView(el) {
  const over = el.getBoundingClientRect().bottom + 16 - innerHeight;
  if (over <= 0) return;
  const room = $("#check-form").getBoundingClientRect().top - 12;
  if (room > 0) scrollBy({ top: Math.min(over, room), behavior: reducedMotion() ? "auto" : "smooth" });
}

function quickHtml() {
  const { r, sel, ans, est } = latest;
  const name = state.host || (state.repo ? `${state.repo.repo.owner}/${state.repo.repo.repo}` : "your app");
  const rows = factData(r, sel).filter(([, label]) => label);
  const open = unanswered().length;
  const pill = ([key, label, value]) => (key === "dns" && /already on cloudflare/i.test(value) ? "Already there" : label === "keep" ? "Stays" : LABEL_TEXT[label]);
  return `<div class="quick">
    <div class="live-head"><h2>Quick scorecard for ${escapeHtml(name)}</h2></div>
    ${scoreTiles(r, ans, est)}
    <p class="quick-say">${escapeHtml(ans.sentence)}</p>
    ${rows.length ? `<ul class="quick-list">${rows.map((f) => `<li>${logoTile(logoId(f[2]), f[2])}<span class="quick-v"><b>${escapeHtml(f[2])}</b><small>${escapeHtml(f[0] === "dns" ? "DNS" : f[0] === "registrar" ? "Domain" : cap(FACT_NAMES[f[0]] || f[0]))}</small></span><span class="tag ${f[1]}">${pill(f)}</span></li>`).join("")}</ul>` : ""}
    <div class="quick-foot"><p>${open ? `${open === 1 ? "One question" : `${open} questions`} in the full report could change this.` : "The full report has every step of the plan."}</p>
      <button type="button" class="btn primary" id="see-full">See the full report${CHEV}</button></div>
  </div>`;
}

function showReport() {
  $("#report-frame").hidden = false;
  const a = $("#answer");
  $("#report-frame .window").scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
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
  status.textContent = "";
  btn.disabled = true;
  const get = (part) =>
    fetch(`/api/check?part=${part}&domain=${encodeURIComponent(domain)}`)
      .then((res) => res.json().catch(() => ({ error: { code: "error", message: "That check didn't answer properly." } })))
      .catch(() => ({ error: { code: "network", message: "Couldn't reach fitcheck. Check your connection and try again." } }));
  const jobs = { site: get("site"), dns: get("dns"), registrar: get("registrar") };
  const all = Promise.all([jobs.site, jobs.dns, jobs.registrar]);
  const isFatal = (x) => x.error && FATAL.includes(x.error.code);

  // Each row shows one real result as soon as its check is back. A fatal error ends the list early.
  let stopped = false;
  const read = (part, pick) => async () => {
    const x = await jobs[part];
    if (isFatal(x)) stopped = true;
    return x.error ? { text: "Couldn't check", miss: true } : pick(x);
  };
  const value = (f) => (f && (f.status === "found" || f.status === "seen") ? { text: f.value } : { text: "Couldn't tell", miss: true });
  const steps = [
    ["Read the DNS records", read("dns", (x) => value(x.dns))],
    ["Find where it's hosted", read("site", (x) => (x.hosting && x.hosting.status !== "found" && x.hosting.proxied ? { text: "Behind Cloudflare" } : value(x.hosting)))],
    ["See what it's built with", read("site", (x) => value(x.framework))],
    ["Check the email setup", read("dns", (x) => (x.email && x.email.none ? { text: "No email" } : value(x.email)))],
    ["Look up the domain", read("registrar", (x) => value(x.registrar))],
  ];
  liveStart(shown, [...steps.map((x) => x[0]), "Score the move"]);
  for (let i = 0; i < steps.length && !stopped; i++) if (!(await liveStep(id, i, steps[i][1]))) return;
  const [site, dns, registrar] = await all;
  if (id !== runSeq) return;

  const fatal = [site, dns, registrar].map((x) => x.error).find((e) => e && FATAL.includes(e.code));
  const allFailed = [site, dns, registrar].every((x) => x.error);
  if (fatal || allFailed) {
    btn.disabled = false;
    liveStop();
    status.className = "status err";
    status.textContent = (fatal || site.error).message;
    return;
  }
  state.host = site.host || dns.host || registrar.host;
  state.site = site.error ? null : site;
  state.dns = dns.error ? null : dns;
  state.registrar = registrar.error ? null : registrar;
  state.failed = {};
  for (const [part, x] of [["site", site], ["dns", dns], ["registrar", registrar]]) if (x.error) state.failed[part] = x.error.message;
  state.answers = {};
  state.repo = null; // a new domain starts a new report; the repo can be added again below
  await scoreAndShow(id, steps.length);
  if (id === runSeq) btn.disabled = false;
}

// Last row: run the rules, then show the quick card. The full report is ready underneath.
async function scoreAndShow(id, i) {
  const ok = await liveStep(id, i, async () => {
    renderReport({ fresh: true });
    const n = latest.r.rows.length;
    return n ? { text: `${n} ${n === 1 ? "part" : "parts"} scored` } : { text: "Needs your answers", miss: true };
  });
  if (!ok) return;
  $("#report-frame").hidden = false;
  if (wide.matches) renderReport(); // the diagram's lines need a visible page to measure
  await liveFinish(id);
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
    $("#domain").blur(); // puts the phone keyboard away so the check is visible
    if (mode === "site") return runCheck($("#domain").value);
    return runRepo($("#domain").value);
  });
  $("#live").addEventListener("click", (e) => { if (e.target.closest("#see-full")) showReport(); });
}

async function runRepo(input) {
  const status = $("#status");
  const btn = $("#run-btn");
  status.className = "status";
  status.textContent = "";
  const repo = input.trim();
  if (!repo) {
    status.className = "status err";
    status.textContent = "Paste a GitHub repo address, like github.com/owner/repo.";
    return;
  }
  const id = ++runSeq;
  btn.disabled = true;
  try {
    const job = fetchRepo(repo);
    job.catch(() => {}); // handled by the first step below
    const pick = (dim) => async () => {
      const v = (await job).selection[dim];
      return v && v !== "none" ? { text: optionLabel(dim, v).replace(/\s*\([^)]*\)/g, "") } : { text: "Nothing found", miss: true };
    };
    const steps = [
      ["Open the repo", async () => ({ text: (await job).repo.branch ? `${(await job).repo.branch} branch` : "Opened" })],
      ["See what it's built with", pick("framework")],
      ["Find where it's hosted", pick("host")],
      ["Look for a database", pick("database")],
      ["Check how people sign in", pick("auth")],
    ];
    liveStart(repo.replace(/^https?:\/\//i, "").replace(/^(www\.)?github\.com\//i, ""), [...steps.map((x) => x[0]), "Score the move"]);
    for (let i = 0; i < steps.length; i++) if (!(await liveStep(id, i, steps[i][1]))) return;
    useRepo(await job, { fresh: true, render: false });
    await scoreAndShow(id, steps.length);
  } catch (err) {
    if (id !== runSeq) return;
    liveStop();
    status.className = "status err";
    status.textContent = err.message;
  } finally {
    if (id === runSeq) btn.disabled = false;
  }
}

// One repo scan for every place that asks for one. Returns a message to show, or throws one.
async function scanRepo(repo) {
  return useRepo(await fetchRepo(repo));
}

async function fetchRepo(repo) {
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
  return data;
}

function useRepo(data, { fresh = false, render = true } = {}) {
  if (fresh) Object.assign(state, { host: null, site: null, dns: null, registrar: null, failed: {}, answers: {} });
  state.repo = data;
  if (render) renderReport({ fresh: true });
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
