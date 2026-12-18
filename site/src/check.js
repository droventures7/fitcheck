// Domain check: what anyone can see from outside, with evidence for every finding. Rules only.
//
//   GET /api/check?domain=example.com&part=site       homepage headers + HTML → hosting, framework, services
//   GET /api/check?domain=example.com&part=dns        NS → DNS provider, MX → email provider (DNS over HTTPS)
//   GET /api/check?domain=example.com&part=registrar  RDAP → registrar
//
// The page calls the three parts in parallel and shows each card as its part returns.
// Privacy: domains are never stored. Only anonymous counts (provider names, outcomes) go to D1.
// Safety: public hostnames only; IPs, localhost and private ranges are refused, including after redirects.

const UA = "runfitcheck.dev domain check (+https://runfitcheck.dev)";
const DOH = "https://cloudflare-dns.com/dns-query";
const MAX_HTML = 512 * 1024;
const SITE_TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 5;

export class CheckError extends Error {
  constructor(code, status, message) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// ---------- input ----------

const BLOCKED_SUFFIXES = ["localhost", "local", "internal", "lan", "home", "corp", "intranet", "arpa", "test", "invalid", "example", "onion"];

// Accepts "yourapp.com", "https://www.yourapp.com/path", etc. Returns a lowercase ASCII hostname or throws.
export function parseDomain(input) {
  let s = String(input || "").trim();
  if (!s) throw new CheckError("invalid", 400, "Enter a domain, like yourapp.com.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "http://" + s;
  let host;
  try {
    const u = new URL(s);
    if (u.username || u.password) throw new Error("credentials");
    host = u.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    throw new CheckError("invalid", 400, "That doesn't look like a domain. Try something like yourapp.com.");
  }
  if (host.startsWith("[") || host.includes(":") || /^[\d.]+$/.test(host)) {
    throw new CheckError("invalid", 400, "Enter a domain name, not an IP address.");
  }
  const labels = host.split(".");
  const tld = labels[labels.length - 1];
  if (
    labels.length < 2 ||
    host.length > 253 ||
    !labels.every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) ||
    !/^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(tld) ||
    BLOCKED_SUFFIXES.includes(tld)
  ) {
    throw new CheckError("invalid", 400, "That doesn't look like a public domain. Try something like yourapp.com.");
  }
  return host;
}

function isPrivateIp(ip) {
  if (ip.includes(":")) {
    const v = ip.toLowerCase();
    if (v === "::" || v === "::1") return true;
    if (/^f[cd]/.test(v) || /^fe[89ab]/.test(v)) return true; // unique local, link-local
    const mapped = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateIp(mapped[1]) : false;
  }
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

function ipv4ToInt(ip) {
  return ip.split(".").reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
}
function inV4(ip, cidr) {
  const [base, bits] = cidr.split("/");
  const mask = bits === "0" ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}
function expandV6(ip) {
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  return groups.map((g) => parseInt(g || "0", 16));
}
function inV6(ip, cidr) {
  const [base, bits] = cidr.split("/");
  const a = expandV6(ip), b = expandV6(base);
  let left = Number(bits);
  for (let i = 0; i < 8 && left > 0; i++, left -= 16) {
    const m = left >= 16 ? 0xffff : (0xffff << (16 - left)) & 0xffff;
    if ((a[i] & m) !== (b[i] & m)) return false;
  }
  return true;
}
export function isCloudflareIp(rules, ip) {
  const c = rules.outside.cloudflare_proxy;
  return ip.includes(":") ? c.ipv6.some((r) => inV6(ip, r)) : c.ipv4.some((r) => inV4(ip, r));
}

// ---------- DNS over HTTPS ----------

async function doh(name, type) {
  const res = await fetch(`${DOH}?name=${encodeURIComponent(name)}&type=${type}`, {
    headers: { accept: "application/dns-json" },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`DoH ${res.status}`);
  return res.json();
}

const strip = (s) => String(s).replace(/\.$/, "").toLowerCase();

// Finds the zone (usually the registered domain) for a hostname, using NS / SOA.
async function findZone(host) {
  const r = await doh(host, "NS");
  if (r.Status === 3) throw new CheckError("not_found", 404, `We couldn't find ${host}. There are no DNS records for it, so check the spelling.`);
  const ns = (r.Answer || []).filter((a) => a.type === 2).map((a) => strip(a.data));
  if (ns.length) return { zone: host, ns };
  const soa = (r.Authority || []).find((a) => a.type === 6);
  if (!soa) return { zone: host, ns: [] };
  const zone = strip(soa.name);
  const r2 = await doh(zone, "NS");
  return { zone, ns: (r2.Answer || []).filter((a) => a.type === 2).map((a) => strip(a.data)) };
}

// Resolves a hostname to IPs and refuses private/reserved ones (SSRF guard).
async function assertPublicHost(host) {
  const [a, aaaa] = await Promise.all([doh(host, "A"), doh(host, "AAAA")]);
  if (a.Status === 3 && aaaa.Status === 3) throw new CheckError("not_found", 404, `We couldn't find ${host}. There are no DNS records for it, so check the spelling.`);
  const ips = [...(a.Answer || []), ...(aaaa.Answer || [])].filter((x) => x.type === 1 || x.type === 28).map((x) => x.data);
  if (!ips.length) throw new CheckError("no_site", 422, `${host} has no website records (no A or AAAA). Is the site on another hostname, like www.${host}?`);
  if (ips.some(isPrivateIp)) throw new CheckError("blocked", 422, `${host} points to a private or reserved address, so fitcheck won't fetch it.`);
  return ips;
}

// ---------- matching ----------

const re = (src) => new RegExp(src, "i");
const short = (s, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function matchHeaders(sigHeaders, headers) {
  const ev = [];
  for (const [name, pattern] of Object.entries(sigHeaders || {})) {
    const v = headers[name];
    if (v === undefined) continue;
    if (pattern === "") ev.push(`saw the ${name} header`);
    else if (re(pattern).test(v)) ev.push(`${name}: ${short(v, 40)}`);
  }
  return ev;
}

function matchHtml(patterns, html) {
  const ev = [];
  for (const p of patterns || []) {
    const m = html.match(re(p));
    if (m) ev.push(`saw "${short(m[0].replace(/\s+/g, " "), 48)}" in the HTML`);
  }
  return ev;
}

function matchSig(sig, headers, html) {
  return [...matchHeaders(sig.headers, headers), ...matchHtml(sig.html, html)];
}

// ---------- parts ----------

async function fetchHomepage(host) {
  const deadline = Date.now() + SITE_TIMEOUT_MS;
  let url = `https://${host}/`;
  const hops = [];
  let firstIps = [];
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const u = new URL(url);
    if (!["http:", "https:"].includes(u.protocol)) throw new CheckError("blocked", 422, "The site redirected somewhere fitcheck won't follow.");
    if (u.port && !["80", "443"].includes(u.port)) throw new CheckError("blocked", 422, "The site redirected to a non-standard port, so fitcheck stopped.");
    const h = parseDomain(u.hostname);
    const ips = await assertPublicHost(h);
    if (i === 0) firstIps = ips;
    const left = deadline - Date.now();
    if (left <= 0) throw new CheckError("timeout", 504, `${host} took longer than ${SITE_TIMEOUT_MS / 1000} seconds to respond.`);
    let res;
    try {
      res = await fetch(url, {
        redirect: "manual",
        headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5" },
        signal: AbortSignal.timeout(left),
      });
    } catch (e) {
      if (e && e.name === "TimeoutError") throw new CheckError("timeout", 504, `${host} took longer than ${SITE_TIMEOUT_MS / 1000} seconds to respond.`);
      if (i === 0 && url.startsWith("https:")) { url = `http://${host}/`; continue; } // no HTTPS: try plain HTTP once
      throw new CheckError("unreachable", 502, `Couldn't load ${host}. It may be down, or it may not accept connections from outside.`);
    }
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      const next = new URL(loc, url).toString();
      hops.push(next);
      url = next;
      continue;
    }
    // Read at most MAX_HTML bytes.
    let html = "";
    const type = res.headers.get("content-type") || "";
    if (res.body && /html|text/i.test(type)) {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let size = 0;
      while (size < MAX_HTML) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        html += dec.decode(value, { stream: true });
      }
      reader.cancel().catch(() => {});
    } else if (res.body) {
      res.body.cancel().catch(() => {});
    }
    const headers = {};
    res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    // A Worker's own fetches come back with Cloudflare headers added, so drop them (proxying is detected from DNS).
    delete headers["cf-ray"];
    delete headers["cf-cache-status"];
    if (/^cloudflare$/i.test(headers.server || "")) delete headers.server;
    return { status: res.status, finalUrl: url, hops, headers, ips: firstIps, html: html.slice(0, MAX_HTML) };
  }
  throw new CheckError("unreachable", 502, `${host} redirected more than ${MAX_REDIRECTS} times, so fitcheck stopped.`);
}

export async function checkSite(rules, host) {
  const o = rules.outside;
  const page = await fetchHomepage(host);
  const { headers, html } = page;
  const notes = [];
  const redirectEv = page.hops.length ? [`followed a redirect to ${short(page.finalUrl, 60)}`] : [];
  if (page.status === 403 && headers["cf-mitigated"]) {
    notes.push("Cloudflare's bot protection on this site blocked fitcheck from reading the page, so only the headers were checked.");
  } else if (page.status >= 400) {
    notes.push(`The homepage answered fitcheck with HTTP ${page.status}, so there was little to read. What's shown comes from DNS and any headers.`);
  }

  // Hosting
  let hosting = { status: "unknown", evidence: [] };
  let builder = null;
  for (const sig of o.hosting) {
    const ev = matchSig(sig, headers, html);
    if (ev.length) {
      hosting = { status: "found", value: sig.name, maps_to: sig.maps_to, evidence: [...ev, ...redirectEv] };
      if (sig.note) hosting.note = sig.note;
      if (sig.builder) {
        builder = { name: sig.name, evidence: ev.slice(0, 2) };
        hosting.note = `${sig.name} is a site builder, so the site lives on their platform rather than in your own code. You can keep it there and still move your DNS to Cloudflare. Moving the site itself means rebuilding it.`;
      }
      break;
    }
  }
  const cfIp = (page.ips || []).find((ip) => isCloudflareIp(rules, ip));
  const cfEv = cfIp ? [`${host} resolves to ${cfIp}, a Cloudflare address`] : [];
  if (cfEv.length) {
    if (hosting.status === "found") {
      hosting.evidence.push(...cfEv);
      hosting.note = [hosting.note, `Cloudflare sits in front of ${hosting.value}, but the site itself runs on ${hosting.value}.`].filter(Boolean).join(" ");
    } else {
      hosting = { status: "unknown", evidence: cfEv, proxied: true, note: o.cloudflare_proxy.note };
    }
  }

  // Framework
  let framework = { status: "unknown", evidence: [] };
  if (builder) {
    framework = { status: "found", value: `Built in ${builder.name}`, maps_to: "platform", evidence: builder.evidence };
  } else {
    for (const sig of o.framework) {
      const ev = matchSig(sig, headers, html);
      if (ev.length) {
        framework = { status: "found", value: sig.name, maps_to: sig.maps_to, evidence: ev, note: sig.note };
        break;
      }
    }
  }

  // Services visible in the page: shown as "seen in page" for the person to confirm.
  const seen = {};
  for (const sig of o.services) {
    const ev = matchHtml(sig.html, html);
    if (!ev.length) continue;
    if (sig.dim) {
      if (!seen[sig.dim]) seen[sig.dim] = { status: "seen", value: sig.name, maps_to: sig.maps_to, evidence: ev };
    } else if (sig.note) {
      notes.push(sig.note);
    }
  }
  const unseen = (dim) => ({ status: "unknown", evidence: [], note: o.unseen[dim] });

  return {
    finalUrl: page.finalUrl,
    httpStatus: page.status,
    hosting,
    framework,
    database: seen.database || unseen("database"),
    auth: seen.auth || unseen("auth"),
    storage: seen.storage || unseen("storage"),
    jobs: unseen("jobs"),
    notes,
  };
}

// A Worker can't fetch its own hostname (it gets HTTP 522), so fitcheck describes itself instead.
export const SELF_HOSTS = ["runfitcheck.dev", "www.runfitcheck.dev"];
export function selfSite(host) {
  const me = ["this is fitcheck"];
  const none = (note) => ({ status: "found", value: "None", maps_to: "none", evidence: me, note });
  return {
    finalUrl: `https://${host}/`,
    httpStatus: 200,
    self: true,
    hosting: { status: "found", value: "Cloudflare Workers", maps_to: "cf-workers", evidence: me },
    framework: { status: "found", value: "Plain HTML + Workers static assets", maps_to: "static", evidence: me },
    database: none("Nothing outside Cloudflare: fitcheck keeps anonymous counts in D1."),
    auth: none("fitcheck has no sign-in."),
    storage: none("fitcheck stores no files."),
    jobs: none("fitcheck runs no background jobs."),
    notes: ["A Worker can't load its own site from outside, so fitcheck describes itself here."],
  };
}

export async function checkDns(rules, host) {
  const o = rules.outside;
  const { zone, ns } = await findZone(host);
  let dns = { status: "unknown", evidence: [] };
  if (ns.length) {
    const sig = o.dns.find((d) => ns.some((n) => re(d.ns).test(n)));
    dns = sig
      ? { status: "found", value: sig.name, cloudflare: !!sig.cloudflare, evidence: ns.slice(0, 2).map((n) => `NS ${n}`) }
      : { status: "found", value: `Other (${ns[0].split(".").slice(-2).join(".")})`, cloudflare: false, evidence: ns.slice(0, 2).map((n) => `NS ${n}`) };
  }

  const mxRes = await doh(zone, "MX");
  const mx = (mxRes.Answer || []).filter((a) => a.type === 15).map((a) => strip(String(a.data).split(/\s+/).pop()));
  let email;
  if (!mx.length || (mx.length === 1 && (mx[0] === "" || mx[0] === "."))) {
    email = { status: "found", value: "No email on this domain", none: true, evidence: ["no MX records"] };
  } else {
    const sig = o.email.find((e) => mx.some((m) => re(e.mx).test(m)));
    email = {
      status: "found",
      value: sig ? sig.name : `Other (${mx[0].split(".").slice(-2).join(".")})`,
      evidence: mx.slice(0, 2).map((m) => `MX ${m}`),
      note: "When you move DNS, copy your email records over too, or email stops arriving. The plan covers this.",
    };
  }
  return { zone, dns, email };
}

// IANA's list of which RDAP server answers for each top-level domain. Asking the registry directly
// avoids rdap.org's shared limit of 10 requests per 10 seconds. Kept for a day per Worker instance.
let rdapBootstrap = null;
let rdapBootstrapAt = 0;
async function rdapBase(zone) {
  const tld = zone.split(".").pop().toLowerCase();
  if (!rdapBootstrap || Date.now() - rdapBootstrapAt > 86400000) {
    try {
      const res = await fetch("https://data.iana.org/rdap/dns.json", { signal: AbortSignal.timeout(4000) });
      if (res.ok) { rdapBootstrap = await res.json(); rdapBootstrapAt = Date.now(); }
    } catch { /* fall back to rdap.org below */ }
  }
  for (const [tlds, urls] of (rdapBootstrap && rdapBootstrap.services) || []) {
    if (tlds.includes(tld)) {
      const url = urls.find((u) => u.startsWith("https://")) || urls[0];
      return url.endsWith("/") ? url : url + "/";
    }
  }
  return "https://rdap.org/";
}

export async function checkRegistrar(rules, host) {
  const { zone } = await findZone(host);
  const busy = { zone, registrar: { status: "unknown", evidence: [], note: "The public registration lookup is busy right now, so the plan leaves out the domain steps. Try again in a minute." } };
  let res;
  try {
    const base = await rdapBase(zone);
    res = await fetch(`${base}domain/${encodeURIComponent(zone)}`, {
      headers: { accept: "application/rdap+json, application/json", "user-agent": UA },
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    return busy;
  }
  if (res.status === 429 || res.status >= 500) return { ...busy, registrar: { ...busy.registrar, evidence: [`RDAP answered ${res.status}`] } };
  if (!res.ok) {
    return { zone, registrar: { status: "unknown", evidence: [`RDAP answered ${res.status}`], note: "This domain's registry doesn't publish who it's registered with, so the plan leaves out the domain steps." } };
  }
  const data = await res.json().catch(() => ({}));
  const ent = (data.entities || []).find((e) => (e.roles || []).includes("registrar"));
  const fn = ent && ((ent.vcardArray || [])[1] || []).find((f) => f[0] === "fn");
  const name = fn ? String(fn[3]) : ent && ent.handle ? String(ent.handle) : null;
  if (!name) return { zone, registrar: { status: "unknown", evidence: [], note: "The public record didn't name a registrar, so the plan leaves out the domain steps." } };
  const sig = rules.outside.registrars.find((r) => re(r.pattern).test(name));
  return {
    zone,
    registrar: {
      status: "found",
      value: short(name, 48),
      maps_to: sig ? sig.maps_to : "other",
      evidence: [`RDAP registrar: ${short(name, 48)}`],
      note: sig ? undefined : "This is the company on the public record. If you bought the domain through a host or reseller, it can name the company behind them instead. The plan uses general steps for it.",
    },
  };
}
