// Builds dev/app-harness.html: a built page with a fake window.orca in front of its code, so the app opens in a plain
// browser with realistic data. Use: `node build.mjs && npm run harness`, then open dev/app-harness.html.
// Options: `--page dist/board.html` picks another built page (default dist/app.html).
// The fake (dev/fake-app-orca.js) must run before the page's own script, because the page reads window.orca at load.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const pageArg = args.indexOf("--page") >= 0 ? args[args.indexOf("--page") + 1] : "dist/app.html";
if (!pageArg) throw new Error("--page needs a path to a built page");
const pagePath = resolve(root, pageArg);
if (!existsSync(pagePath)) throw new Error(`No built page at ${pageArg}. Run \`node build.mjs\` first, or pass --page <built html>.`);

const fake = readFileSync(resolve(root, "dev/fake-app-orca.js"), "utf8");
// A literal "</script" in the fake would end the injected tag early.
if (fake.includes("</script")) throw new Error("dev/fake-app-orca.js must not contain </script");

const page = readFileSync(pagePath, "utf8");
// Put the fake before the page's first script tag. The page reads window.orca when its own script runs.
const first = page.search(/<script[\s>]/);
if (first < 0) throw new Error(`${pageArg} has no <script> tag, so there is nothing to run after the fake.`);
const html = `${page.slice(0, first)}<script>\n${fake}\n</script>\n${page.slice(first)}`;

const out = resolve(root, "dev/app-harness.html");
writeFileSync(out, html);
console.log(`wrote ${out} (fake window.orca before the first <script> of ${pageArg})`);
