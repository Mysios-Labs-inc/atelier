// Builds the static harnesses for the run views (no Orca needed): dev/fixtures.js from real and played-through runs,
// dev/tickets.js (one TicketView per lead, read by the app harness), dev/sidebar-harness.html (RunOverview and
// ComponentDetail at sidebar width), dev/panel-harness.html (the panel's member cards) and dev/counter-tab-harness.html
// (the panel's Counter tab at sidebar width, on the app harness's fake data; `?theme=light`, `?lang=zh`, `?empty=1`).
// Run `node build.mjs` first, then `node dev/build-harness.mjs`. The full-screen app has its own: see
// dev/build-app-harness.mjs for its build and the ticket route.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const here = new URL(".", import.meta.url).pathname;
await build({ entryPoints: [`${here}make-fixtures.ts`], outfile: `${here}.make-fixtures.mjs`, bundle: true, platform: "node", format: "esm", logLevel: "warning" });
execFileSync(process.execPath, [`${here}.make-fixtures.mjs`], { stdio: "inherit" });
await build({ entryPoints: [`${here}sidebar-harness.tsx`], outfile: `${here}sidebar.js`, bundle: true, platform: "browser", format: "iife", jsx: "automatic", target: "es2022", define: { "process.env.NODE_ENV": '"development"' }, logLevel: "warning" });

await build({ entryPoints: [`${here}panel-harness.tsx`], outfile: `${here}panel.js`, bundle: true, platform: "browser", format: "iife", jsx: "automatic", target: "es2022", define: { "process.env.NODE_ENV": '"development"' }, logLevel: "warning" });

await build({ entryPoints: [`${here}counter-tab-harness.tsx`], outfile: `${here}counter-tab.js`, bundle: true, platform: "browser", format: "iife", jsx: "automatic", target: "es2022", define: { "process.env.NODE_ENV": '"development"' }, logLevel: "warning" });

const report = readFileSync(`${here}../dist/run-report.html`, "utf8");
const host = '<script src="fixtures.js"></script><script src="fake-orca.js"></script>';
const css = report.match(/<style>([\s\S]*?)<\/style>/)[1];
writeFileSync(`${here}sidebar-harness.html`, `<!doctype html>\n<html><head><meta charset="utf-8">${host}<style>${css}</style></head><body><div id="root"></div><script src="sidebar.js"></script></body></html>\n`);
writeFileSync(`${here}panel-harness.html`, `<!doctype html>\n<html><head><meta charset="utf-8">${host}<style>${css}</style></head><body><div id="root"></div><script src="panel.js"></script></body></html>\n`);
writeFileSync(`${here}counter-tab-harness.html`, `<!doctype html>\n<html><head><meta charset="utf-8"><script src="fake-app-orca.js"></script><style>${css}</style></head><body><div id="root" class="pad" style="width:360px"></div><script src="counter-tab.js"></script></body></html>\n`);
console.log("harness ready: dev/sidebar-harness.html, dev/panel-harness.html, dev/counter-tab-harness.html, dev/tickets.js");
