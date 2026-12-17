// runfitcheck.dev stack picker. Client-side only: nothing you pick leaves the browser.
import { evaluate, toMarkdown } from "/engine.js";

const $ = (sel, el = document) => el.querySelector(sel);
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Escape, then turn `code` spans into <code>.
const rich = (s) => escapeHtml(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const docLinks = (docs) => docs.map((d) => `<a href="${escapeHtml(d.url)}" target="_blank" rel="noopener">${escapeHtml(d.title)} ↗</a>`).join("");

const OPTIONAL_HINT = { host: "optional", database: "optional", auth: "optional", storage: "optional", jobs: "optional", registrar: "for DNS steps" };

let rules;
let sel = {};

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
    `<div class="picker-foot"><span>rules v${escapeHtml(rules.version)} · nothing leaves your browser</span><button type="button" class="linkbtn" id="reset">reset</button></div>`;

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
      el.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", "false"));
      writeHash();
      renderReport();
    }
  });
}

function verdictClass(id) {
  return { now: "v-now", changes: "v-changes", significant: "v-significant", unknown: "v-unknown" }[id];
}

function renderReport() {
  const out = $("#result");
  if (!sel.framework) {
    out.innerHTML = `<div class="empty">Pick a framework to see your fit report. Add more of your stack to make it more specific.</div>`;
    return;
  }
  const r = evaluate(rules, sel);
  const L = rules.labels;

  const rows = r.rows
    .map(
      (row) => `<tr>
        <td class="lbl" title="${escapeHtml(row.labelName)}">${row.emoji}</td>
        <td><div class="part">${rich(row.part)}</div><div class="why">${escapeHtml(row.choice)}</div></td>
        <td><div class="tgt">${rich(row.target)}${row.effort ? `<span class="effort">${escapeHtml(row.effort)}</span>` : ""}</div></td>
        <td><div class="why">${rich(row.notes)}</div><div class="docs">${docLinks(row.docs)}</div></td>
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

  const md = () => toMarkdown(rules, r, { source: "the stack picker at runfitcheck.dev" });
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
renderReport();
