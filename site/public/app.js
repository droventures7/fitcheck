// runfitcheck.dev
// 1. Domain check (hero): calls /api/check in three parts, shows a card as each part returns, then builds the report.
// 2. Go deeper: repo scan (/api/scan) and the full stack picker.
// Every report is rendered by the same rules engine (engine.js + rules.json). No AI.
import { evaluate, toMarkdown } from "/engine.js";

const $ = (sel, el = document) => el.querySelector(sel);
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rich = (s) => escapeHtml(s).replace(/`([^`]+)`/g, "<code>$1</code>"); // escape, then `code` spans
const docLinks = (docs) => docs.map((d) => `<a href="${escapeHtml(d.url)}" target="_blank" rel="noopener">${escapeHtml(d.title)} ↗</a>`).join("");
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmtTime = (ms) => (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);

let rules;

const ICONS = {
  hosting: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  framework: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
  dns: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  registrar: '<path d="M3 12V5a2 2 0 0 1 2-2h7l9 9-9 9-9-9Z"/><circle cx="8" cy="8" r="1.5"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  database: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  auth: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>',
  storage: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  jobs: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k] || ""}</svg>`;
const CHEV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

// ---------- small UI helpers ----------

let toastTimer;
function toast(html, kind = "") {
  const t = $("#toast");
  t.className = "toast" + (kind ? " " + kind : "");
  t.innerHTML = html;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4200);
}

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
      const text = document.getElementById(btn.dataset.copy).innerText.replace(/^> /gm, "").trim();
      navigator.clipboard.writeText(text).then(() => {
        btn.textContent = "Copied";
        setTimeout(() => (btn.textContent = "Copy"), 1600);
      });
    })
  );
}

