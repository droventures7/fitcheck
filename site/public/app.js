// runfitcheck.dev: stack picker (runs in the browser) + repo scan (calls /api/scan, then renders with the same engine).
import { evaluate, toMarkdown } from "/engine.js";

const $ = (sel, el = document) => el.querySelector(sel);
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Escape, then turn `code` spans into <code>.
const rich = (s) => escapeHtml(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const docLinks = (docs) => docs.map((d) => `<a href="${escapeHtml(d.url)}" target="_blank" rel="noopener">${escapeHtml(d.title)} ↗</a>`).join("");

const OPTIONAL_HINT = { host: "optional", database: "optional", auth: "optional", storage: "optional", jobs: "optional", registrar: "for DNS steps" };

let rules;
let sel = {};
let scan = null; // last repo scan result: { repo, selection, evidence, signals, notes, envNames, unknown }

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
  const s = Object.entries(sel).map(([k, v]) => `${k}:${v}`).join(",");
  history.replaceState(null, "", s ? `#s=${s}` : location.pathname);
}

function renderPicker() {
  const el = $("#picker");
  el.innerHTML =
    rules.dimensions
      .map(
        (dim) => `
      <div class="group" role="group" aria-labelledby="g-${dim.id}">
        <div class="group-head"><h3 id="g-${dim.id}">${escapeHtml(dim.label)}</h3>${
          dim.id === "framework" ? '<span class="req">pick one to start</span>' : `<span class="opt">${OPTIONAL_HINT[dim.id] || "optional"}</span>`
        }</div>
        <div class="chips">${dim.options
          .map((o) => `<button type="button" class="chip" data-dim="${dim.id}" data-opt="${o.id}" aria-pressed="${sel[dim.id] === o.id}">${escapeHtml(o.label)}</button>`)
          .join("")}</div>
      </div>`
      )
      .join("") +
    `<div class="picker-foot"><span>rules v${escapeHtml(rules.version)} · picking runs in your browser</span><button type="button" class="linkbtn" id="reset">reset</button></div>`;

  el.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (chip) {
      const { dim, opt } = chip.dataset;
      if (sel[dim] === opt) delete sel[dim];
      else sel[dim] = opt;
      el.querySelectorAll(`.chip[data-dim="${dim}"]`).forEach((c) => c.setAttribute("aria-pressed", String(sel[dim] === c.dataset.opt)));
      writeHash();
      renderReport();
    }
    if (e.target.id === "reset") {
      sel = {};
      scan = null;
      setStatus("");
      syncChips();
      writeHash();
      renderReport();
    }
  });
}

function syncChips() {
  document.querySelectorAll("#picker .chip").forEach((c) => c.setAttribute("aria-pressed", String(sel[c.dataset.dim] === c.dataset.opt)));
}

function setStatus(msg, kind = "") {
  const el = $("#scan-status");
  el.className = "scan-status" + (kind ? " " + kind : "");
  el.textContent = msg;
}

// Evidence only applies where the picker still matches what the scan found.
function scanOpts() {
  if (!scan) return {};
  const evidence = {};
  for (const [dim, opt] of Object.entries(scan.selection)) if (sel[dim] === opt) evidence[dim] = scan.evidence[dim];
  return { evidence, signals: scan.signals };
}

function scanEdited() {
  if (!scan) return false;
  const dims = new Set([...Object.keys(scan.selection), ...Object.keys(sel)].filter((d) => d !== "registrar"));
  return [...dims].some((d) => scan.selection[d] !== sel[d]);
}

function setupScan() {
  const form = $("#scan");
  const input = $("#repo-input");
  const btn = $("#scan-btn");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const repo = input.value.trim();
    if (!repo) return setStatus("Paste a GitHub repo URL, like github.com/owner/repo.", "err");
    btn.disabled = true;
    btn.textContent = "Scanning…";
    setStatus("Reading files from GitHub…");
    try {
      const res = await fetch(`/api/scan?repo=${encodeURIComponent(repo)}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.error) {
        setStatus((data && data.error && data.error.message) || "Couldn't scan that repo. Try again, or pick your stack below.", "err");
        return;
      }
      scan = data;
      const registrar = sel.registrar;
      sel = { ...data.selection };
      if (registrar) sel.registrar = registrar;
      syncChips();
      writeHash();
      renderReport();
      const name = `${data.repo.owner}/${data.repo.repo}`;
      setStatus(
        data.unknown
          ? `Scanned ${name}, but couldn't tell the framework. Pick it below.`
          : `Scanned ${name}. Check the picks below, add your registrar, and adjust anything we got wrong.`,
        data.unknown ? "err" : "ok"
      );
      $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch {
      setStatus("Network error. Check your connection, or pick your stack below.", "err");
    } finally {
      btn.disabled = false;
      btn.textContent = "Scan";
    }
  });
}

