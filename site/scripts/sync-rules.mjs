// Copies the canonical rules (skills/fitcheck/references/rules.json) into the site so the
// browser can load them. Wrangler runs this before dev, deploy and versions upload (see "build" in wrangler.jsonc).
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../../skills/fitcheck/references/rules.json");
const dest = resolve(here, "../public/rules.json");
mkdirSync(dirname(dest), { recursive: true });
JSON.parse((await import("node:fs")).readFileSync(src, "utf8")); // fail loudly on invalid JSON
copyFileSync(src, dest);
console.log("synced rules.json");