// Short hover/focus definitions for Cloudflare terms (rules.json → glossary). Skips text inside <code>.
function gloss(html) {
  const g = rules.glossary || {};
  const terms = Object.keys(g).sort((a, b) => b.length - a.length);
  const used = new Set();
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
        if (used.has(t)) continue;
        const re = new RegExp(`(^|[^\\w-])(${t.replace(/ /g, "\\s")})(?![\\w-])`);
        if (!re.test(seg)) continue;
        used.add(t);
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

// ---------- the report (used by the domain check, the repo scan and the picker) ----------

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Label icon: a colored dot plus hidden text, so screen readers hear the label.
const LABEL_TEXT = { ok: "Moves cleanly", warn: "Needs changes", keep: "Keep where it is" };
function dot(label) {
  return `<span class="dot ${label}" aria-hidden="true"></span><span class="sr-only">${LABEL_TEXT[label]}</span>`;
}

function verdictSentence(r) {
  const s = r.summary ? r.summary.charAt(0).toLowerCase() + r.summary.slice(1) : "";
  if (r.verdict.id === "unknown") return `${r.verdict.name}: ${r.verdict.when}`;
  return s ? `${r.verdict.name}: ${s}` : `${r.verdict.name}.`;
}

/**
 * Renders a report into `container`.
 * cfg = { sel, opts, meta: { title, source }, extraHtml, mdExtra(text) → text, prefix }
 */
function renderReport(container, cfg) {
  const r = evaluate(rules, cfg.sel, cfg.opts || {});
  const L = rules.labels;
  const id = cfg.prefix;
  const wide = matchMedia("(min-width: 761px)").matches;

  // Map view: parts on the left, Cloudflare targets on the right, one wire per row.
  const targets = [];
  const tIndex = r.rows.map((row) => {
    let i = targets.findIndex((t) => t.target === row.target);
    if (i < 0) { targets.push({ target: row.target, label: row.label }); i = targets.length - 1; }
    return i;
  });
  const mapHtml = r.rows.length
    ? `<div class="map" id="${id}-map">
        <svg class="wires" aria-hidden="true"></svg>
        <ul class="map-col left" aria-label="Your app">${r.rows
          .map((row) => `<li class="node"><div class="k">${dot(row.label)}${escapeHtml(row.dimensionLabel)}</div><div class="val">${escapeHtml(row.choice)}</div>${row.effort ? `<div class="eff">${escapeHtml(L[row.label].name.toLowerCase())} · ${escapeHtml(row.effort)}</div>` : ""}</li>`)
          .join("")}</ul>
        <ul class="map-col right" aria-label="On Cloudflare">${targets
          .map((t) => `<li class="node"><div class="k">${t.label === "keep" ? "stays where it is" : "on Cloudflare"}<span class="sr-only">: ${LABEL_TEXT[t.label]}</span></div><div class="val">${gloss(rich(t.target))}</div></li>`)
          .join("")}</ul>
      </div>
      <div class="legend" aria-hidden="true"><span><span class="dot ok"></span>${escapeHtml(L.ok.name)}</span><span><span class="dot warn"></span>${escapeHtml(L.warn.name)}</span><span><span class="dot keep"></span>${escapeHtml(L.keep.name)}</span></div>`
    : "";

  const rowsHtml = r.rows
    .map(
      (row) => `<tr>
        <td>${dot(row.label)}</td>
        <td><div class="part">${rich(row.part)}</div><div class="why">${escapeHtml(row.choice)}</div></td>
        <td><div class="tgt">${gloss(rich(row.target))}${row.effort ? `<span class="effort">${escapeHtml(row.effort)}</span>` : ""}</div></td>
        <td>${gloss(rich(row.notes))}${row.evidence ? `<div class="ev">found: ${row.evidence.map(escapeHtml).join(" · ")}</div>` : ""}<div class="docs">${docLinks(row.docs)}</div></td>
      </tr>`
    )
    .join("");

  const onCf = !!r.alreadyOnCloudflare;
  const blockers = r.blockers.length
    ? r.blockers
        .map(
          (b, i) => `<div class="blocker"><strong>${i + 1}. ${rich(b.title)}</strong> <span class="effort">${escapeHtml(b.effort)}</span>
            <p><b>What happens:</b> ${rich(b.what)}</p><p><b>Why:</b> ${rich(b.why)}</p><p><b>Fix:</b> ${gloss(rich(b.fix))}</p>
            <div class="docs">${docLinks(b.docs)}</div></div>`
        )
        .join("")
    : onCf ? "" : `<p class="note">Nothing here is a known blocker. Code-level issues (native modules, disk writes) only show up when you scan the repo or run the skill.</p>`;

  const notes = r.notes.map((n) => `<p class="note">${gloss(rich(n.note))} <span class="docs">${docLinks(n.docs)}</span></p>`).join("");

  let lastPhase = null;
  const steps = r.steps
    .map((s) => {
      const phase = s.phase === "domain" ? `Domain${r.registrar ? ": " + r.registrar : ""}` : null;
      const head = phase && phase !== lastPhase ? `<li class="phase">${escapeHtml(phase)}</li>` : "";
      lastPhase = phase;
      return `${head}<li>
        <input type="checkbox" aria-label="Done: ${escapeHtml(s.title)}">
        <div><span class="t">${s.n}. ${rich(s.title)}</span><span class="who ${s.who}">${s.who === "you" ? "you" : "claude"}</span>
        ${s.cmd ? `<pre>${escapeHtml(s.cmd)}</pre>` : ""}
        ${s.detail ? `<div>${gloss(rich(s.detail))}</div>` : ""}
        ${s.docs && s.docs.length ? `<div class="docs">${docLinks(s.docs)}</div>` : ""}</div>
      </li>`;
    })
    .join("");

  const view = cfg.view || (wide ? "map" : "list");
  container.innerHTML = `
    <div class="rep">
      ${cfg.extraHtml || ""}
      ${onCf ? `<p class="oncf-lead"><span class="dot ok" aria-hidden="true"></span>Your app already runs on Cloudflare, so there's nothing to migrate for hosting.${r.rows.length ? " Below is only what still lives somewhere else." : ""}</p>` : ""}
      <div class="rep-head">
        <div>
          <p class="verdict-line"><span class="v v-${r.verdict.id}">●</span> ${escapeHtml(verdictSentence(r))}</p>
          <div class="meta-pills">
            <span class="chip-s" title="${escapeHtml(r.effortText)}">effort: ${escapeHtml(r.effort)}</span>
            <span class="chip-s">${dot("ok")}${r.counts.ok}</span>
            <span class="chip-s">${dot("warn")}${r.counts.warn}</span>
            <span class="chip-s">${dot("keep")}${r.counts.keep}</span>
          </div>
        </div>
        <div class="rep-actions">
          <button type="button" class="pill" data-act="copy">Copy</button>
          <button type="button" class="btn primary" data-act="dl">Download FIT-CHECK.md</button>
        </div>
      </div>

      ${r.rows.length ? `<div class="view-toggle" role="group" aria-label="Report view">
        <button type="button" data-view="map" aria-pressed="${view === "map"}">Map</button>
        <button type="button" data-view="list" aria-pressed="${view === "list"}">List</button>
      </div>` : ""}
      <div class="map-view" ${view === "map" ? "" : "hidden"}>${mapHtml}</div>
      <div class="list-view" ${view === "list" ? "" : "hidden"}>
        <div class="tbl"><table>
          <thead><tr><th scope="col"><span class="sr-only">Label</span></th><th scope="col">Part of your app</th><th scope="col">${onCf ? "Where it goes" : "On Cloudflare"}</th><th scope="col">What to know</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table></div>
      </div>

      ${blockers ? `<h4>${onCf ? "What needs changes" : "What will break"}</h4>${blockers}` : ""}
      ${notes ? `<h4>Also check</h4>${notes}` : ""}
      ${cfg.extraBottom || ""}

      ${onCf ? "" : `
      <h4>Go-live checklist</h4>
      <ol class="checklist">${steps}</ol>
      ${!cfg.sel.registrar ? `<p class="note">${escapeHtml(cfg.registrarHint || "Pick your domain registrar to add its DNS steps.")}</p>` : ""}

      <h4>Rollback plan</h4>
      <ul class="rb">${r.rollback.map((x) => `<li>${rich(x)}</li>`).join("")}</ul>
      <div class="docs">${docLinks(r.rollbackDocs)}</div>

      `}
      <p class="rep-foot">Rules v${escapeHtml(r.rulesVersion)}, no AI. No pricing claims: see <a href="${escapeHtml(r.pricing.url)}" target="_blank" rel="noopener">${escapeHtml(r.pricing.title)}</a>. For a check of your actual code, <a href="#skill">run the skill in your repo</a>.</p>
    </div>`;

  container.querySelectorAll(".checklist input").forEach((cb) => cb.addEventListener("change", () => cb.closest("li").classList.toggle("done", cb.checked)));

  const md = () => {
    const text = toMarkdown(rules, r, cfg.meta || {});
    return cfg.mdExtra ? cfg.mdExtra(text) : text;
  };
  container.querySelector('[data-act="copy"]').addEventListener("click", async (e) => {
    await navigator.clipboard.writeText(md());
    e.target.textContent = "Copied";
    setTimeout(() => (e.target.textContent = "Copy"), 1600);
  });
  container.querySelector('[data-act="dl"]').addEventListener("click", () => download("FIT-CHECK.md", md()));

  // Map wires
  const map = container.querySelector(".map");
  if (map) {
    let drawn = false;
    const draw = (animate) => {
      if (!map.offsetParent) return; // hidden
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
      drawn = true;
    };
    const ro = new ResizeObserver(() => drawn && draw(false));
    ro.observe(map);
    if (view === "map") requestAnimationFrame(() => draw(true));
    container.querySelectorAll("[data-view]").forEach((b) =>
      b.addEventListener("click", () => {
        const v = b.dataset.view;
        container.querySelectorAll("[data-view]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        container.querySelector(".map-view").hidden = v !== "map";
        container.querySelector(".list-view").hidden = v !== "list";
        if (v === "map") requestAnimationFrame(() => draw(!drawn));
      })
    );
  }
  return r;
}

// ---------- 1. domain check ----------

const CATS = [
  { key: "hosting", label: "Hosting", dim: "host", part: "site" },
  { key: "framework", label: "Framework", dim: "framework", part: "site" },
  { key: "dns", label: "DNS provider", dim: null, part: "dns" },
  { key: "registrar", label: "Registrar", dim: "registrar", part: "registrar" },
  { key: "email", label: "Email", dim: null, part: "dns" },
  { key: "database", label: "Database", dim: "database", part: "site" },
  { key: "auth", label: "Auth", dim: "auth", part: "site" },
  { key: "storage", label: "File storage", dim: "storage", part: "site" },
  { key: "jobs", label: "Background jobs", dim: "jobs", part: "site" },
];
const PART_LABEL = { site: "homepage", dns: "DNS", registrar: "registrar" };
const DNS_CHOICES = [{ id: "cloudflare", label: "Cloudflare" }, { id: "other", label: "Somewhere else" }];

let run = null; // { id, host, started, findings, choice, confirmed, notes, parts }
let runSeq = 0;

function optionsFor(cat) {
  if (cat.key === "dns") return DNS_CHOICES;
  if (!cat.dim) return [];
  return rules.dimensions.find((d) => d.id === cat.dim).options.map((o) => ({ id: o.id, label: o.label }));
}

function choiceLabel(cat, id) {
  const o = optionsFor(cat).find((x) => x.id === id);
  return o ? o.label : id;
}

function renderStatus() {
  const msg = $("#check-msg");
  msg.className = "check-msg";
  msg.innerHTML =
    `Checking <b>${escapeHtml(run.host)}</b>` +
    Object.entries(run.parts)
      .map(([p, s]) => `<span class="st ${s.state}">${PART_LABEL[p]} ${s.state === "done" ? "✓ " + fmtTime(s.ms) : s.state === "fail" ? "✕" : "…"}</span>`)
      .join("");
}

function renderCard(cat) {
  const li = $(`#card-${cat.key}`);
  const f = run.findings[cat.key];
  if (!f) return;
  const chosen = run.choice[cat.key];
  const detected = f.maps_to || (cat.key === "dns" && f.status === "found" ? (f.cloudflare ? "cloudflare" : "other") : null);
  const changed = chosen !== undefined && chosen !== (detected || "");
  const opts = optionsFor(cat);

  let tag = "";
  if (changed) tag = "";
  else if (f.status === "seen") tag = `<span class="tag seen">seen in page · confirm</span>`;
  else if (f.status === "unknown") tag = `<span class="tag unknown">couldn't tell</span>`;

  let value;
  if (changed) value = chosen ? `<div class="card-value">${escapeHtml(choiceLabel(cat, chosen))}</div><div class="card-desc">You picked this${f.value ? ` (we saw ${escapeHtml(f.value)})` : ""}.</div>` : `<div class="card-value">Not sure</div>`;
  else if (f.status === "unknown") value = `<div class="card-desc">${escapeHtml(f.note || "Can't see this from outside. Pick one, or choose Not sure.")}</div>`;
  else value = `<div class="card-value">${escapeHtml(f.value)}</div>`;

  const ev = !changed && f.evidence && f.evidence.length ? `<div class="ev">${f.evidence.map(escapeHtml).join(" · ")}</div>` : "";
  const note = !changed && f.status !== "unknown" && f.note ? `<div class="card-note">${escapeHtml(f.note)}</div>` : "";

  const canConfirm = f.status !== "unknown" && !changed;
  const confirmed = run.confirmed.has(cat.key);
  const select = opts.length
    ? `<span class="select-pill"><select aria-label="${f.status === "unknown" && !changed ? "Pick" : "Change"} ${escapeHtml(cat.label.toLowerCase())}">
        <option value="__" selected hidden>${f.status === "unknown" && !changed ? "Pick one" : "Change"}</option>
        ${opts.map((o) => `<option value="${o.id}">${escapeHtml(o.label)}</option>`).join("")}
        ${cat.key !== "dns" ? `<option value="">Not sure</option>` : ""}
      </select>${CHEV}</span>`
    : "";

  li.className = "card" + (confirmed || changed ? " confirmed" : "");
  li.hidden = false;
  li.innerHTML = `
    <div class="card-ico">${icon(cat.key)}</div>
    <div class="card-main">
      <div class="card-title">${escapeHtml(cat.label)} ${tag}</div>
      ${value}${ev}${note}
    </div>
    <div class="card-actions">
      ${canConfirm ? `<button type="button" class="pill" aria-pressed="${confirmed}" data-confirm>${confirmed ? "Confirmed" : "Confirm"}</button>` : ""}
      ${select}
    </div>`;

  const btn = li.querySelector("[data-confirm]");
  if (btn) btn.addEventListener("click", () => {
    run.confirmed.has(cat.key) ? run.confirmed.delete(cat.key) : run.confirmed.add(cat.key);
    renderCard(cat);
    li.querySelector("[data-confirm]").focus();
    refreshBuildHint();
  });
  const sel = li.querySelector("select");
  if (sel) sel.addEventListener("change", () => {
    run.choice[cat.key] = sel.value;
    run.confirmed.add(cat.key);
    renderCard(cat);
    li.querySelector("select").focus();
    refreshBuildHint();
  });
}

function setFinding(key, f) {
  run.findings[key] = f;
  const cat = CATS.find((c) => c.key === key);
  const detected = f.maps_to || (key === "dns" && f.status === "found" ? (f.cloudflare ? "cloudflare" : "other") : "");
  run.choice[key] = detected || "";
  renderCard(cat);
}

function refreshBuildHint() {
  const pending = CATS.filter((c) => run.findings[c.key] && run.findings[c.key].status === "seen" && !run.confirmed.has(c.key));
  $("#build-hint").textContent = pending.length
    ? `${pending.map((c) => c.label).join(", ")} ${pending.length === 1 ? "was" : "were"} only seen in the page. Confirm or change ${pending.length === 1 ? "it" : "them"}, or build anyway.`
    : "";
}

function failPart(part, message) {
  for (const cat of CATS.filter((c) => c.part === part)) {
    setFinding(cat.key, { status: "unknown", evidence: [], note: message });
  }
}

async function runCheck(input) {
  const id = ++runSeq;
  run = { id, host: input, started: performance.now(), findings: {}, choice: {}, confirmed: new Set(), notes: [], parts: { site: { state: "wait" }, dns: { state: "wait" }, registrar: { state: "wait" } } };
  $("#cards").innerHTML = CATS.map((c) => `<li id="card-${c.key}" hidden></li>`).join("");
  $("#checks").hidden = false;
  $("#build-row").hidden = true;
  $("#report-out").innerHTML = "";
  $("#run-btn").disabled = true;
  renderStatus();

  let fatal = null;
  const call = async (part) => {
    const t0 = performance.now();
    let data;
    try {
      const res = await fetch(`/api/check?part=${part}&domain=${encodeURIComponent(input)}`);
      data = await res.json();
    } catch {
      data = { error: { code: "network", message: "Network error. Check your connection and try again." } };
    }
    if (id !== runSeq || fatal) return;
    const ms = performance.now() - t0;
    if (data.host) run.host = data.host;
    if (data.error) {
      if (["invalid", "not_found", "blocked", "slow_down"].includes(data.error.code)) {
        fatal = data.error;
        return;
      }
      run.parts[part] = { state: "fail", ms };
      failPart(part, data.error.message);
    } else {
      run.parts[part] = { state: "done", ms };
      if (part === "site") {
        ["hosting", "framework", "database", "auth", "storage", "jobs"].forEach((k) => setFinding(k, data[k]));
        run.notes.push(...(data.notes || []));
      } else if (part === "dns") {
        setFinding("dns", data.dns);
        setFinding("email", data.email);
      } else {
        setFinding("registrar", data.registrar);
      }
    }
    renderStatus();
  };

  await Promise.all(["site", "dns", "registrar"].map(call));
  $("#run-btn").disabled = false;
  if (id !== runSeq) return;

  if (fatal) {
    $("#checks").hidden = true;
    const msg = $("#check-msg");
    msg.className = "check-msg err";
    msg.textContent = fatal.message;
    toast(escapeHtml(fatal.code === "slow_down" ? "Slow down" : "Check stopped"), "err");
    return;
  }
  const total = performance.now() - run.started;
  const ok = Object.values(run.parts).filter((p) => p.state === "done").length;
  toast(`${ok} of 3 checks done <b>${fmtTime(total)}</b>`);
  $("#build-row").hidden = false;
  refreshBuildHint();
}

function buildDomainReport() {
  const t0 = performance.now();
  const sel = {};
  const evidence = {};
  for (const cat of CATS) {
    if (!cat.dim) continue;
    const v = run.choice[cat.key];
    if (!v) continue;
    sel[cat.dim] = v;
    const f = run.findings[cat.key];
    if (f && f.maps_to === v && f.evidence && f.evidence.length) evidence[cat.dim] = f.evidence;
  }
  if (!sel.framework && !sel.host) {
    $("#build-hint").textContent = "Pick at least your framework or hosting above, so there's something to map.";
    return;
  }
  const dns = run.findings.dns;
  const email = run.findings.email;
  const notes = [...run.notes];
  const h = run.findings.hosting;
  if (h && h.note && h.maps_to !== "site-builder" && run.choice.hosting === (h.maps_to || "")) notes.push(h.note); // builder note is already in its row
  const fw = run.findings.framework;
  if (fw && fw.note && run.choice.framework === fw.maps_to) notes.push(fw.note);
  const context = {
    dnsProvider: run.choice.dns === "cloudflare" ? "Cloudflare" : dns && dns.status === "found" && run.choice.dns === "other" ? dns.value : null,
    dnsCloudflare: run.choice.dns === "cloudflare",
    email: email && email.status === "found" && !email.none ? email.value : null,
    notes: [...new Set(notes)],
  };
  const r = renderReport($("#report-out"), {
    prefix: "dom",
    sel,
    opts: { evidence, context },
    meta: { title: run.host, source: `a domain check of ${run.host} (what any browser can see), confirmed by you` },
    registrarHint: "We couldn't tell your registrar. Pick it on the Registrar card to add its DNS steps.",
  });
  toast(`Report built <b>${fmtTime(performance.now() - t0)}</b>`);
  $("#report-out").scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  return r;
}

function setupDomainCheck() {
  const form = $("#check-form");
  const input = $("#domain");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) {
      const msg = $("#check-msg");
      msg.className = "check-msg err";
      msg.textContent = "Enter your app's domain, like yourapp.com.";
      input.focus();
      return;
    }
    runCheck(v);
  });
  $("#example-btn").addEventListener("click", () => {
    input.value = "nextjs.org";
    form.requestSubmit();
  });
  $("#build-btn").addEventListener("click", buildDomainReport);
}