function verdictClass(id) {
  return { now: "v-now", changes: "v-changes", significant: "v-significant", unknown: "v-unknown" }[id];
}

function renderReport() {
  const out = $("#result");
  if (!sel.framework) {
    out.innerHTML = scan && scan.unknown
      ? `<div class="empty">We scanned <b>${escapeHtml(scan.repo.owner)}/${escapeHtml(scan.repo.repo)}</b> but couldn't tell the framework from its files. Pick it above, or run the /fitcheck skill in the repo for a code-level check.</div>`
      : `<div class="empty">Scan a repo or pick a framework to see your fit report. Add more of your stack to make it more specific.</div>`;
    return;
  }
  const r = evaluate(rules, sel, scanOpts());
  const L = rules.labels;

  const rows = r.rows
    .map(
      (row) => `<tr>
        <td class="lbl" title="${escapeHtml(row.labelName)}">${row.emoji}</td>
        <td><div class="part">${rich(row.part)}</div><div class="why">${escapeHtml(row.choice)}</div></td>
        <td><div class="tgt">${rich(row.target)}${row.effort ? `<span class="effort">${escapeHtml(row.effort)}</span>` : ""}</div></td>
        <td><div class="why">${rich(row.notes)}</div>${row.evidence ? `<div class="ev">found: ${row.evidence.map(escapeHtml).join(" · ")}</div>` : ""}<div class="docs">${docLinks(row.docs)}</div></td>
      </tr>`
    )
    .join("");

  const blockers = r.blockers.length
    ? r.blockers
        .map(
          (b, i) => `<div class="blocker"><strong>${i + 1}. ${rich(b.title)}</strong> <span class="effort" style="font:11px var(--mono);color:var(--warn)">${escapeHtml(b.effort)}</span>
            <p><b>What happens:</b> ${rich(b.what)}</p><p><b>Why:</b> ${rich(b.why)}</p><p><b>Fix:</b> ${rich(b.fix)}</p>
            <div class="docs">${docLinks(b.docs)}</div></div>`
        )
        .join("")
    : `<p class="why" style="color:#aab3ad;font-size:14px">Nothing you picked is a known blocker. Code-level issues (native modules, disk writes) only show up when the skill reads your repo.</p>`;

  const notes = r.notes.map((n) => `<p class="note">${rich(n.note)} <span class="docs">${docLinks(n.docs)}</span></p>`).join("");

  let lastPhase = null;
  const steps = r.steps
    .map((s) => {
      const phase = s.phase === "domain" ? `domain: ${r.registrar}` : null;
      const head = phase && phase !== lastPhase ? `<div class="phase">${escapeHtml(phase)}</div>` : "";
      lastPhase = phase;
      return `${head ? `<li style="border:0;padding:0">${head}</li>` : ""}<li>
        <input type="checkbox" aria-label="Done: ${escapeHtml(s.title)}">
        <div><span class="t">${s.n}. ${rich(s.title)}</span><span class="who ${s.who}">${s.who === "you" ? "you" : "claude"}</span>
        ${s.cmd ? `<pre>${escapeHtml(s.cmd)}</pre>` : ""}
        ${s.detail ? `<div style="margin-top:4px">${rich(s.detail)}</div>` : ""}
        ${s.docs && s.docs.length ? `<div class="docs">${docLinks(s.docs)}</div>` : ""}</div>
      </li>`;
    })
    .join("");

  out.innerHTML = `
    <div class="rep">
      <div class="rep-bar">
        <span>FIT-CHECK.md · rules v${escapeHtml(r.rulesVersion)} · no AI</span>
        <span class="rep-actions">
          <button type="button" class="btn" id="copy-md">Copy</button>
          <button type="button" class="btn primary" id="dl-md">Download FIT-CHECK.md</button>
        </span>
      </div>
      ${scan ? `<div class="scanned"><span>scanned <b>${escapeHtml(scan.repo.owner)}/${escapeHtml(scan.repo.repo)}</b> @ ${escapeHtml(scan.repo.sha.slice(0, 7))}</span>${scan.repo.cached ? "<span>cached</span>" : ""}${scanEdited() ? '<span class="edited">edited in the picker</span>' : ""}</div>` : ""}
      <div class="rep-body">
        <div class="verdict">
          <h3 class="${verdictClass(r.verdict.id)}">${escapeHtml(r.verdict.name)}</h3>
          <div class="tally"><span>${L.ok.emoji} <b>${r.counts.ok}</b></span><span>${L.warn.emoji} <b>${r.counts.warn}</b></span><span>${L.keep.emoji} <b>${r.counts.keep}</b></span></div>
        </div>
        <p class="rep-summary">${escapeHtml(r.summary)}${r.verdict.id === "unknown" ? " " + escapeHtml(r.verdict.when) : ""}</p>

        <h4>Mapping</h4>
        <div class="tbl"><table>
          <thead><tr><th></th><th>part of your app</th><th>on cloudflare</th><th>what to know</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>

        <h4>What will break</h4>
        ${blockers}
        ${notes ? `<h4>Also check</h4>${notes}` : ""}

        ${scan && scan.notes && scan.notes.length ? `<h4>About this scan</h4>${scan.notes.map((n) => `<p class="note">${rich(n)}</p>`).join("")}` : ""}
        ${scan && scan.envNames && scan.envNames.length ? `<h4>Environment variables (names only)</h4><p class="why" style="font-size:14px;color:#aab3ad;margin:0 0 8px">From your example env file. Set secrets with <code>npx wrangler secret put NAME</code>; public values go in <code>vars</code>.</p><div class="envs">${scan.envNames.map((n) => `<code>${escapeHtml(n)}</code>`).join("")}</div>` : ""}

        <h4>Go-live checklist</h4>
        <ol class="checklist">${steps}</ol>
        ${!sel.registrar ? `<p class="note">Pick your domain registrar above to add the DNS steps for it.</p>` : ""}

        <h4>Rollback plan</h4>
        <ul class="rb">${r.rollback.map((x) => `<li>${rich(x)}</li>`).join("")}</ul>
        <div class="docs">${docLinks(r.rollbackDocs)}</div>
      </div>
      <div class="rep-foot">No pricing claims: see <a href="${escapeHtml(r.pricing.url)}" target="_blank" rel="noopener">${escapeHtml(r.pricing.title)}</a>. This report only knows what you picked. For a check of your actual code, <a href="#skill">run the skill in your repo</a>.</div>
    </div>`;

  out.querySelectorAll(".checklist input").forEach((cb) => cb.addEventListener("change", () => cb.closest("li").classList.toggle("done", cb.checked)));

  const md = () => {
    let text = toMarkdown(rules, r, scan
      ? { title: `${scan.repo.owner}/${scan.repo.repo}`, source: `a scan of github.com/${scan.repo.owner}/${scan.repo.repo} at \`${scan.repo.sha.slice(0, 7)}\`${scanEdited() ? ", edited in the stack picker" : ""}` }
      : { source: "the stack picker at runfitcheck.dev" });
    if (scan && scan.envNames && scan.envNames.length) {
      text = text.replace("## Go-live plan", `## Environment variables\n\nNames from your example env file (never values):\n\n${scan.envNames.map((n) => "- `" + n + "`").join("\n")}\n\n## Go-live plan`);
    }
    return text;
  };
  $("#copy-md").addEventListener("click", async (e) => {
    await navigator.clipboard.writeText(md());
    e.target.textContent = "Copied";
    setTimeout(() => (e.target.textContent = "Copy"), 1600);
  });
  $("#dl-md").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([md()], { type: "text/markdown" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "FIT-CHECK.md" });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

// Copy buttons for install commands.
document.querySelectorAll("[data-copy]").forEach((btn) =>
  btn.addEventListener("click", () => {
    const text = document.getElementById(btn.dataset.copy).innerText.replace(/^> /gm, "").trim();
    navigator.clipboard.writeText(text).then(() => {
      btn.textContent = "copied";
      setTimeout(() => (btn.textContent = "copy"), 1600);
    });
  })
);

rules = await (await fetch("/rules.json")).json();
sel = readHash();
renderPicker();
setupScan();
renderReport();
