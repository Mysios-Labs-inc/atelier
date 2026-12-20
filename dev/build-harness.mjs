// Builds the static harnesses (no Orca needed): dev/tickets.js (one TicketView per lead, from real and played-through
// runs, read by the app harness) and dev/counter-tab-harness.html (the panel's Counter tab at sidebar
// width, on the app harness's fake data; `?theme=light`, `?lang=zh`, `?empty=1`). Run `node build.mjs` first, then
// `node dev/build-harness.mjs`. The full-screen app and its tickets have their own: see dev/build-app-harness.mjs.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const here = new URL(".", import.meta.url).pathname;
await build({ entryPoints: [`${here}make-fixtures.ts`], outfile: `${here}.make-fixtures.mjs`, bundle: true, platform: "node", format: "esm", logLevel: "warning" });
execFileSync(process.execPath, [`${here}.make-fixtures.mjs`], { stdio: "inherit" });

await build({ entryPoints: [`${here}counter-tab-harness.tsx`], outfile: `${here}counter-tab.js`, bundle: true, platform: "browser", format: "iife", jsx: "automatic", target: "es2022", define: { "process.env.NODE_ENV": '"development"' }, logLevel: "warning" });

// Every frame carries every stylesheet (build.mjs), so the panel's is the whole set.
const css = readFileSync(`${here}../dist/panel.html`, "utf8").match(/<style>([\s\S]*?)<\/style>/)[1];
writeFileSync(`${here}counter-tab-harness.html`, `<!doctype html>\n<html><head><meta charset="utf-8"><script src="fake-app-orca.js"></script><style>${css}</style></head><body><div id="root" class="pad" style="width:360px"></div><script src="counter-tab.js"></script></body></html>\n`);
console.log("harness ready: dev/counter-tab-harness.html, dev/tickets.js");