// ---------- 2. go deeper: stack picker + repo scan ----------

const OPTIONAL_HINT = { framework: "pick one to start", registrar: "for DNS steps" };
let psel = {};
let scan = null;

function readHash() {
  const m = location.hash.match(/^#s=([^&]*)/);
  if (!m) return {};
  const out = {};
  for (const pair of decodeURIComponent(m[1]).split(",")) {
    const [k, v] = pair.split(":");
    const dim = rules.dimensions.find((d) => d.id === k);
    if (dim && dim.options.some((o) => o.id === v)) out[k] = v;
  }
  return out;
}

function writeHash() {
  const s = Object.entries(psel).map(([k, v]) => `${k}:${v}`).join(",");
  history.replaceState(null, "", s ? `#s=${s}` : location.pathname + location.search);
}

function scanOpts() {
  if (!scan) return {};
  const evidence = {};
  for (const [dim, opt] of Object.entries(scan.selection)) if (psel[dim] === opt) evidence[dim] = scan.evidence[dim];
  return { evidence, signals: scan.signals };
}

function syncChips() {
  document.querySelectorAll("#picker .chip").forEach((c) => c.setAttribute("aria-pressed", String(psel[c.dataset.dim] === c.dataset.opt)));
}

function renderPickerReport() {
  const out = $("#picker-report");
  if (!psel.framework && !psel.host) {
    out.innerHTML = scan && scan.unknown
      ? `<div class="rep" style="padding:0 20px 20px;border:0;margin:0"><p class="note">We scanned <b>${escapeHtml(scan.repo.owner)}/${escapeHtml(scan.repo.repo)}</b> but couldn't tell the framework from its files. Pick it above, or run the skill in the repo.</p></div>`
      : "";
    return;
  }
  const name = scan ? `${scan.repo.owner}/${scan.repo.repo}` : null;
  renderReport(out, {
    prefix: "pick",
    sel: psel,
    opts: scanOpts(),
    meta: scan
      ? { title: name, source: `a scan of github.com/${name} at \`${scan.repo.sha.slice(0, 7)}\`` }
      : { source: "the stack picker at runfitcheck.dev" },
    extraHtml: scan ? `<p class="scanned">scanned <b>${escapeHtml(name)}</b> @ ${escapeHtml(scan.repo.sha.slice(0, 7))}${scan.repo.cached ? " · cached" : ""}</p>` : "",
    extraBottom:
      (scan && scan.notes && scan.notes.length ? `<h4>About this scan</h4>${scan.notes.map((n) => `<p class="note">${rich(n)}</p>`).join("")}` : "") +
      (scan && scan.envNames && scan.envNames.length
        ? `<h4>Environment variables (names only)</h4><p class="note">From your example env file. Set secrets with <code>npx wrangler secret put NAME</code>.</p><div class="envs">${scan.envNames.map((n) => `<code class="chip-s">${escapeHtml(n)}</code>`).join("")}</div>`
        : ""),
    mdExtra: (text) =>
      scan && scan.envNames && scan.envNames.length
        ? text.replace("## Go-live plan", `## Environment variables\n\nNames from your example env file (never values):\n\n${scan.envNames.map((n) => "- `" + n + "`").join("\n")}\n\n## Go-live plan`)
        : text,
    registrarHint: "Pick your domain registrar above to add its DNS steps.",
  });
}

function renderPicker() {
  const el = $("#picker");
  el.innerHTML =
    rules.dimensions
      .map(
        (dim) => `
      <div class="group" role="group" aria-labelledby="g-${dim.id}">
        <div class="group-head"><h3 id="g-${dim.id}">${escapeHtml(dim.label)}</h3><span>${OPTIONAL_HINT[dim.id] || "optional"}</span></div>
        <div class="chips">${dim.options
          .map((o) => `<button type="button" class="chip" data-dim="${dim.id}" data-opt="${o.id}" aria-pressed="${psel[dim.id] === o.id}">${escapeHtml(o.label)}</button>`)
          .join("")}</div>
      </div>`
      )
      .join("") +
    `<div class="picker-foot"><span>rules v${escapeHtml(rules.version)} · runs in your browser</span><button type="button" class="linkbtn" id="reset">reset</button></div>`;

  el.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (chip) {
      const { dim, opt } = chip.dataset;
      if (psel[dim] === opt) delete psel[dim];
      else psel[dim] = opt;
      syncChips();
      writeHash();
      renderPickerReport();
    }
    if (e.target.id === "reset") {
      psel = {};
      scan = null;
      setScanStatus("");
      syncChips();
      writeHash();
      renderPickerReport();
    }
  });
}

function setScanStatus(msg, kind = "") {
  const el = $("#scan-status");
  el.className = "scan-status" + (kind ? " " + kind : "");
  el.textContent = msg;
}

function setupScan() {
  const form = $("#scan");
  const input = $("#repo-input");
  const btn = $("#scan-btn");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const repo = input.value.trim();
    if (!repo) return setScanStatus("Paste a GitHub repo URL, like github.com/owner/repo.", "err");
    btn.disabled = true;
    btn.textContent = "Scanning…";
    setScanStatus("Reading files from GitHub…");
    const t0 = performance.now();
    try {
      const res = await fetch(`/api/scan?repo=${encodeURIComponent(repo)}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.error) {
        setScanStatus((data && data.error && data.error.message) || "Couldn't scan that repo. Try again, or use the picker below.", "err");
        return;
      }
      scan = data;
      const registrar = psel.registrar;
      psel = { ...data.selection };
      if (registrar) psel.registrar = registrar;
      syncChips();
      writeHash();
      $("#picker-details").open = true;
      renderPickerReport();
      const name = `${data.repo.owner}/${data.repo.repo}`;
      setScanStatus(
        data.unknown ? `Scanned ${name}, but couldn't tell the framework. Pick it in the picker.` : `Scanned ${name}. Check the picks in the picker and add your registrar.`,
        data.unknown ? "err" : "ok"
      );
      toast(`Repo scanned <b>${fmtTime(performance.now() - t0)}</b>`);
      $("#picker-details").scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    } catch {
      setScanStatus("Network error. Check your connection, or use the picker below.", "err");
    } finally {
      btn.disabled = false;
      btn.textContent = "Scan";
    }
  });
}

// ---------- start ----------

setupTheme();
setupCopyButtons();
rules = await (await fetch("/rules.json")).json();
setupDomainCheck();
psel = readHash();
renderPicker();
setupScan();
if (Object.keys(psel).length) {
  $("#picker-details").open = true;
  renderPickerReport();
}
